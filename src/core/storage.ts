/**
 * 클라이언트 전용 localStorage 자동 저장 및 JSON 파일 입출력 직렬화·검증 모듈.
 * - 저장 데이터에는 schemaVersion: 2를 포함하며 일시적 UI 상태는 제외한다.
 * - 손상된 JSON, 필수 필드 누락, 버전 불일치, 박자 초과 마디는 거부하고 원본 악보·손상 데이터를 보존한다.
 */

import {
  type Score,
  MAX_BPM,
  MAX_TITLE_LENGTH,
  MIN_BPM,
  isValidKeySignature,
  isValidTimeSignature,
} from './schema';
import { validateScore } from './validator';

export const AUTOSAVE_STORAGE_KEY = 'sheet-sketch-editor:autosave:v2';
export const SUPPORTED_SCHEMA_VERSION = 2;

export type ParseScoreResult =
  | { ok: true; score: Score }
  | { ok: false; error: string };

export type LoadStorageResult =
  | { status: 'empty' }
  | { status: 'ok'; score: Score }
  | { status: 'corrupted'; error: string; rawPreview: string }
  | { status: 'unavailable'; error: string };

export type SaveStorageResult =
  | { ok: true }
  | { ok: false; error: string; quotaExceeded?: boolean };

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 순수 악보 데이터(Score)만 JSON 문자열로 직렬화한다.
 */
export function serializeScore(score: Score): string {
  const clean: Score = {
    schemaVersion: SUPPORTED_SCHEMA_VERSION,
    title: score.title,
    keySignature: score.keySignature,
    timeSignature: {
      numerator: score.timeSignature.numerator,
      denominator: score.timeSignature.denominator,
    },
    bpm: score.bpm,
    ...(score.pickupTicks && score.pickupTicks > 0 ? { pickupTicks: score.pickupTicks } : {}),
    measures: structuredClone(score.measures),
    slurs: structuredClone(score.slurs),
  };
  return JSON.stringify(clean, null, 2);
}

/**
 * JSON 문자열을 엄격 파싱하고 스키마 버전·필수 필드·192틱(4분=48틱) 박자 검증기를 통과시킨다.
 */
export function parseAndValidateScoreJson(rawJson: string): ParseScoreResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    const detail = err instanceof Error ? err.message : '구문 오류';
    return { ok: false, error: `손상된 JSON 파일입니다 (${detail}).` };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, error: '악보 JSON 루트는 객체여야 합니다.' };
  }

  if (parsed.schemaVersion !== SUPPORTED_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `지원하지 않는 schemaVersion입니다 (지원: ${SUPPORTED_SCHEMA_VERSION}, 입력: ${String(parsed.schemaVersion)}).`,
    };
  }

  if (typeof parsed.title !== 'string' || !parsed.title.trim() || parsed.title.trim().length > MAX_TITLE_LENGTH) {
    return { ok: false, error: `필수 필드 title이 누락되었거나 올바르지 않습니다 (1~${MAX_TITLE_LENGTH}자).` };
  }

  if (typeof parsed.keySignature !== 'string' || !isValidKeySignature(parsed.keySignature)) {
    return { ok: false, error: `필수 필드 keySignature가 올바르지 않습니다: ${String(parsed.keySignature)}` };
  }

  if (!isPlainObject(parsed.timeSignature)) {
    return { ok: false, error: '필수 필드 timeSignature가 누락되었습니다.' };
  }
  const tsNum = parsed.timeSignature.numerator;
  const tsDen = parsed.timeSignature.denominator;
  if (
    typeof tsNum !== 'number' ||
    typeof tsDen !== 'number' ||
    !isValidTimeSignature({ numerator: tsNum, denominator: tsDen as Score['timeSignature']['denominator'] })
  ) {
    return { ok: false, error: `박자표(timeSignature)가 올바르지 않습니다: ${String(tsNum)}/${String(tsDen)}` };
  }

  if (typeof parsed.bpm !== 'number' || !Number.isInteger(parsed.bpm) || parsed.bpm < MIN_BPM || parsed.bpm > MAX_BPM) {
    return { ok: false, error: `필수 필드 bpm이 올바르지 않습니다 (${MIN_BPM}~${MAX_BPM} 정수).` };
  }

  if (!Array.isArray(parsed.measures) || parsed.measures.length < 1) {
    return { ok: false, error: '필수 필드 measures 배열이 누락되었거나 비어 있습니다.' };
  }

  if (!Array.isArray(parsed.slurs)) {
    return { ok: false, error: '필수 필드 slurs 배열이 누락되었습니다.' };
  }

  for (let i = 0; i < parsed.measures.length; i++) {
    const m = parsed.measures[i];
    if (!isPlainObject(m)) {
      return { ok: false, error: `${i + 1}번째 마디 데이터가 객체가 아닙니다.` };
    }
    if (typeof m.index !== 'number' || !Array.isArray(m.chords) || !Array.isArray(m.events)) {
      return { ok: false, error: `${i + 1}마디에 필수 필드(index, chords, events)가 누락되었습니다.` };
    }
    if (m.section !== null && typeof m.section !== 'string') {
      return { ok: false, error: `${i + 1}마디 section 필드는 문자열 또는 null이어야 합니다.` };
    }
  }

  for (let i = 0; i < parsed.slurs.length; i++) {
    const s = parsed.slurs[i];
    if (
      !isPlainObject(s) ||
      typeof s.id !== 'string' ||
      typeof s.startEventId !== 'string' ||
      typeof s.endEventId !== 'string'
    ) {
      return { ok: false, error: `slurs[${i}] 항목의 필수 필드가 누락되었습니다.` };
    }
  }

  const candidate = parsed as unknown as Score;
  const validation = validateScore(candidate);
  if (!validation.valid) {
    return {
      ok: false,
      error: `박자/스키마 검증 실패: ${validation.errors[0]?.message ?? '유효하지 않은 악보 데이터'}`,
    };
  }

  return { ok: true, score: structuredClone(candidate) };
}

/**
 * 악보 제목을 OS 안전한 .json 파일명으로 변환한다.
 */
export function makeSafeFilename(title: string): string {
  const cleaned = title
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._]+$/g, '')
    .slice(0, 60);
  return `${cleaned || 'score-sketch'}.json`;
}

function getBrowserStorage(override?: StorageLike): StorageLike | null {
  if (override) return override;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function saveScoreToStorage(score: Score, storageOverride?: StorageLike): SaveStorageResult {
  const storage = getBrowserStorage(storageOverride);
  if (!storage) {
    return { ok: false, error: '저장 실패 (localStorage 접근 불가)' };
  }
  try {
    storage.setItem(AUTOSAVE_STORAGE_KEY, serializeScore(score));
    return { ok: true };
  } catch (err) {
    const isQuota =
      err instanceof Error &&
      (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED');
    return {
      ok: false,
      quotaExceeded: isQuota,
      error: isQuota ? '저장 실패 (브라우저 저장 공간 초과)' : '저장 실패',
    };
  }
}

export function loadScoreFromStorage(storageOverride?: StorageLike): LoadStorageResult {
  const storage = getBrowserStorage(storageOverride);
  if (!storage) {
    return { status: 'unavailable', error: 'localStorage에 접근할 수 없어 빈 악보로 시작합니다.' };
  }

  let raw: string | null = null;
  try {
    raw = storage.getItem(AUTOSAVE_STORAGE_KEY);
  } catch {
    return { status: 'unavailable', error: 'localStorage 읽기에 실패해 빈 악보로 시작합니다.' };
  }

  if (raw === null) {
    return { status: 'empty' };
  }

  const parsed = parseAndValidateScoreJson(raw);
  if (!parsed.ok) {
    return {
      status: 'corrupted',
      error: parsed.error,
      rawPreview: raw.slice(0, 160),
    };
  }

  return { status: 'ok', score: parsed.score };
}
