/**
 * 순수 재생 스케줄 계산 모듈 (DOM / Web Audio 비의존).
 * 붙임줄(tieToNext)로 연결된 음표들을 단일 발음 노트로 병합하여 총 지속 틱을 계산하고,
 * 메트로놈 강/약박과 시각 커서 세그먼트를 생성한다.
 */

import {
  type DiatonicStep,
  type KeySignature,
  type Pitch,
  type Score,
  TICKS_PER_QUARTER,
  effectiveAccidental,
  getBeatTicks,
  getEffectiveKeySignature,
  getEffectiveTimeSignature,
  getMeasureExpectedTicks,
} from '../core/schema';
import { isTieContinuation } from '../core/validator';

export interface ScheduledNote {
  id: string;
  midi: number;
  frequency: number;
  startTick: number;
  durationTicks: number;
  measureIndex: number;
  coveredEventIds: string[];
}

export interface ScheduledBeat {
  tick: number;
  measureIndex: number;
  isDownbeat: boolean;
}

export interface CursorSegment {
  startTick: number;
  endTick: number;
  measureIndex: number;
  eventId: string;
  kind: 'note' | 'rest';
}

export interface PlaybackSchedule {
  notes: ScheduledNote[];
  beats: ScheduledBeat[];
  segments: CursorSegment[];
  totalTicks: number;
}

const STEP_TO_SEMITONE: Record<DiatonicStep, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

export function pitchToMidi(pitch: Pitch, keySignature: KeySignature): number {
  const base = (pitch.octave + 1) * 12 + STEP_TO_SEMITONE[pitch.step];
  const acc = effectiveAccidental(pitch, keySignature);
  const offset = acc === '#' ? 1 : acc === 'b' ? -1 : 0;
  return base + offset;
}

export function midiToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * 4분음표 = 48틱 기준 틱 수를 초(seconds)로 변환한다.
 */
export function ticksToSeconds(ticks: number, bpm: number): number {
  const safeBpm = Math.max(1, bpm);
  return (ticks / TICKS_PER_QUARTER) * (60 / safeBpm);
}

interface FlatEvent {
  measureIndex: number;
  eventIndex: number;
  globalStartTick: number;
  durationTicks: number;
  eventId: string;
  kind: 'note' | 'rest';
  pitch?: Pitch;
  tieToNext: boolean;
  keySignature: KeySignature;
}

export function buildPlaybackSchedule(score: Score): PlaybackSchedule {
  const flatEvents: FlatEvent[] = [];
  const beats: ScheduledBeat[] = [];
  const segments: CursorSegment[] = [];

  let measureStartTick = 0;

  for (let m = 0; m < score.measures.length; m++) {
    const measure = score.measures[m]!;
    const effTs = getEffectiveTimeSignature(score, m);
    const effKey = getEffectiveKeySignature(score, m);
    const expectedTicks = getMeasureExpectedTicks(score, m);
    const beatTicks = getBeatTicks(effTs);

    // 메트로놈 박 계산 (못갖춘마디는 강박 없이 일반 약박 기준으로 박을 울리되, 정박 마디는 첫 박 강박)
    const isPickup = m === 0 && Boolean(score.pickupTicks && score.pickupTicks > 0);
    for (let offset = 0; offset < expectedTicks; offset += beatTicks) {
      beats.push({
        tick: measureStartTick + offset,
        measureIndex: m,
        isDownbeat: !isPickup && offset === 0,
      });
    }

    for (let eIdx = 0; eIdx < measure.events.length; eIdx++) {
      const ev = measure.events[eIdx]!;
      const globalStart = measureStartTick + ev.startTick;

      segments.push({
        startTick: globalStart,
        endTick: globalStart + ev.durationTicks,
        measureIndex: m,
        eventId: ev.id,
        kind: ev.kind,
      });

      flatEvents.push({
        measureIndex: m,
        eventIndex: eIdx,
        globalStartTick: globalStart,
        durationTicks: ev.durationTicks,
        eventId: ev.id,
        kind: ev.kind,
        pitch: ev.pitch,
        tieToNext: Boolean(ev.tieToNext),
        keySignature: effKey,
      });
    }

    measureStartTick += expectedTicks;
  }

  // 붙임줄 체인 병합: 앞 음표만 1회 어택하고, 뒤이어 연결된 동일 음높이 음표 길이를 합산한다.
  const notes: ScheduledNote[] = [];
  for (let i = 0; i < flatEvents.length; i++) {
    const cur = flatEvents[i]!;
    if (cur.kind !== 'note' || !cur.pitch) continue;
    if (isTieContinuation(score, cur.measureIndex, cur.eventIndex)) continue;

    let totalDuration = cur.durationTicks;
    const coveredEventIds = [cur.eventId];
    let chainIdx = i;

    while (flatEvents[chainIdx]!.tieToNext) {
      const next = flatEvents[chainIdx + 1];
      if (!next || next.kind !== 'note' || !next.pitch) break;
      if (!isTieContinuation(score, next.measureIndex, next.eventIndex)) break;

      totalDuration += next.durationTicks;
      coveredEventIds.push(next.eventId);
      chainIdx += 1;
    }

    const midi = pitchToMidi(cur.pitch, cur.keySignature);
    notes.push({
      id: cur.eventId,
      midi,
      frequency: midiToFrequency(midi),
      startTick: cur.globalStartTick,
      durationTicks: totalDuration,
      measureIndex: cur.measureIndex,
      coveredEventIds,
    });
  }

  return {
    notes,
    beats,
    segments,
    totalTicks: measureStartTick,
  };
}
