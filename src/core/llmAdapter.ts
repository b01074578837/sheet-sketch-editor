/**
 * LLM 어댑터 인터페이스, 서버 프록시(Gemini) 클라이언트, 스텁 구현체 및 JSON Patch 검증/적용 파이프라인.
 *
 * [보안 원칙]
 * - 클라이언트 번들에는 API 비밀 키를 절대 포함하지 않는다.
 * - 실제 Gemini 호출은 Netlify Function(`/api/gemini-patch`, `netlify/functions/gemini-patch.mts`)에서 수행한다.
 * - 반환된 모든 JSON Patch는 반드시 validateAndApplyLLMPatch()로 192틱 정수 스키마 검증을 통과해야 반영된다.
 */

import {
  type AccidentalType,
  type DiatonicStep,
  type InputDuration,
  type KeySignature,
  type Pitch,
  type Score,
  type TimeSignature,
  DIATONIC_STEPS,
  INPUT_DURATIONS,
  MIN_TICK_STEP,
  durationToTicks,
  formatPitchLabel,
  formatTimeSignature,
  getBeatTicks,
  getEffectiveTimeSignature,
  getMeasureExpectedTicks,
  isSameTimeSignature,
  isValidKeySignature,
  isValidTimeSignature,
  parseTimeSignatureInput,
} from './schema';
import {
  type CommandApplyResult,
  type ScoreCommandParser,
} from './commandParser';
import {
  type AIKeyController,
  type DesktopAIBridge,
  getDesktopBridge,
} from './desktopBridge';
import { createClientBYOKController } from './clientByok';
import {
  type EventDraft,
  addMeasures,
  changeBpm,
  changeKeySignature,
  changeTimeSignature,
  changeTitle,
  clearMeasureChords,
  replaceMeasureEvents,
  setChordAtTick,
  setMeasureSection,
  validateScore,
} from './validator';

export type LLMPatchOperation = 'replace_measures' | 'append_measures' | 'update_meta';

export type LLMPatchPitch =
  | string
  | {
      step: DiatonicStep;
      octave: number;
      accidental?: AccidentalType;
    };

export interface LLMPatchEvent {
  /** 기존 호환 필드 ('note' | 'rest') */
  kind?: 'note' | 'rest';
  /** Gemini 프롬프트 JSON Patch 필드 ('note' | 'rest') */
  type?: 'note' | 'rest';
  duration: InputDuration;
  /** 기존 호환 필드 (0 | 1) */
  dots?: 0 | 1;
  /** Gemini 프롬프트 JSON Patch 필드 (boolean) */
  dotted?: boolean;
  /** scientific pitch notation ("C4", "F#4", "Bb3") 또는 객체 형태 */
  pitch?: LLMPatchPitch | null;
  tieToNext?: boolean | null;
  lyric?: string | null;
}

export interface LLMPatchChord {
  tick?: number;
  beat?: number;
  symbol: string;
}

export interface LLMPatchMeasure {
  /** 0-based 마디 인덱스 (Gemini JSON Patch 규격) */
  index?: number;
  /** 1-based 마디 번호 (기존 호환 규격) */
  measureNumber?: number;
  section?: string | null;
  chords?: LLMPatchChord[];
  events?: LLMPatchEvent[];
}

export interface LLMPatchMeta {
  title?: string | null;
  keySignature?: KeySignature | string | null;
  timeSignature?: TimeSignature | string | null;
  bpm?: number | null;
}

export interface LLMPatchPayload {
  operation: LLMPatchOperation;
  meta?: LLMPatchMeta | null;
  measures?: LLMPatchMeasure[];
  error?: string | null;
}

export interface LLMPatchAdapter {
  readonly id: string;
  readonly enabled: boolean;
  readonly endpoint?: string;
  generatePatch(prompt: string, score: Score): Promise<LLMPatchPayload>;
}

export interface CompactScoreSummary {
  title: string;
  keySignature: KeySignature;
  timeSignature: string;
  bpm: number;
  pickupTicks?: number;
  totalMeasures: number;
  measures: Array<{
    index: number;
    section: string | null;
    keySignature?: KeySignature;
    timeSignature?: string;
    chords: Array<{ beat: number; symbol: string }>;
    events: Array<{
      type: 'note' | 'rest';
      pitch?: string;
      duration: string;
      dotted: boolean;
      tieToNext?: boolean;
      lyric?: string;
    }>;
  }>;
}

export const STUB_DISABLED_MESSAGE = 'API 미연결(스텁 모드)';
export const DEFAULT_LLM_PROXY_URL = '/api/gemini-patch';
const PROXY_TIMEOUT_MS = 48_000;

/**
 * 기본 비활성 LLM 어댑터 구현체.
 * 외부 네트워크 요청 없이 즉시 스텁 안내 오류를 반환한다.
 */
export function createDisabledLLMAdapter(): LLMPatchAdapter {
  return {
    id: 'disabled-stub',
    enabled: false,
    async generatePatch(_prompt: string, _score: Score): Promise<LLMPatchPayload> {
      return {
        operation: 'update_meta',
        measures: [],
        error: STUB_DISABLED_MESSAGE,
      };
    },
  };
}

/**
 * Phase 2 공통 ScoreCommandParser 인터페이스와 연결되는 스텁 파서 래퍼.
 * 오프라인/테스트 환경에서 외부 요청 없이 상태 불변 안내를 반환한다.
 */
export function createStubAICommandParser(): ScoreCommandParser {
  return {
    name: 'ai-stub-parser',
    parse() {
      return {
        ok: false,
        commands: [],
        message: STUB_DISABLED_MESSAGE,
        error: `${STUB_DISABLED_MESSAGE} — 외부 API 요청 없이 현재 악보를 유지합니다.`,
      };
    },
  };
}

function getConfiguredProxyUrl(): string {
  try {
    const envUrl = import.meta.env?.VITE_LLM_PROXY_URL;
    if (typeof envUrl === 'string' && envUrl.trim().length > 0) {
      return envUrl.trim();
    }
  } catch {
    // Node/비-Vite 테스트 환경 폴백
  }
  return DEFAULT_LLM_PROXY_URL;
}

function formatPitchForPrompt(pitch: Pitch): string {
  return `${pitch.step}${pitch.accidental ?? ''}${pitch.octave}`;
}

/**
 * 프록시 서버/Gemini에 전달할 토큰 절약형 악보 요약 객체를 만든다.
 */
export function summarizeScoreForLLM(score: Score): CompactScoreSummary {
  return {
    title: score.title,
    keySignature: score.keySignature,
    timeSignature: formatTimeSignature(score.timeSignature),
    bpm: score.bpm,
    ...(score.pickupTicks ? { pickupTicks: score.pickupTicks } : {}),
    totalMeasures: score.measures.length,
    measures: score.measures.map((m, idx) => {
      const effTs = getEffectiveTimeSignature(score, idx);
      const beatTicks = getBeatTicks(effTs);
      return {
        index: idx,
        section: m.section,
        ...(m.keySignature ? { keySignature: m.keySignature } : {}),
        ...(m.timeSignature ? { timeSignature: formatTimeSignature(m.timeSignature) } : {}),
        chords: m.chords.map((c) => ({
          beat: Number((c.tick / beatTicks + 1).toFixed(3)),
          symbol: c.symbol,
        })),
        events: m.events.map((ev) => ({
          type: ev.kind,
          ...(ev.kind === 'note' && ev.pitch ? { pitch: formatPitchForPrompt(ev.pitch) } : {}),
          duration: ev.duration,
          dotted: ev.dots === 1,
          ...(ev.tieToNext ? { tieToNext: true } : {}),
          ...(ev.lyric ? { lyric: ev.lyric } : {}),
        })),
      };
    }),
  };
}

/**
 * 서버/Edge 프록시(Netlify Function: /api/gemini-patch)를 호출하는 LLM 어댑터.
 * 네트워크/404/미설정/파싱 오류 시 예외를 던지지 않고 error 필드가 채워진 페이로드를 반환한다.
 */
export function createProxyLLMAdapter(endpoint = getConfiguredProxyUrl()): LLMPatchAdapter {
  return {
    id: 'gemini-netlify-proxy',
    enabled: true,
    endpoint,
    async generatePatch(prompt: string, score: Score): Promise<LLMPatchPayload> {
      const trimmed = prompt.trim();
      if (!trimmed) {
        return {
          operation: 'update_meta',
          measures: [],
          error: 'AI에게 전달할 지시를 입력하세요.',
        };
      }

      const controller = new AbortController();
      const timeoutId = globalThis.setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            prompt: trimmed,
            score: summarizeScoreForLLM(score),
          }),
          signal: controller.signal,
        });

        const text = await res.text();
        let parsed: unknown = null;
        if (text.trim()) {
          try {
            parsed = JSON.parse(text);
          } catch {
            parsed = null;
          }
        }

        if (!res.ok) {
          if (isPlainObject(parsed) && typeof parsed.error === 'string' && parsed.error.trim()) {
            return { operation: 'update_meta', measures: [], error: parsed.error.trim() };
          }
          if (res.status === 404) {
            return {
              operation: 'update_meta',
              measures: [],
              error:
                'AI 프록시(/api/gemini-patch)를 찾을 수 없습니다. 정적 미리보기 대신 start-editor-ai.bat(netlify dev) 또는 Netlify 배포 환경에서 실행하세요.',
            };
          }
          return {
            operation: 'update_meta',
            measures: [],
            error: `AI 프록시 요청 실패 (HTTP ${res.status}).`,
          };
        }

        if (!isPlainObject(parsed)) {
          return {
            operation: 'update_meta',
            measures: [],
            error: 'AI 프록시가 올바른 JSON Patch 객체를 반환하지 않았습니다.',
          };
        }

        return parsed as unknown as LLMPatchPayload;
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') {
          return {
            operation: 'update_meta',
            measures: [],
            error: 'AI 응답 대기 시간이 초과되었습니다. 지시를 짧게 나누어 다시 시도하세요.',
          };
        }
        return {
          operation: 'update_meta',
          measures: [],
          error:
            'AI 프록시 서버에 연결할 수 없습니다. 로컬에서 AI 기능을 쓰려면 start-editor-ai.bat(netlify dev)으로 실행하세요.',
        };
      } finally {
        globalThis.clearTimeout(timeoutId);
      }
    },
  };
}

/**
 * Electron 배포용 데스크톱 앱(BYOK) 어댑터.
 * API 키는 OS 보안 저장소(Windows DPAPI / Electron safeStorage)에 암호화 저장되며,
 * 렌더러가 아닌 메인 프로세스에서만 복호화해 Gemini API를 직접 호출한다.
 */
export function createDesktopBYOKLLMAdapter(bridge: DesktopAIBridge): LLMPatchAdapter {
  return {
    id: 'gemini-desktop-byok',
    enabled: true,
    async generatePatch(prompt: string, score: Score): Promise<LLMPatchPayload> {
      const trimmed = prompt.trim();
      if (!trimmed) {
        return {
          operation: 'update_meta',
          measures: [],
          error: 'AI에게 전달할 지시를 입력하세요.',
        };
      }
      try {
        const res = await bridge.generatePatch(trimmed, summarizeScoreForLLM(score));
        if (!isPlainObject(res)) {
          return {
            operation: 'update_meta',
            measures: [],
            error: 'AI가 올바른 JSON Patch 객체를 반환하지 않았습니다.',
          };
        }
        return res as unknown as LLMPatchPayload;
      } catch {
        return {
          operation: 'update_meta',
          measures: [],
          error: '데스크톱 AI 호출 중 오류가 발생했습니다.',
        };
      }
    },
  };
}

/**
 * Android(Capacitor Keystore) / iPad·iPhone·웹 PWA 통합 BYOK 어댑터.
 */
export function createClientBYOKLLMAdapter(controller: AIKeyController): LLMPatchAdapter {
  return {
    id: `gemini-${controller.kind}`,
    enabled: true,
    async generatePatch(prompt: string, score: Score): Promise<LLMPatchPayload> {
      const trimmed = prompt.trim();
      if (!trimmed) {
        return {
          operation: 'update_meta',
          measures: [],
          error: 'AI에게 전달할 지시를 입력하세요.',
        };
      }
      try {
        const res = await controller.generatePatch(trimmed, summarizeScoreForLLM(score));
        if (!isPlainObject(res)) {
          return {
            operation: 'update_meta',
            measures: [],
            error: 'AI가 올바른 JSON Patch 객체를 반환하지 않았습니다.',
          };
        }
        return res as unknown as LLMPatchPayload;
      } catch {
        return {
          operation: 'update_meta',
          measures: [],
          error: 'AI 호출 중 오류가 발생했습니다.',
        };
      }
    },
  };
}

/**
 * 실행 환경 자동 감지 어댑터:
 * - Electron 데스크톱 앱: BYOK 어댑터 (Windows DPAPI 암호화 저장)
 * - Android Capacitor / iPad·iPhone·웹 PWA: 클라이언트 BYOK 어댑터 (Keystore / 브라우저 로컬)
 * - 비브라우저(Node 테스트 등): 서버 프록시 어댑터 (/api/gemini-patch)
 */
export function createAutoLLMAdapter(endpoint?: string): LLMPatchAdapter {
  const bridge = getDesktopBridge();
  if (bridge) {
    return createDesktopBYOKLLMAdapter(bridge);
  }
  if (typeof window !== 'undefined') {
    return createClientBYOKLLMAdapter(createClientBYOKController());
  }
  return createProxyLLMAdapter(endpoint);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * scientific pitch notation("C4", "F#4", "Bb3", "Cn4") 또는 객체 형태를 Pitch로 파싱한다.
 */
export function parsePatchPitch(
  rawPitch: unknown,
): { ok: true; pitch: Pitch } | { ok: false; error: string } {
  if (typeof rawPitch === 'string') {
    const trimmed = rawPitch.trim();
    const match = /^([A-Ga-g])(#|b|n)?([0-8])$/.exec(trimmed);
    if (!match) {
      return { ok: false, error: `잘못된 음높이 표기입니다 (${trimmed}). 예: C4, F#4, Bb3` };
    }
    const step = match[1]!.toUpperCase() as DiatonicStep;
    const acc = match[2] as AccidentalType | undefined;
    const octave = Number(match[3]);
    return {
      ok: true,
      pitch: {
        step,
        octave,
        ...(acc ? { accidental: acc } : {}),
      },
    };
  }

  if (isPlainObject(rawPitch)) {
    const step = rawPitch.step;
    const octave = rawPitch.octave;
    const acc = rawPitch.accidental;
    if (typeof step !== 'string' || !(DIATONIC_STEPS as readonly string[]).includes(step)) {
      return { ok: false, error: `잘못된 음이름입니다 (${String(step)}).` };
    }
    if (typeof octave !== 'number' || !Number.isInteger(octave) || octave < 0 || octave > 8) {
      return { ok: false, error: `잘못된 옥타브입니다 (${String(octave)}).` };
    }
    if (acc !== undefined && acc !== '#' && acc !== 'b' && acc !== 'n') {
      return { ok: false, error: `잘못된 임시표입니다 (${String(acc)}).` };
    }
    return {
      ok: true,
      pitch: {
        step: step as DiatonicStep,
        octave,
        ...(acc ? { accidental: acc } : {}),
      },
    };
  }

  return { ok: false, error: 'pitch가 누락되었거나 형식이 올바르지 않습니다.' };
}

function parsePatchTimeSignature(
  rawTs: unknown,
): { ok: true; value: TimeSignature } | { ok: false; error: string } {
  if (typeof rawTs === 'string') {
    const parsed = parseTimeSignatureInput(rawTs);
    return parsed.ok ? { ok: true, value: parsed.value } : { ok: false, error: parsed.message };
  }
  if (
    isPlainObject(rawTs) &&
    typeof rawTs.numerator === 'number' &&
    typeof rawTs.denominator === 'number' &&
    isValidTimeSignature({
      numerator: rawTs.numerator,
      denominator: rawTs.denominator as TimeSignature['denominator'],
    })
  ) {
    return {
      ok: true,
      value: {
        numerator: rawTs.numerator,
        denominator: rawTs.denominator as TimeSignature['denominator'],
      },
    };
  }
  return { ok: false, error: `meta.timeSignature가 유효하지 않습니다: ${String(rawTs)}` };
}

function convertPatchEvents(rawEvents: unknown): { ok: true; drafts: EventDraft[] } | { ok: false; error: string } {
  if (!Array.isArray(rawEvents)) {
    return { ok: false, error: 'events 필드는 배열이어야 합니다.' };
  }

  const drafts: EventDraft[] = [];
  for (let i = 0; i < rawEvents.length; i++) {
    const item = rawEvents[i];
    if (!isPlainObject(item)) {
      return { ok: false, error: `events[${i}] 항목이 객체가 아닙니다.` };
    }

    if (item.kind !== undefined && item.type !== undefined && item.kind !== item.type) {
      return { ok: false, error: `events[${i}]의 kind와 type 값이 서로 다릅니다.` };
    }
    const kind = item.kind ?? item.type;
    if (kind !== 'note' && kind !== 'rest') {
      return { ok: false, error: `events[${i}].kind/type은 'note' 또는 'rest'여야 합니다.` };
    }

    const duration = item.duration;
    if (typeof duration !== 'string' || !(INPUT_DURATIONS as readonly string[]).includes(duration)) {
      return { ok: false, error: `events[${i}].duration이 올바르지 않습니다: ${String(duration)}` };
    }

    let dots: 0 | 1;
    if (item.dots !== undefined) {
      if (item.dots !== 0 && item.dots !== 1) {
        return { ok: false, error: `events[${i}].dots는 0 또는 1이어야 합니다.` };
      }
      dots = item.dots;
    } else if (item.dotted !== undefined) {
      if (typeof item.dotted !== 'boolean') {
        return { ok: false, error: `events[${i}].dotted는 boolean이어야 합니다.` };
      }
      dots = item.dotted ? 1 : 0;
    } else {
      dots = 0;
    }

    if (item.tieToNext !== undefined && item.tieToNext !== null && typeof item.tieToNext !== 'boolean') {
      return { ok: false, error: `events[${i}].tieToNext는 boolean이어야 합니다.` };
    }

    // 192틱(4분=48틱) 정수 길이 검증
    try {
      durationToTicks(duration as InputDuration, dots);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : '유효하지 않은 음표 길이입니다.' };
    }

    if (kind === 'rest') {
      if (item.tieToNext === true) {
        return { ok: false, error: `events[${i}]: 쉼표에는 tieToNext를 지정할 수 없습니다.` };
      }
      drafts.push({
        kind: 'rest',
        duration: duration as InputDuration,
        dots,
      });
      continue;
    }

    const pitchRes = parsePatchPitch(item.pitch);
    if (!pitchRes.ok) {
      return { ok: false, error: `events[${i}]: ${pitchRes.error}` };
    }

    const lyric =
      typeof item.lyric === 'string' && item.lyric.trim().length > 0 ? item.lyric.trim() : undefined;
    drafts.push({
      kind: 'note',
      duration: duration as InputDuration,
      dots,
      pitch: pitchRes.pitch,
      ...(item.tieToNext === true ? { tieToNext: true } : {}),
      ...(lyric ? { lyric } : {}),
    });
  }

  return { ok: true, drafts };
}

function applyMetaPatch(
  working: Score,
  rawMeta: unknown,
  applyOnlyIfChanged: boolean,
): { ok: true; score: Score } | { ok: false; message: string } {
  if (!isPlainObject(rawMeta)) {
    return { ok: false, message: 'meta 필드는 객체여야 합니다.' };
  }

  let next = working;
  if (rawMeta.title !== undefined && rawMeta.title !== null) {
    if (typeof rawMeta.title !== 'string') {
      return { ok: false, message: 'meta.title은 문자열이어야 합니다.' };
    }
    if (!applyOnlyIfChanged || rawMeta.title.trim() !== next.title) {
      const r = changeTitle(next, rawMeta.title);
      if (!r.ok) return { ok: false, message: r.message };
      next = r.score;
    }
  }
  if (rawMeta.keySignature !== undefined && rawMeta.keySignature !== null) {
    if (typeof rawMeta.keySignature !== 'string' || !isValidKeySignature(rawMeta.keySignature)) {
      return { ok: false, message: `유효하지 않은 조표입니다: ${String(rawMeta.keySignature)}` };
    }
    if (!applyOnlyIfChanged || rawMeta.keySignature !== next.keySignature) {
      const r = changeKeySignature(next, rawMeta.keySignature);
      if (!r.ok) return { ok: false, message: r.message };
      next = r.score;
    }
  }
  if (rawMeta.timeSignature !== undefined && rawMeta.timeSignature !== null) {
    const tsRes = parsePatchTimeSignature(rawMeta.timeSignature);
    if (!tsRes.ok) return { ok: false, message: tsRes.error };
    if (!applyOnlyIfChanged || !isSameTimeSignature(tsRes.value, next.timeSignature)) {
      const r = changeTimeSignature(next, tsRes.value);
      if (!r.ok) return { ok: false, message: r.message };
      next = r.score;
    }
  }
  if (rawMeta.bpm !== undefined && rawMeta.bpm !== null) {
    if (typeof rawMeta.bpm !== 'number') {
      return { ok: false, message: 'meta.bpm은 정수여야 합니다.' };
    }
    if (!applyOnlyIfChanged || rawMeta.bpm !== next.bpm) {
      const r = changeBpm(next, rawMeta.bpm);
      if (!r.ok) return { ok: false, message: r.message };
      next = r.score;
    }
  }

  return { ok: true, score: next };
}

function applyMeasurePatchFields(
  working: Score,
  measureIndex: number,
  mPatch: Record<string, unknown>,
): { ok: true; score: Score } | { ok: false; error: string } {
  let next = working;

  if (mPatch.events !== undefined) {
    const converted = convertPatchEvents(mPatch.events);
    if (!converted.ok) return { ok: false, error: `${measureIndex + 1}마디: ${converted.error}` };
    const repRes = replaceMeasureEvents(next, measureIndex, converted.drafts);
    if (!repRes.ok) return { ok: false, error: repRes.message };
    next = repRes.score;
  }

  if (mPatch.section !== undefined) {
    if (mPatch.section !== null && typeof mPatch.section !== 'string') {
      return { ok: false, error: `${measureIndex + 1}마디 section은 문자열 또는 null이어야 합니다.` };
    }
    const secRes = setMeasureSection(next, measureIndex, mPatch.section);
    if (!secRes.ok) return { ok: false, error: secRes.message };
    next = secRes.score;
  }

  if (mPatch.chords !== undefined) {
    if (!Array.isArray(mPatch.chords)) {
      return { ok: false, error: `${measureIndex + 1}마디 chords는 배열이어야 합니다.` };
    }
    const clearRes = clearMeasureChords(next, measureIndex);
    if (!clearRes.ok) return { ok: false, error: clearRes.message };
    next = clearRes.score;

    const effTs = getEffectiveTimeSignature(next, measureIndex);
    const beatTicks = getBeatTicks(effTs);
    const expectedTicks = getMeasureExpectedTicks(next, measureIndex);

    for (const cItem of mPatch.chords) {
      if (!isPlainObject(cItem) || typeof cItem.symbol !== 'string') {
        return { ok: false, error: `${measureIndex + 1}마디 코드 항목 형식이 올바르지 않습니다.` };
      }
      let tick: number;
      if (typeof cItem.tick === 'number') {
        tick = cItem.tick;
      } else if (typeof cItem.beat === 'number' && Number.isFinite(cItem.beat) && cItem.beat >= 1) {
        const rawTick = (cItem.beat - 1) * beatTicks;
        const rounded = Math.round(rawTick);
        if (Math.abs(rawTick - rounded) > 1e-6 || rounded % MIN_TICK_STEP !== 0) {
          return {
            ok: false,
            error: `${measureIndex + 1}마디 코드 위치(beat: ${cItem.beat})가 정수 틱으로 정확히 변환되지 않습니다.`,
          };
        }
        tick = rounded;
      } else if (cItem.beat === undefined && cItem.tick === undefined) {
        tick = 0;
      } else {
        return {
          ok: false,
          error: `${measureIndex + 1}마디 코드 위치(beat/tick)가 유효하지 않습니다.`,
        };
      }
      if (!Number.isInteger(tick) || tick < 0 || tick >= expectedTicks) {
        return { ok: false, error: `${measureIndex + 1}마디 코드 위치(${tick}틱)가 정원 범위를 벗어났습니다.` };
      }
      const cRes = setChordAtTick(next, measureIndex, tick, cItem.symbol);
      if (!cRes.ok) return { ok: false, error: cRes.message };
      next = cRes.score;
    }
  }

  return { ok: true, score: next };
}

function resolveReplaceMeasureIndex(
  rawM: Record<string, unknown>,
  totalMeasures: number,
): { ok: true; measureIndex: number } | { ok: false; error: string } {
  if (rawM.index !== undefined) {
    if (
      typeof rawM.index !== 'number' ||
      !Number.isInteger(rawM.index) ||
      rawM.index < 0 ||
      rawM.index >= totalMeasures
    ) {
      return {
        ok: false,
        error: `존재하지 않는 마디 인덱스입니다: ${String(rawM.index)} (허용 범위: 0~${totalMeasures - 1})`,
      };
    }
    return { ok: true, measureIndex: rawM.index };
  }

  const num = rawM.measureNumber;
  if (typeof num !== 'number' || !Number.isInteger(num) || num < 1 || num > totalMeasures) {
    return {
      ok: false,
      error: `존재하지 않는 마디 번호입니다: ${String(num)} (현재 총 ${totalMeasures}마디)`,
    };
  }
  return { ok: true, measureIndex: num - 1 };
}

/**
 * LLM JSON Patch를 어댑터 경계에서 엄격 검증하고 기존 192틱(4분=48틱) 정수 스키마에 원자적으로 적용한다.
 * error 필드가 있거나 검증 실패 시 원본 악보를 전혀 수정하지 않고 오류를 반환한다.
 */
export function validateAndApplyLLMPatch(score: Score, rawPatch: unknown): CommandApplyResult {
  if (!isPlainObject(rawPatch)) {
    return { ok: false, score, message: 'LLM Patch payload는 JSON 객체여야 합니다.' };
  }

  if (rawPatch.error !== undefined && rawPatch.error !== null) {
    if (typeof rawPatch.error !== 'string') {
      return { ok: false, score, message: 'error 필드는 문자열 또는 null이어야 합니다.' };
    }
    if (rawPatch.error.trim().length > 0) {
      return { ok: false, score, message: rawPatch.error.trim() };
    }
  }

  const operation = rawPatch.operation;
  if (operation !== 'replace_measures' && operation !== 'append_measures' && operation !== 'update_meta') {
    return {
      ok: false,
      score,
      message: `지원하지 않는 operation입니다: ${String(operation)}`,
    };
  }

  let working = structuredClone(score);

  if (operation === 'update_meta') {
    if (!isPlainObject(rawPatch.meta)) {
      return { ok: false, score, message: 'update_meta에는 meta 객체가 필요합니다.' };
    }
    const metaRes = applyMetaPatch(working, rawPatch.meta, false);
    if (!metaRes.ok) return { ok: false, score, message: metaRes.message };
    working = metaRes.score;

    // LLM이 복합 요청("BPM 변경 + 1마디 수정")에서 operation="update_meta"와 measures[]를 함께 반환해도 원자 반영
    if (Array.isArray(rawPatch.measures) && rawPatch.measures.length > 0) {
      for (const rawM of rawPatch.measures) {
        if (!isPlainObject(rawM)) {
          return { ok: false, score, message: 'measures 항목은 객체여야 합니다.' };
        }
        const idxRes = resolveReplaceMeasureIndex(rawM, working.measures.length);
        if (!idxRes.ok) return { ok: false, score, message: idxRes.error };
        const applied = applyMeasurePatchFields(working, idxRes.measureIndex, rawM);
        if (!applied.ok) return { ok: false, score, message: applied.error };
        working = applied.score;
      }
    }
  } else {
    // Gemini 규격에서는 replace_measures / append_measures에도 meta가 함께 올 수 있다.
    if (rawPatch.meta !== undefined && rawPatch.meta !== null) {
      const metaRes = applyMetaPatch(working, rawPatch.meta, true);
      if (!metaRes.ok) return { ok: false, score, message: metaRes.message };
      working = metaRes.score;
    }

    if (operation === 'replace_measures') {
      if (!Array.isArray(rawPatch.measures) || rawPatch.measures.length === 0) {
        return { ok: false, score, message: 'replace_measures에는 비어 있지 않은 measures 배열이 필요합니다.' };
      }
      for (const rawM of rawPatch.measures) {
        if (!isPlainObject(rawM)) {
          return { ok: false, score, message: 'measures 항목은 객체여야 합니다.' };
        }
        const idxRes = resolveReplaceMeasureIndex(rawM, working.measures.length);
        if (!idxRes.ok) return { ok: false, score, message: idxRes.error };
        const applied = applyMeasurePatchFields(working, idxRes.measureIndex, rawM);
        if (!applied.ok) return { ok: false, score, message: applied.error };
        working = applied.score;
      }
    } else {
      // append_measures
      if (!Array.isArray(rawPatch.measures) || rawPatch.measures.length === 0) {
        return { ok: false, score, message: 'append_measures에는 비어 있지 않은 measures 배열이 필요합니다.' };
      }
      const startIndex = working.measures.length;
      const addRes = addMeasures(working, rawPatch.measures.length);
      if (!addRes.ok) return { ok: false, score, message: addRes.message };
      working = addRes.score;

      for (let i = 0; i < rawPatch.measures.length; i++) {
        const rawM = rawPatch.measures[i];
        if (!isPlainObject(rawM)) {
          return { ok: false, score, message: `추가 마디[${i}]가 객체가 아닙니다.` };
        }
        const applied = applyMeasurePatchFields(working, startIndex + i, rawM);
        if (!applied.ok) return { ok: false, score, message: applied.error };
        working = applied.score;
      }
    }
  }

  const finalCheck = validateScore(working);
  if (!finalCheck.valid) {
    return {
      ok: false,
      score,
      message: finalCheck.errors[0]?.message ?? 'Patch 적용 후 박자 검증에 실패했습니다.',
    };
  }

  return {
    ok: true,
    score: working,
    message: `LLM Patch(${operation}) 검증 및 적용 완료`,
  };
}

// Re-export helper for convenient debug formatting when needed
export { formatPitchLabel };
