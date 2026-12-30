/**
 * Web Audio 경량 재생 및 메트로놈 엔진.
 * - 외부 사운드폰트/음원 없이 오실레이터(triangle + subtle sine) + lowpass 필터 + 짧은 엔벨로프로 피아노 유사 톤 생성
 * - AudioContext.currentTime 기반 lookahead 스케줄러로 박자 밀림 최소화
 * - 정지 또는 악보 수정 시 활성 노드를 즉시 정리해 잔음 제거
 * - 첫 재생 클릭 시 suspended AudioContext resume 처리
 */

import type { Score } from '../core/schema';
import {
  type CursorSegment,
  type PlaybackSchedule,
  buildPlaybackSchedule,
  ticksToSeconds,
} from './scheduler';

export interface PlaybackCursor {
  measureIndex: number;
  eventId: string;
  tick: number;
}

export interface PlayerOptions {
  getScore: () => Score;
  getBpm: () => number;
  onStateChange: (playing: boolean) => void;
  onCursorChange: (cursor: PlaybackCursor | null) => void;
}

interface ActiveVoice {
  stopAt: (ctxTime: number) => void;
}

interface TimedCursorSegment {
  startTime: number;
  endTime: number;
  segment: CursorSegment;
}

const LOOKAHEAD_SEC = 0.14;
const SCHEDULER_INTERVAL_MS = 25;

export class ScoreAudioPlayer {
  private readonly options: PlayerOptions;
  private ctx: AudioContext | null = null;
  private playing = false;
  private metronomeEnabled = true;

  private schedule: PlaybackSchedule | null = null;
  private nextNoteIdx = 0;
  private nextBeatIdx = 0;
  private nextSegIdx = 0;
  private lastAnchorTick = 0;
  private lastAnchorTime = 0;
  private lastBpm = 120;
  private schedulerTimer: number | null = null;
  private rafId: number | null = null;
  private playbackEndTime: number | null = null;

  private readonly activeVoices = new Set<ActiveVoice>();
  private timedSegments: TimedCursorSegment[] = [];

  constructor(options: PlayerOptions) {
    this.options = options;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  get isMetronomeEnabled(): boolean {
    return this.metronomeEnabled;
  }

  setMetronomeEnabled(enabled: boolean): void {
    this.metronomeEnabled = enabled;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtxCtor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtxCtor) {
        throw new Error('이 브라우저는 Web Audio API를 지원하지 않습니다.');
      }
      this.ctx = new AudioCtxCtor();
    }
    return this.ctx;
  }

  private syncTempoAnchor(ctx: AudioContext): number {
    const liveBpm = Math.max(30, Math.min(240, this.options.getBpm()));
    if (liveBpm !== this.lastBpm) {
      const now = ctx.currentTime;
      const elapsedSec = Math.max(0, now - this.lastAnchorTime);
      const elapsedTicks = (elapsedSec * this.lastBpm * 48) / 60;
      this.lastAnchorTick += elapsedTicks;
      this.lastAnchorTime = now;
      this.lastBpm = liveBpm;
      // 기존에 계산해둔 종료 시각도 새 BPM 기준으로 재계산
      if (this.schedule && this.playbackEndTime !== null) {
        this.playbackEndTime = this.tickToScheduledTime(this.schedule.totalTicks);
      }
    }
    return this.lastBpm;
  }

  private tickToScheduledTime(tick: number): number {
    return this.lastAnchorTime + ticksToSeconds(tick - this.lastAnchorTick, this.lastBpm);
  }

  private schedulePianoNote(
    ctx: AudioContext,
    frequency: number,
    startTime: number,
    durationSec: number,
  ): void {
    const safeDur = Math.max(0.05, durationSec);
    const attackEnd = startTime + 0.012;
    const decayEnd = Math.min(startTime + safeDur, startTime + 0.14);
    const releaseStart = Math.max(attackEnd, startTime + safeDur - 0.045);
    const stopTime = startTime + safeDur + 0.02;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2400, startTime);
    filter.Q.setValueAtTime(0.8, startTime);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.24, attackEnd);
    env.gain.exponentialRampToValueAtTime(0.14, decayEnd);
    env.gain.setValueAtTime(0.14, releaseStart);
    env.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    const osc1 = ctx.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(frequency, startTime);

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(frequency * 2, startTime);

    const overtoneGain = ctx.createGain();
    overtoneGain.gain.setValueAtTime(0.06, startTime);

    osc1.connect(filter);
    osc2.connect(overtoneGain);
    overtoneGain.connect(filter);
    filter.connect(env);
    env.connect(ctx.destination);

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      this.activeVoices.delete(voice);
      try {
        osc1.disconnect();
        osc2.disconnect();
        overtoneGain.disconnect();
        filter.disconnect();
        env.disconnect();
      } catch {
        // already disconnected
      }
    };

    const voice: ActiveVoice = {
      stopAt: (now: number) => {
        try {
          env.gain.cancelScheduledValues(now);
          env.gain.setValueAtTime(Math.max(0.0001, env.gain.value), now);
          env.gain.exponentialRampToValueAtTime(0.0001, now + 0.015);
          osc1.stop(now + 0.02);
          osc2.stop(now + 0.02);
        } catch {
          cleanup();
          return;
        }
        window.setTimeout(cleanup, 40);
      },
    };

    osc1.onended = cleanup;
    this.activeVoices.add(voice);
    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(stopTime + 0.005);
    osc2.stop(stopTime + 0.005);
  }

  private scheduleMetronomeClick(
    ctx: AudioContext,
    startTime: number,
    isDownbeat: boolean,
  ): void {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isDownbeat ? 1120 : 760, startTime);

    const gain = ctx.createGain();
    const peak = isDownbeat ? 0.22 : 0.13;
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peak, startTime + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.04);

    osc.connect(gain);
    gain.connect(ctx.destination);

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      this.activeVoices.delete(voice);
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // ignore
      }
    };

    const voice: ActiveVoice = {
      stopAt: (now: number) => {
        try {
          gain.gain.cancelScheduledValues(now);
          gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.01);
          osc.stop(now + 0.015);
        } catch {
          cleanup();
          return;
        }
        window.setTimeout(cleanup, 35);
      },
    };

    osc.onended = cleanup;
    this.activeVoices.add(voice);
    osc.start(startTime);
    osc.stop(startTime + 0.045);
  }

  private pumpScheduler = (): void => {
    if (!this.playing || !this.ctx || !this.schedule) return;
    const ctx = this.ctx;
    const bpm = this.syncTempoAnchor(ctx);
    const horizon = ctx.currentTime + LOOKAHEAD_SEC;

    // 세그먼트 타임스탬프 (시각 커서용)
    while (this.nextSegIdx < this.schedule.segments.length) {
      const seg = this.schedule.segments[this.nextSegIdx]!;
      const startTime = this.tickToScheduledTime(seg.startTick);
      if (startTime > horizon) break;
      const endTime = startTime + ticksToSeconds(seg.endTick - seg.startTick, bpm);
      this.timedSegments.push({ startTime, endTime, segment: seg });
      this.nextSegIdx += 1;
    }

    // 메트로놈 박
    while (this.nextBeatIdx < this.schedule.beats.length) {
      const beat = this.schedule.beats[this.nextBeatIdx]!;
      const startTime = this.tickToScheduledTime(beat.tick);
      if (startTime > horizon) break;
      if (this.metronomeEnabled) {
        this.scheduleMetronomeClick(ctx, startTime, beat.isDownbeat);
      }
      this.nextBeatIdx += 1;
    }

    // 멜로디 노트 (붙임줄 병합 완료)
    while (this.nextNoteIdx < this.schedule.notes.length) {
      const note = this.schedule.notes[this.nextNoteIdx]!;
      const startTime = this.tickToScheduledTime(note.startTick);
      if (startTime > horizon) break;
      const durSec = ticksToSeconds(note.durationTicks, bpm);
      this.schedulePianoNote(ctx, note.frequency, startTime, durSec);
      this.nextNoteIdx += 1;
    }

    // 마지막 이벤트 예약 완료 시 종료 시각 계산
    if (
      this.playbackEndTime === null &&
      this.nextNoteIdx >= this.schedule.notes.length &&
      this.nextBeatIdx >= this.schedule.beats.length &&
      this.nextSegIdx >= this.schedule.segments.length
    ) {
      this.playbackEndTime = this.tickToScheduledTime(this.schedule.totalTicks);
    }
  };

  private updateCursorFrame = (): void => {
    if (!this.playing || !this.ctx) return;
    const now = this.ctx.currentTime;

    if (this.playbackEndTime !== null && now >= this.playbackEndTime + 0.04) {
      this.stop();
      return;
    }

    let current: TimedCursorSegment | null = null;
    for (let i = this.timedSegments.length - 1; i >= 0; i--) {
      const entry = this.timedSegments[i]!;
      if (now >= entry.startTime && now <= entry.endTime + 0.02) {
        current = entry;
        break;
      }
    }

    if (current) {
      this.options.onCursorChange({
        measureIndex: current.segment.measureIndex,
        eventId: current.segment.eventId,
        tick: current.segment.startTick,
      });
    }

    this.rafId = window.requestAnimationFrame(this.updateCursorFrame);
  };

  async play(): Promise<void> {
    if (this.playing) return;
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    this.schedule = buildPlaybackSchedule(this.options.getScore());
    if (this.schedule.totalTicks <= 0) return;

    this.nextNoteIdx = 0;
    this.nextBeatIdx = 0;
    this.nextSegIdx = 0;
    this.timedSegments = [];
    this.playbackEndTime = null;
    this.lastAnchorTick = 0;
    this.lastAnchorTime = ctx.currentTime + 0.05;
    this.lastBpm = Math.max(30, Math.min(240, this.options.getBpm()));
    this.playing = true;

    this.options.onStateChange(true);
    this.pumpScheduler();
    this.schedulerTimer = window.setInterval(this.pumpScheduler, SCHEDULER_INTERVAL_MS);
    this.rafId = window.requestAnimationFrame(this.updateCursorFrame);
  }

  stop(): void {
    if (this.schedulerTimer !== null) {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    const now = this.ctx?.currentTime ?? 0;
    for (const voice of Array.from(this.activeVoices)) {
      voice.stopAt(now);
    }
    this.activeVoices.clear();

    const wasPlaying = this.playing;
    this.playing = false;
    this.schedule = null;
    this.timedSegments = [];
    this.playbackEndTime = null;

    this.options.onCursorChange(null);
    if (wasPlaying) {
      this.options.onStateChange(false);
    }
  }

  /** 악보 수정 시 즉시 재생을 중단하고 모든 활성 노드를 정리한다. */
  notifyScoreChanged(): void {
    if (this.playing || this.activeVoices.size > 0) {
      this.stop();
    }
  }
}
