/**
 * 규칙 기반 박자 검증기 및 안전 편집 연산.
 * 마디별 유효 조표·박자표(중간 변경 전파), 못갖춘마디(pickupTicks), 특수기호, 마디 복사/붙여넣기를 모두 지원한다.
 */

import {
  type AccidentalType,
  type EventDuration,
  type KeySignature,
  type Measure,
  type MeasureBarlineEnd,
  type MeasureBarlineStart,
  type Pitch,
  type RepetitionMark,
  type Score,
  type ScoreEvent,
  type SlurSpan,
  type TimeSignature,
  type VoltaSpec,
  DIATONIC_STEPS,
  MAX_BPM,
  MAX_TITLE_LENGTH,
  MEASURES_PER_LINE,
  MIN_BPM,
  MIN_TICK_STEP,
  createEmptyMeasure,
  createEventId,
  decomposeTicksIntoRests,
  durationToTicks,
  effectiveAccidental,
  formatDurationLabel,
  formatPitchLabel,
  formatTimeSignature,
  getEffectiveKeySignature,
  getEffectiveTimeSignature,
  getMeasureExpectedTicks,
  getMeasureTicks,
  isSameTimeSignature,
  isValidDurationSpec,
  isValidKeySignature,
  isValidTimeSignature,
} from './schema';

export type ValidationCode =
  | 'INVALID_SCORE_META'
  | 'INVALID_EVENT'
  | 'INVALID_CHORD'
  | 'EVENT_OVERLAP'
  | 'MEASURE_OVERFLOW'
  | 'MEASURE_UNDERFLOW'
  | 'INVALID_TIE'
  | 'INVALID_SLUR';

export interface ValidationIssue {
  code: ValidationCode;
  measureIndex: number;
  eventId?: string;
  message: string;
}

export interface MeasureValidationResult {
  valid: boolean;
  measureIndex: number;
  expectedTicks: number;
  totalTicks: number;
  remainingTicks: number;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

export interface NormalizeMeasureResult {
  ok: boolean;
  measure: Measure;
  expectedTicks: number;
  totalTicks: number;
  autoFilledTicks: number;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

export interface ScoreValidationResult {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  measures: MeasureValidationResult[];
}

export interface EditResult {
  ok: boolean;
  score: Score;
  message: string;
  selectedEventId?: string | null;
  error?: ValidationIssue;
  warning?: ValidationIssue;
}

export const MAX_MEASURES = 64;
export const MAX_SECTION_LENGTH = 24;
export const MAX_CHORD_LENGTH = 24;
export const MAX_LYRIC_LENGTH = 40;

export interface EventDraft {
  kind: 'note' | 'rest';
  duration: EventDuration;
  dots: 0 | 1;
  pitch?: Pitch;
  tieToNext?: boolean;
  lyric?: string;
}

export interface MeasureClipboard {
  events: ScoreEvent[];
  sourceMeasureIndex: number;
  sourceTicks: number;
}

function cloneScore(score: Score): Score {
  return structuredClone(score);
}

function isValidPitch(pitch: Pitch | undefined): pitch is Pitch {
  if (!pitch) return false;
  if (!(DIATONIC_STEPS as readonly string[]).includes(pitch.step)) return false;
  if (!Number.isInteger(pitch.octave) || pitch.octave < 0 || pitch.octave > 8) return false;
  if (
    pitch.accidental !== undefined &&
    pitch.accidental !== '#' &&
    pitch.accidental !== 'b' &&
    pitch.accidental !== 'n'
  ) {
    return false;
  }
  return true;
}

export interface LocatedEvent {
  measureIndex: number;
  eventIndex: number;
  event: ScoreEvent;
}

export function locateEventById(measures: Measure[], eventId: string): LocatedEvent | null {
  for (let m = 0; m < measures.length; m++) {
    const measure = measures[m]!;
    const eIdx = measure.events.findIndex((ev) => ev.id === eventId);
    if (eIdx !== -1) {
      return { measureIndex: m, eventIndex: eIdx, event: measure.events[eIdx]! };
    }
  }
  return null;
}

function compareLocatedOrder(a: LocatedEvent, b: LocatedEvent): number {
  if (a.measureIndex !== b.measureIndex) return a.measureIndex - b.measureIndex;
  return a.event.startTick - b.event.startTick;
}

/**
 * 마디를 수정하지 않고 순수 검증한다.
 * expectedTicksOverride가 주어지면 못갖춘마디 등 비표준 마디 정원으로 검증한다.
 */
export function validateMeasure(
  measure: Measure,
  timeSignature: TimeSignature,
  expectedTicksOverride?: number,
): MeasureValidationResult {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  if (!isValidTimeSignature(timeSignature)) {
    errors.push({
      code: 'INVALID_SCORE_META',
      measureIndex: measure.index,
      message: `지원하지 않는 박자표입니다: ${formatTimeSignature(timeSignature)}`,
    });
    return {
      valid: false,
      measureIndex: measure.index,
      expectedTicks: 0,
      totalTicks: 0,
      remainingTicks: 0,
      errors,
      warnings,
    };
  }

  const expectedTicks = expectedTicksOverride ?? getMeasureTicks(timeSignature);
  let totalTicks = 0;

  for (const chord of measure.chords) {
    if (!Number.isInteger(chord.tick) || chord.tick < 0 || chord.tick >= expectedTicks) {
      errors.push({
        code: 'INVALID_CHORD',
        measureIndex: measure.index,
        message: `${measure.index + 1}마디 코드(${chord.symbol}) 위치(${chord.tick}틱)가 범위를 벗어났습니다.`,
      });
    }
  }

  const sorted = [...measure.events].sort((a, b) => a.startTick - b.startTick);
  let prevEnd = 0;

  for (const ev of sorted) {
    if (!Number.isInteger(ev.startTick) || ev.startTick < 0) {
      errors.push({
        code: 'INVALID_EVENT',
        measureIndex: measure.index,
        eventId: ev.id,
        message: `${measure.index + 1}마디 이벤트 시작 틱이 올바르지 않습니다: ${ev.startTick}`,
      });
      continue;
    }

    if (!isValidDurationSpec(ev.duration, ev.dots)) {
      errors.push({
        code: 'INVALID_EVENT',
        measureIndex: measure.index,
        eventId: ev.id,
        message: `${measure.index + 1}마디에 지원하지 않는 음표 길이가 있습니다: ${ev.duration}(dots=${ev.dots})`,
      });
      continue;
    }

    const expectedEventTicks = durationToTicks(ev.duration, ev.dots);
    if (!Number.isInteger(ev.durationTicks) || ev.durationTicks !== expectedEventTicks) {
      errors.push({
        code: 'INVALID_EVENT',
        measureIndex: measure.index,
        eventId: ev.id,
        message: `${measure.index + 1}마디 이벤트 틱 길이(${ev.durationTicks})가 기호 길이(${expectedEventTicks})와 일치하지 않습니다.`,
      });
      continue;
    }

    if (ev.kind === 'note' && !isValidPitch(ev.pitch)) {
      errors.push({
        code: 'INVALID_EVENT',
        measureIndex: measure.index,
        eventId: ev.id,
        message: `${measure.index + 1}마디 음표의 음높이 정보가 유효하지 않습니다.`,
      });
    }

    if (ev.kind === 'rest' && ev.pitch !== undefined) {
      errors.push({
        code: 'INVALID_EVENT',
        measureIndex: measure.index,
        eventId: ev.id,
        message: `${measure.index + 1}마디 쉼표에는 음높이(pitch)를 지정할 수 없습니다.`,
      });
    }

    if (ev.kind === 'rest' && ev.tieToNext) {
      errors.push({
        code: 'INVALID_TIE',
        measureIndex: measure.index,
        eventId: ev.id,
        message: `${measure.index + 1}마디 쉼표에는 붙임줄을 적용할 수 없습니다.`,
      });
    }

    if (ev.startTick < prevEnd) {
      errors.push({
        code: 'EVENT_OVERLAP',
        measureIndex: measure.index,
        eventId: ev.id,
        message: `${measure.index + 1}마디 ${ev.startTick}틱에서 이벤트가 겹칩니다.`,
      });
    }

    prevEnd = Math.max(prevEnd, ev.startTick + ev.durationTicks);
    totalTicks += ev.durationTicks;
  }

  const remainingTicks = expectedTicks - totalTicks;

  if (totalTicks > expectedTicks) {
    errors.push({
      code: 'MEASURE_OVERFLOW',
      measureIndex: measure.index,
      message: `${measure.index + 1}마디 총 박자(${totalTicks}틱)가 정원(${expectedTicks}틱)을 초과했습니다.`,
    });
  } else if (totalTicks < expectedTicks) {
    warnings.push({
      code: 'MEASURE_UNDERFLOW',
      measureIndex: measure.index,
      message: `${measure.index + 1}마디에 ${remainingTicks}틱이 남아 있습니다 (쉼표 채우기 가능).`,
    });
  }

  return {
    valid: errors.length === 0,
    measureIndex: measure.index,
    expectedTicks,
    totalTicks,
    remainingTicks,
    errors,
    warnings,
  };
}

function coalesceRests(
  events: ScoreEvent[],
  timeSignature: TimeSignature,
  expectedTicks: number,
): ScoreEvent[] {
  const result: ScoreEvent[] = [];
  let restRunStart: number | null = null;
  let restRunLength = 0;

  const flushRestRun = () => {
    if (restRunStart === null || restRunLength <= 0) return;
    const rests = decomposeTicksIntoRests(restRunStart, restRunLength, timeSignature, expectedTicks);
    let cursor = restRunStart;
    for (const r of rests) {
      result.push({
        id: createEventId('rest'),
        kind: 'rest',
        startTick: cursor,
        durationTicks: r.durationTicks,
        duration: r.duration,
        dots: r.dots,
      });
      cursor += r.durationTicks;
    }
    restRunStart = null;
    restRunLength = 0;
  };

  for (const ev of events) {
    if (ev.kind === 'rest') {
      if (restRunStart === null) {
        restRunStart = ev.startTick;
      }
      restRunLength += ev.durationTicks;
    } else {
      flushRestRun();
      result.push(ev);
    }
  }
  flushRestRun();

  return result;
}

export function normalizeMeasure(
  measure: Measure,
  timeSignature: TimeSignature,
  expectedTicksOverride?: number,
): NormalizeMeasureResult {
  const baseValidation = validateMeasure(measure, timeSignature, expectedTicksOverride);
  const fatalErrors = baseValidation.errors.filter((e) => e.code !== 'MEASURE_OVERFLOW');
  const expectedTicks = baseValidation.expectedTicks;

  if (fatalErrors.length > 0 || baseValidation.totalTicks > expectedTicks) {
    return {
      ok: false,
      measure: structuredClone(measure),
      expectedTicks,
      totalTicks: baseValidation.totalTicks,
      autoFilledTicks: 0,
      errors: baseValidation.errors,
      warnings: baseValidation.warnings,
    };
  }

  const sorted = [...measure.events]
    .map((ev) => structuredClone(ev))
    .sort((a, b) => a.startTick - b.startTick);

  const filled: ScoreEvent[] = [];
  let cursor = 0;
  let autoFilledTicks = 0;

  for (const ev of sorted) {
    if (ev.startTick > cursor) {
      const gap = ev.startTick - cursor;
      const gapRests = decomposeTicksIntoRests(cursor, gap, timeSignature, expectedTicks);
      for (const r of gapRests) {
        filled.push({
          id: createEventId('rest'),
          kind: 'rest',
          startTick: cursor,
          durationTicks: r.durationTicks,
          duration: r.duration,
          dots: r.dots,
        });
        cursor += r.durationTicks;
      }
      autoFilledTicks += gap;
    }

    filled.push({ ...ev, startTick: cursor });
    cursor += ev.durationTicks;
  }

  if (cursor < expectedTicks) {
    const tail = expectedTicks - cursor;
    const tailRests = decomposeTicksIntoRests(cursor, tail, timeSignature, expectedTicks);
    for (const r of tailRests) {
      filled.push({
        id: createEventId('rest'),
        kind: 'rest',
        startTick: cursor,
        durationTicks: r.durationTicks,
        duration: r.duration,
        dots: r.dots,
      });
      cursor += r.durationTicks;
    }
    autoFilledTicks += tail;
  }

  const normalizedEvents = coalesceRests(filled, timeSignature, expectedTicks);

  return {
    ok: true,
    measure: {
      ...structuredClone(measure),
      events: normalizedEvents,
    },
    expectedTicks,
    totalTicks: baseValidation.totalTicks,
    autoFilledTicks,
    errors: [],
    warnings: [...baseValidation.warnings],
  };
}

export function validateScore(score: Score): ScoreValidationResult {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const measureResults: MeasureValidationResult[] = [];

  if (score.schemaVersion !== 2) {
    errors.push({
      code: 'INVALID_SCORE_META',
      measureIndex: -1,
      message: `지원하지 않는 스키마 버전입니다: ${String(score.schemaVersion)}`,
    });
  }

  if (typeof score.title !== 'string' || !score.title.trim() || score.title.trim().length > MAX_TITLE_LENGTH) {
    errors.push({
      code: 'INVALID_SCORE_META',
      measureIndex: -1,
      message: `곡제목은 1~${MAX_TITLE_LENGTH}자 사이여야 합니다.`,
    });
  }

  if (!isValidKeySignature(score.keySignature)) {
    errors.push({
      code: 'INVALID_SCORE_META',
      measureIndex: -1,
      message: `지원하지 않는 조표입니다: ${score.keySignature}`,
    });
  }

  if (!isValidTimeSignature(score.timeSignature)) {
    errors.push({
      code: 'INVALID_SCORE_META',
      measureIndex: -1,
      message: `지원하지 않는 박자표입니다: ${formatTimeSignature(score.timeSignature)}`,
    });
  }

  if (!Number.isInteger(score.bpm) || score.bpm < MIN_BPM || score.bpm > MAX_BPM) {
    errors.push({
      code: 'INVALID_SCORE_META',
      measureIndex: -1,
      message: `BPM은 ${MIN_BPM}~${MAX_BPM} 사이의 정수여야 합니다: ${score.bpm}`,
    });
  }

  if (score.pickupTicks !== undefined && score.pickupTicks > 0) {
    const firstFullTicks = getMeasureTicks(getEffectiveTimeSignature(score, 0));
    if (
      !Number.isInteger(score.pickupTicks) ||
      score.pickupTicks >= firstFullTicks ||
      score.pickupTicks % MIN_TICK_STEP !== 0
    ) {
      errors.push({
        code: 'INVALID_SCORE_META',
        measureIndex: 0,
        message: `못갖춘마디 길이(${score.pickupTicks}틱)가 1마디 박자표(${firstFullTicks}틱) 범위를 벗어났습니다.`,
      });
    }
  }

  for (let i = 0; i < score.measures.length; i++) {
    const measure = score.measures[i]!;
    if (measure.keySignature && !isValidKeySignature(measure.keySignature)) {
      errors.push({
        code: 'INVALID_SCORE_META',
        measureIndex: i,
        message: `${i + 1}마디에 지원하지 않는 조표 변경이 있습니다: ${measure.keySignature}`,
      });
    }
    if (measure.timeSignature && !isValidTimeSignature(measure.timeSignature)) {
      errors.push({
        code: 'INVALID_SCORE_META',
        measureIndex: i,
        message: `${i + 1}마디에 지원하지 않는 박자표 변경이 있습니다: ${formatTimeSignature(measure.timeSignature)}`,
      });
    }
    const effectiveTs = getEffectiveTimeSignature(score, i);
    const expectedTicks = getMeasureExpectedTicks(score, i);
    const res = validateMeasure(measure, effectiveTs, expectedTicks);
    measureResults.push(res);
    errors.push(...res.errors);
    warnings.push(...res.warnings);
  }

  // 붙임줄 검증 (각 마디의 유효 조표 반영)
  for (let m = 0; m < score.measures.length; m++) {
    const measure = score.measures[m]!;
    const effKey = getEffectiveKeySignature(score, m);
    for (let i = 0; i < measure.events.length; i++) {
      const ev = measure.events[i]!;
      if (!ev.tieToNext) continue;
      if (ev.kind !== 'note' || !ev.pitch) continue;
      const next = findNextEvent(score.measures, m, i);
      if (!next || next.event.kind !== 'note' || !next.event.pitch) {
        warnings.push({
          code: 'INVALID_TIE',
          measureIndex: m,
          eventId: ev.id,
          message: `${m + 1}마디 붙임줄 뒤에 연결할 음표가 없습니다.`,
        });
      } else {
        const nextEffKey = getEffectiveKeySignature(score, next.measureIndex);
        const sameSounding =
          ev.pitch.step === next.event.pitch.step &&
          ev.pitch.octave === next.event.pitch.octave &&
          effectiveAccidental(ev.pitch, effKey) === effectiveAccidental(next.event.pitch, nextEffKey);
        if (!sameSounding) {
          warnings.push({
            code: 'INVALID_TIE',
            measureIndex: m,
            eventId: ev.id,
            message: `${m + 1}마디 붙임줄 대상 음높이가 일치하지 않습니다.`,
          });
        }
      }
    }
  }

  // 이음줄 검증
  const seenSlurs = new Set<string>();
  for (const slur of score.slurs) {
    const start = locateEventById(score.measures, slur.startEventId);
    const end = locateEventById(score.measures, slur.endEventId);
    if (!start || !end || start.event.kind !== 'note' || end.event.kind !== 'note') {
      warnings.push({
        code: 'INVALID_SLUR',
        measureIndex: start?.measureIndex ?? -1,
        eventId: slur.startEventId,
        message: '이음줄의 시작 또는 끝 음표가 유효하지 않습니다.',
      });
      continue;
    }
    if (compareLocatedOrder(start, end) >= 0) {
      warnings.push({
        code: 'INVALID_SLUR',
        measureIndex: start.measureIndex,
        eventId: slur.startEventId,
        message: '이음줄의 시작 음표는 끝 음표보다 앞에 있어야 합니다.',
      });
      continue;
    }
    const key = `${slur.startEventId}->${slur.endEventId}`;
    if (seenSlurs.has(key)) {
      warnings.push({
        code: 'INVALID_SLUR',
        measureIndex: start.measureIndex,
        eventId: slur.startEventId,
        message: '중복된 이음줄이 존재합니다.',
      });
    }
    seenSlurs.add(key);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    measures: measureResults,
  };
}

export function findNextEvent(
  measures: Measure[],
  measureIndex: number,
  eventIndex: number,
): LocatedEvent | null {
  const currentMeasure = measures[measureIndex];
  if (!currentMeasure) return null;
  if (eventIndex + 1 < currentMeasure.events.length) {
    return {
      measureIndex,
      eventIndex: eventIndex + 1,
      event: currentMeasure.events[eventIndex + 1]!,
    };
  }
  const nextMeasure = measures[measureIndex + 1];
  if (nextMeasure && nextMeasure.events.length > 0) {
    return {
      measureIndex: measureIndex + 1,
      eventIndex: 0,
      event: nextMeasure.events[0]!,
    };
  }
  return null;
}

function cleanupInvalidConnections(score: Score): void {
  const { measures } = score;

  for (let m = 0; m < measures.length; m++) {
    const measure = measures[m]!;
    const effKey = getEffectiveKeySignature(score, m);
    for (let i = 0; i < measure.events.length; i++) {
      const ev = measure.events[i]!;
      if (!ev.tieToNext) continue;
      if (ev.kind !== 'note' || !ev.pitch) {
        delete ev.tieToNext;
        continue;
      }
      const next = findNextEvent(measures, m, i);
      if (!next || next.event.kind !== 'note' || !next.event.pitch) {
        delete ev.tieToNext;
        continue;
      }
      const nextEffKey = getEffectiveKeySignature(score, next.measureIndex);
      const samePitch =
        ev.pitch.step === next.event.pitch.step &&
        ev.pitch.octave === next.event.pitch.octave &&
        effectiveAccidental(ev.pitch, effKey) === effectiveAccidental(next.event.pitch, nextEffKey);
      if (!samePitch) {
        delete ev.tieToNext;
      }
    }
  }

  const seen = new Set<string>();
  score.slurs = score.slurs.filter((slur) => {
    const start = locateEventById(measures, slur.startEventId);
    const end = locateEventById(measures, slur.endEventId);
    if (!start || !end || start.event.kind !== 'note' || end.event.kind !== 'note') {
      return false;
    }
    if (compareLocatedOrder(start, end) >= 0) return false;
    const key = `${slur.startEventId}->${slur.endEventId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function changeTitle(score: Score, rawTitle: string): EditResult {
  const trimmed = rawTitle.trim();
  if (!trimmed) {
    return { ok: false, score, message: '곡제목은 비워둘 수 없습니다.' };
  }
  if (trimmed.length > MAX_TITLE_LENGTH) {
    return { ok: false, score, message: `곡제목은 최대 ${MAX_TITLE_LENGTH}자까지 입력할 수 있습니다.` };
  }
  if (trimmed === score.title) {
    return { ok: true, score, message: `곡제목: ${trimmed}` };
  }
  const nextScore = cloneScore(score);
  nextScore.title = trimmed;
  return { ok: true, score: nextScore, message: `곡제목을 "${trimmed}"(으)로 변경했습니다.` };
}

export function placeEventAtTick(
  score: Score,
  measureIndex: number,
  targetTick: number,
  draft: EventDraft,
): EditResult {
  const measure = score.measures[measureIndex];
  if (!measure) {
    return { ok: false, score, message: `존재하지 않는 마디입니다: ${measureIndex + 1}` };
  }

  let durationTicks: number;
  try {
    durationTicks = durationToTicks(draft.duration, draft.dots);
  } catch (err) {
    const message = err instanceof Error ? err.message : '유효하지 않은 음표 길이입니다.';
    return { ok: false, score, message };
  }

  if (!Number.isInteger(targetTick) || targetTick < 0 || targetTick % MIN_TICK_STEP !== 0) {
    return { ok: false, score, message: `유효하지 않은 입력 위치(${targetTick}틱)입니다.` };
  }

  if (draft.kind === 'note' && !isValidPitch(draft.pitch)) {
    return { ok: false, score, message: '음표 입력에 필요한 음높이가 올바르지 않습니다.' };
  }

  const effectiveTs = getEffectiveTimeSignature(score, measureIndex);
  const measureTicks = getMeasureExpectedTicks(score, measureIndex);
  const label = formatDurationLabel(draft.duration, draft.dots, draft.kind);

  if (targetTick + durationTicks > measureTicks) {
    const remaining = measureTicks - targetTick;
    return {
      ok: false,
      score,
      message: `${measure.index + 1}마디 정원(${measureTicks}틱)을 초과합니다. 남은 공간 ${remaining}틱에 ${label}(${durationTicks}틱)를 넣을 수 없습니다.`,
      error: {
        code: 'MEASURE_OVERFLOW',
        measureIndex,
        message: `${measure.index + 1}마디 박자 초과 (${targetTick + durationTicks} > ${measureTicks})`,
      },
    };
  }

  const insertEnd = targetTick + durationTicks;
  const overlappingNotes = measure.events.filter((ev) => {
    if (ev.kind !== 'note') return false;
    const evEnd = ev.startTick + ev.durationTicks;
    return ev.startTick < insertEnd && evEnd > targetTick;
  });

  if (overlappingNotes.length > 0) {
    return {
      ok: false,
      score,
      message: '해당 박자에 이미 음표가 있어 겹쳐 입력할 수 없습니다. 기존 음표를 드래그하거나 삭제 후 입력하세요.',
      error: {
        code: 'EVENT_OVERLAP',
        measureIndex,
        eventId: overlappingNotes[0]?.id,
        message: '기존 음표와 겹칩니다.',
      },
    };
  }

  const nextScore = cloneScore(score);
  const nextMeasure = nextScore.measures[measureIndex]!;

  const preservedNotes = nextMeasure.events.filter((ev) => ev.kind === 'note');
  const newEventId = createEventId(draft.kind === 'note' ? 'note' : 'rest');
  const newEvent: ScoreEvent =
    draft.kind === 'note'
      ? {
          id: newEventId,
          kind: 'note',
          startTick: targetTick,
          durationTicks,
          duration: draft.duration,
          dots: draft.dots,
          pitch: { ...draft.pitch! },
        }
      : {
          id: newEventId,
          kind: 'rest',
          startTick: targetTick,
          durationTicks,
          duration: draft.duration,
          dots: draft.dots,
        };

  nextMeasure.events = [...preservedNotes, newEvent];
  const normalized = normalizeMeasure(nextMeasure, effectiveTs, measureTicks);
  if (!normalized.ok) {
    return {
      ok: false,
      score,
      message: normalized.errors[0]?.message ?? '박자 검증에 실패했습니다.',
      error: normalized.errors[0],
    };
  }

  nextScore.measures[measureIndex] = normalized.measure;
  cleanupInvalidConnections(nextScore);

  const pitchText = draft.kind === 'note' && draft.pitch ? `${formatPitchLabel(draft.pitch)} ` : '';
  return {
    ok: true,
    score: nextScore,
    selectedEventId: draft.kind === 'note' ? newEventId : null,
    message: `${measureIndex + 1}마디 ${targetTick}틱에 ${pitchText}${label}(${durationTicks}틱)을 입력했습니다.`,
  };
}

export function deleteEventById(
  score: Score,
  measureIndex: number,
  eventId: string,
): EditResult {
  const measure = score.measures[measureIndex];
  if (!measure) {
    return { ok: false, score, message: `존재하지 않는 마디입니다: ${measureIndex + 1}` };
  }

  const target = measure.events.find((ev) => ev.id === eventId);
  if (!target) {
    return { ok: false, score, message: '삭제할 음표를 찾을 수 없습니다.' };
  }
  if (target.kind === 'rest') {
    return { ok: false, score, message: '쉼표는 이미 비어 있는 구간입니다.' };
  }

  const effectiveTs = getEffectiveTimeSignature(score, measureIndex);
  const expectedTicks = getMeasureExpectedTicks(score, measureIndex);
  const nextScore = cloneScore(score);
  const nextMeasure = nextScore.measures[measureIndex]!;
  nextMeasure.events = nextMeasure.events.filter((ev) => ev.id !== eventId);

  const normalized = normalizeMeasure(nextMeasure, effectiveTs, expectedTicks);
  if (!normalized.ok) {
    return {
      ok: false,
      score,
      message: normalized.errors[0]?.message ?? '삭제 후 박자 검증에 실패했습니다.',
      error: normalized.errors[0],
    };
  }

  nextScore.measures[measureIndex] = normalized.measure;
  cleanupInvalidConnections(nextScore);

  const label = target.pitch ? `${formatPitchLabel(target.pitch)} ` : '';
  return {
    ok: true,
    score: nextScore,
    selectedEventId: null,
    message: `${measureIndex + 1}마디 ${label}음표를 삭제하고 쉼표로 채웠습니다.`,
  };
}

export function moveNotePitch(
  score: Score,
  measureIndex: number,
  eventId: string,
  newPitch: Pick<Pitch, 'step' | 'octave'> & { accidental?: AccidentalType | null },
): EditResult {
  const measure = score.measures[measureIndex];
  if (!measure) {
    return { ok: false, score, message: `존재하지 않는 마디입니다: ${measureIndex + 1}` };
  }

  const nextScore = cloneScore(score);
  const nextMeasure = nextScore.measures[measureIndex]!;
  const ev = nextMeasure.events.find((item) => item.id === eventId);
  if (!ev || ev.kind !== 'note' || !ev.pitch) {
    return { ok: false, score, message: '음높이를 이동할 음표를 찾을 수 없습니다.' };
  }

  const nextAcc =
    newPitch.accidental === null
      ? undefined
      : newPitch.accidental !== undefined
        ? newPitch.accidental
        : ev.pitch.accidental;

  const updatedPitch: Pitch = {
    step: newPitch.step,
    octave: newPitch.octave,
    ...(nextAcc ? { accidental: nextAcc } : {}),
  };

  if (!isValidPitch(updatedPitch)) {
    return { ok: false, score, message: '유효하지 않은 음높이입니다.' };
  }

  ev.pitch = updatedPitch;
  const normalized = normalizeMeasure(
    nextMeasure,
    getEffectiveTimeSignature(nextScore, measureIndex),
    getMeasureExpectedTicks(nextScore, measureIndex),
  );
  if (!normalized.ok) {
    return {
      ok: false,
      score,
      message: normalized.errors[0]?.message ?? '음높이 이동 검증에 실패했습니다.',
      error: normalized.errors[0],
    };
  }

  nextScore.measures[measureIndex] = normalized.measure;
  cleanupInvalidConnections(nextScore);

  return {
    ok: true,
    score: nextScore,
    selectedEventId: eventId,
    message: `${measureIndex + 1}마디 음표를 ${formatPitchLabel(updatedPitch)}(으)로 이동했습니다.`,
  };
}

export function setNoteAccidental(
  score: Score,
  measureIndex: number,
  eventId: string,
  accidental: AccidentalType | undefined,
): EditResult {
  const nextScore = cloneScore(score);
  const nextMeasure = nextScore.measures[measureIndex];
  if (!nextMeasure) {
    return { ok: false, score, message: `존재하지 않는 마디입니다: ${measureIndex + 1}` };
  }

  const ev = nextMeasure.events.find((item) => item.id === eventId);
  if (!ev || ev.kind !== 'note' || !ev.pitch) {
    return { ok: false, score, message: '임시표를 적용할 음표를 선택하세요.' };
  }

  if (accidental) {
    ev.pitch.accidental = accidental;
  } else {
    delete ev.pitch.accidental;
  }

  cleanupInvalidConnections(nextScore);
  const label = accidental ? (accidental === 'n' ? '제자리표' : accidental) : '임시표 해제';
  return {
    ok: true,
    score: nextScore,
    selectedEventId: eventId,
    message: `${measureIndex + 1}마디 ${formatPitchLabel(ev.pitch)} (${label})`,
  };
}

export function toggleNoteTie(
  score: Score,
  measureIndex: number,
  eventId: string,
): EditResult {
  const nextScore = cloneScore(score);
  const nextMeasure = nextScore.measures[measureIndex];
  if (!nextMeasure) {
    return { ok: false, score, message: `존재하지 않는 마디입니다: ${measureIndex + 1}` };
  }

  const eventIndex = nextMeasure.events.findIndex((item) => item.id === eventId);
  if (eventIndex === -1) {
    return { ok: false, score, message: '붙임줄을 설정할 음표를 선택하세요.' };
  }

  const ev = nextMeasure.events[eventIndex]!;
  if (ev.kind !== 'note' || !ev.pitch) {
    return { ok: false, score, message: '쉼표에는 붙임줄을 연결할 수 없습니다.' };
  }

  if (ev.tieToNext) {
    delete ev.tieToNext;
    return {
      ok: true,
      score: nextScore,
      selectedEventId: eventId,
      message: `${measureIndex + 1}마디 ${formatPitchLabel(ev.pitch)} 붙임줄을 해제했습니다.`,
    };
  }

  const next = findNextEvent(nextScore.measures, measureIndex, eventIndex);
  const effKey = getEffectiveKeySignature(nextScore, measureIndex);
  const nextEffKey = next ? getEffectiveKeySignature(nextScore, next.measureIndex) : effKey;
  if (
    !next ||
    next.event.kind !== 'note' ||
    !next.event.pitch ||
    ev.pitch.step !== next.event.pitch.step ||
    ev.pitch.octave !== next.event.pitch.octave ||
    effectiveAccidental(ev.pitch, effKey) !== effectiveAccidental(next.event.pitch, nextEffKey)
  ) {
    return {
      ok: false,
      score,
      message: '뒤에 같은 음높이의 음표가 있어야 붙임줄을 연결할 수 있습니다.',
      error: {
        code: 'INVALID_TIE',
        measureIndex,
        eventId,
        message: '인접한 동일 음높이 음표가 없습니다.',
      },
    };
  }

  ev.tieToNext = true;
  return {
    ok: true,
    score: nextScore,
    selectedEventId: eventId,
    message: `${measureIndex + 1}마디 ${formatPitchLabel(ev.pitch)} 붙임줄을 연결했습니다.`,
  };
}

export function toggleSlurSpan(
  score: Score,
  eventIdA: string,
  eventIdB: string,
): EditResult {
  if (eventIdA === eventIdB) {
    return {
      ok: false,
      score,
      message: '서로 다른 두 음표를 선택해야 이음줄을 연결할 수 있습니다.',
      error: {
        code: 'INVALID_SLUR',
        measureIndex: -1,
        eventId: eventIdA,
        message: '시작과 끝 음표가 같습니다.',
      },
    };
  }

  const locA = locateEventById(score.measures, eventIdA);
  const locB = locateEventById(score.measures, eventIdB);
  if (!locA || !locB || locA.event.kind !== 'note' || locB.event.kind !== 'note') {
    return {
      ok: false,
      score,
      message: '이음줄은 존재하는 두 음표 사이에만 연결할 수 있습니다.',
      error: {
        code: 'INVALID_SLUR',
        measureIndex: locA?.measureIndex ?? -1,
        message: '유효한 음표를 찾지 못했습니다.',
      },
    };
  }

  const [first, last] = compareLocatedOrder(locA, locB) < 0 ? [locA, locB] : [locB, locA];
  const nextScore = cloneScore(score);
  const existingIdx = nextScore.slurs.findIndex(
    (s) => s.startEventId === first.event.id && s.endEventId === last.event.id,
  );

  const firstLabel = first.event.pitch ? formatPitchLabel(first.event.pitch) : '';
  const lastLabel = last.event.pitch ? formatPitchLabel(last.event.pitch) : '';

  if (existingIdx !== -1) {
    nextScore.slurs.splice(existingIdx, 1);
    return {
      ok: true,
      score: nextScore,
      selectedEventId: last.event.id,
      message: `${first.measureIndex + 1}마디 ${firstLabel} ~ ${last.measureIndex + 1}마디 ${lastLabel} 이음줄을 해제했습니다.`,
    };
  }

  const slur: SlurSpan = {
    id: createEventId('slur'),
    startEventId: first.event.id,
    endEventId: last.event.id,
  };
  nextScore.slurs.push(slur);

  return {
    ok: true,
    score: nextScore,
    selectedEventId: last.event.id,
    message: `${first.measureIndex + 1}마디 ${firstLabel} ~ ${last.measureIndex + 1}마디 ${lastLabel} 이음줄을 연결했습니다.`,
  };
}

function renormalizeMeasuresForTimeSignature(nextScore: Score): EditResult | null {
  for (let i = 0; i < nextScore.measures.length; i++) {
    const measure = nextScore.measures[i]!;
    const effectiveTs = getEffectiveTimeSignature(nextScore, i);
    const expectedTicks = getMeasureExpectedTicks(nextScore, i);
    const notes = measure.events.filter((ev) => ev.kind === 'note');

    if (notes.length === 0) {
      nextScore.measures[i] = {
        ...measure,
        chords: measure.chords.filter((c) => c.tick < expectedTicks),
        events: createEmptyMeasure(i, effectiveTs, expectedTicks).events,
      };
      continue;
    }

    const lastNoteEnd = notes.reduce((max, n) => Math.max(max, n.startTick + n.durationTicks), 0);
    if (lastNoteEnd > expectedTicks) {
      return {
        ok: false,
        score: nextScore,
        message: `${i + 1}마디의 음표 끝 위치(${lastNoteEnd}틱)가 새 정원(${expectedTicks}틱)을 초과해 변경할 수 없습니다.`,
        error: {
          code: 'MEASURE_OVERFLOW',
          measureIndex: i,
          message: `${i + 1}마디 박자 초과`,
        },
      };
    }

    measure.events = notes;
    const normalized = normalizeMeasure(measure, effectiveTs, expectedTicks);
    if (!normalized.ok) {
      return {
        ok: false,
        score: nextScore,
        message: normalized.errors[0]?.message ?? '박자표 변경 검증 실패',
        error: normalized.errors[0],
      };
    }
    nextScore.measures[i] = normalized.measure;
  }
  return null;
}

export function changeKeySignature(score: Score, keySignature: KeySignature): EditResult {
  if (!isValidKeySignature(keySignature)) {
    return { ok: false, score, message: `지원하지 않는 조표입니다: ${keySignature}` };
  }
  const nextScore = cloneScore(score);
  nextScore.keySignature = keySignature;
  if (nextScore.measures[0]) {
    delete nextScore.measures[0].keySignature;
  }
  cleanupInvalidConnections(nextScore);
  return { ok: true, score: nextScore, message: `기본 조표를 ${keySignature}(으)로 변경했습니다.` };
}

/**
 * 악보 중간(measureIndex)부터 다음 명시 변경 지점까지 적용되는 조표 변경을 설정/해제한다.
 */
export function setMeasureKeySignature(
  score: Score,
  measureIndex: number,
  keySignature: KeySignature | undefined,
): EditResult {
  const measure = score.measures[measureIndex];
  if (!measure) {
    return { ok: false, score, message: `존재하지 않는 마디입니다: ${measureIndex + 1}` };
  }
  if (keySignature && !isValidKeySignature(keySignature)) {
    return { ok: false, score, message: `지원하지 않는 조표입니다: ${keySignature}` };
  }
  if (measureIndex === 0 && keySignature) {
    return changeKeySignature(score, keySignature);
  }

  const nextScore = cloneScore(score);
  const target = nextScore.measures[measureIndex]!;
  if (keySignature) {
    const prevEffective = getEffectiveKeySignature(score, measureIndex - 1);
    if (keySignature === prevEffective) {
      delete target.keySignature;
    } else {
      target.keySignature = keySignature;
    }
  } else {
    delete target.keySignature;
  }

  cleanupInvalidConnections(nextScore);
  return {
    ok: true,
    score: nextScore,
    message: keySignature
      ? `${measureIndex + 1}마디부터 조표를 ${keySignature}(으)로 변경했습니다.`
      : `${measureIndex + 1}마디의 중간 조표 변경을 해제했습니다.`,
  };
}

export function changeTimeSignature(score: Score, timeSignature: TimeSignature): EditResult {
  if (!isValidTimeSignature(timeSignature)) {
    return {
      ok: false,
      score,
      message: `지원하지 않는 박자표입니다: ${formatTimeSignature(timeSignature)}`,
    };
  }

  const nextFull = getMeasureTicks(timeSignature);
  if (score.pickupTicks && score.pickupTicks >= nextFull) {
    return {
      ok: false,
      score,
      message: `현재 못갖춘마디(${score.pickupTicks}틱)가 새 박자표 정원(${nextFull}틱) 이상입니다. 못갖춘마디를 먼저 조정하세요.`,
    };
  }

  const nextScore = cloneScore(score);
  nextScore.timeSignature = { ...timeSignature };
  if (nextScore.measures[0]) {
    delete nextScore.measures[0].timeSignature;
  }

  const fail = renormalizeMeasuresForTimeSignature(nextScore);
  if (fail) {
    return { ...fail, score };
  }

  cleanupInvalidConnections(nextScore);
  return {
    ok: true,
    score: nextScore,
    message: `기본 박자표를 ${formatTimeSignature(timeSignature)}(1마디 ${nextFull}틱)로 변경했습니다.`,
  };
}

/**
 * 악보 중간(measureIndex)부터 다음 명시 변경 지점까지 적용되는 박자표 변경을 설정/해제한다.
 */
export function setMeasureTimeSignature(
  score: Score,
  measureIndex: number,
  timeSignature: TimeSignature | undefined,
): EditResult {
  const measure = score.measures[measureIndex];
  if (!measure) {
    return { ok: false, score, message: `존재하지 않는 마디입니다: ${measureIndex + 1}` };
  }
  if (timeSignature && !isValidTimeSignature(timeSignature)) {
    return {
      ok: false,
      score,
      message: `지원하지 않는 박자표입니다: ${formatTimeSignature(timeSignature)}`,
    };
  }
  if (measureIndex === 0 && timeSignature) {
    return changeTimeSignature(score, timeSignature);
  }

  const nextScore = cloneScore(score);
  const target = nextScore.measures[measureIndex]!;
  if (timeSignature) {
    const prevEffective = getEffectiveTimeSignature(score, measureIndex - 1);
    if (isSameTimeSignature(timeSignature, prevEffective)) {
      delete target.timeSignature;
    } else {
      target.timeSignature = { ...timeSignature };
    }
  } else {
    delete target.timeSignature;
  }

  const fail = renormalizeMeasuresForTimeSignature(nextScore);
  if (fail) {
    return { ...fail, score };
  }

  cleanupInvalidConnections(nextScore);
  return {
    ok: true,
    score: nextScore,
    message: timeSignature
      ? `${measureIndex + 1}마디부터 박자표를 ${formatTimeSignature(timeSignature)}(으)로 변경했습니다.`
      : `${measureIndex + 1}마디의 중간 박자표 변경을 해제했습니다.`,
  };
}

/**
 * 1마디 못갖춘마디(pickupTicks) 설정/해제.
 */
export function setPickupTicks(score: Score, pickupTicks: number | undefined): EditResult {
  const firstTs = getEffectiveTimeSignature(score, 0);
  const fullTicks = getMeasureTicks(firstTs);

  if (pickupTicks !== undefined && pickupTicks > 0) {
    if (
      !Number.isInteger(pickupTicks) ||
      pickupTicks >= fullTicks ||
      pickupTicks % MIN_TICK_STEP !== 0
    ) {
      return {
        ok: false,
        score,
        message: `못갖춘마디는 1~${fullTicks - MIN_TICK_STEP}틱 범위의 3의 배수여야 합니다.`,
      };
    }
  }

  const nextScore = cloneScore(score);
  if (!pickupTicks || pickupTicks <= 0) {
    delete nextScore.pickupTicks;
  } else {
    nextScore.pickupTicks = pickupTicks;
  }

  const fail = renormalizeMeasuresForTimeSignature(nextScore);
  if (fail) {
    return { ...fail, score };
  }

  cleanupInvalidConnections(nextScore);
  return {
    ok: true,
    score: nextScore,
    message:
      pickupTicks && pickupTicks > 0
        ? `1마디를 못갖춘마디(${pickupTicks}틱)로 설정했습니다. (마디 번호는 2번째 마디부터 1로 시작)`
        : '못갖춘마디를 해제하고 일반 마디로 복원했습니다.',
  };
}

export function setMeasureBarline(
  score: Score,
  measureIndex: number,
  side: 'start' | 'end',
  value: MeasureBarlineStart | MeasureBarlineEnd,
): EditResult {
  const measure = score.measures[measureIndex];
  if (!measure) {
    return { ok: false, score, message: `존재하지 않는 마디입니다: ${measureIndex + 1}` };
  }
  const nextScore = cloneScore(score);
  const target = nextScore.measures[measureIndex]!;
  if (side === 'start') {
    const val = value as MeasureBarlineStart;
    if (val === 'single') delete target.barlineStart;
    else target.barlineStart = val;
  } else {
    const val = value as MeasureBarlineEnd;
    if (val === 'single') delete target.barlineEnd;
    else target.barlineEnd = val;
  }
  return {
    ok: true,
    score: nextScore,
    message: `${measureIndex + 1}마디 ${side === 'start' ? '시작' : '끝'} 세로줄을 변경했습니다.`,
  };
}

export function setMeasureRepetition(
  score: Score,
  measureIndex: number,
  mark: RepetitionMark,
): EditResult {
  const measure = score.measures[measureIndex];
  if (!measure) {
    return { ok: false, score, message: `존재하지 않는 마디입니다: ${measureIndex + 1}` };
  }
  const nextScore = cloneScore(score);
  const target = nextScore.measures[measureIndex]!;
  if (mark === 'none') delete target.repetition;
  else target.repetition = mark;
  return {
    ok: true,
    score: nextScore,
    message:
      mark === 'none'
        ? `${measureIndex + 1}마디 반복/코다 기호를 해제했습니다.`
        : `${measureIndex + 1}마디에 반복/코다 기호(${mark})를 표시했습니다.`,
  };
}

export function setMeasureVolta(
  score: Score,
  measureIndex: number,
  volta: VoltaSpec | undefined,
): EditResult {
  const measure = score.measures[measureIndex];
  if (!measure) {
    return { ok: false, score, message: `존재하지 않는 마디입니다: ${measureIndex + 1}` };
  }
  const nextScore = cloneScore(score);
  const target = nextScore.measures[measureIndex]!;
  if (!volta) {
    delete target.volta;
    return {
      ok: true,
      score: nextScore,
      message: `${measureIndex + 1}마디 볼타 괄호를 해제했습니다.`,
    };
  }
  const label = volta.label.trim().slice(0, 12) || '1.';
  target.volta = { type: volta.type, label };
  return {
    ok: true,
    score: nextScore,
    message: `${measureIndex + 1}마디에 볼타(${label})를 표시했습니다.`,
  };
}

export function copyMeasureEvents(score: Score, measureIndex: number): MeasureClipboard | null {
  const measure = score.measures[measureIndex];
  if (!measure) return null;
  return {
    events: structuredClone(measure.events),
    sourceMeasureIndex: measureIndex,
    sourceTicks: getMeasureExpectedTicks(score, measureIndex),
  };
}

export function pasteMeasureEvents(
  score: Score,
  targetMeasureIndex: number,
  clipboard: MeasureClipboard,
): EditResult {
  const measure = score.measures[targetMeasureIndex];
  if (!measure) {
    return { ok: false, score, message: `존재하지 않는 마디입니다: ${targetMeasureIndex + 1}` };
  }

  const effectiveTs = getEffectiveTimeSignature(score, targetMeasureIndex);
  const targetTicks = getMeasureExpectedTicks(score, targetMeasureIndex);

  const notes = clipboard.events.filter((ev) => ev.kind === 'note');
  const lastNoteEnd = notes.reduce((max, n) => Math.max(max, n.startTick + n.durationTicks), 0);
  if (lastNoteEnd > targetTicks) {
    return {
      ok: false,
      score,
      message: `복사한 내용(${lastNoteEnd}틱)이 ${targetMeasureIndex + 1}마디 정원(${targetTicks}틱)을 초과하여 붙여넣을 수 없습니다.`,
      error: {
        code: 'MEASURE_OVERFLOW',
        measureIndex: targetMeasureIndex,
        message: '붙여넣기 박자 초과',
      },
    };
  }

  const nextScore = cloneScore(score);
  const target = nextScore.measures[targetMeasureIndex]!;
  target.events = notes.map((ev) => ({
    ...structuredClone(ev),
    id: createEventId('note'),
  }));

  const normalized = normalizeMeasure(target, effectiveTs, targetTicks);
  if (!normalized.ok) {
    return {
      ok: false,
      score,
      message: normalized.errors[0]?.message ?? '붙여넣기 검증 실패',
      error: normalized.errors[0],
    };
  }

  nextScore.measures[targetMeasureIndex] = normalized.measure;
  cleanupInvalidConnections(nextScore);

  return {
    ok: true,
    score: nextScore,
    selectedEventId: null,
    message: `${clipboard.sourceMeasureIndex + 1}마디 내용을 ${targetMeasureIndex + 1}마디에 붙여넣었습니다.`,
  };
}

export function clearMeasureEvents(score: Score, measureIndex: number): EditResult {
  const measure = score.measures[measureIndex];
  if (!measure) {
    return { ok: false, score, message: `존재하지 않는 마디입니다: ${measureIndex + 1}` };
  }
  const effectiveTs = getEffectiveTimeSignature(score, measureIndex);
  const expectedTicks = getMeasureExpectedTicks(score, measureIndex);
  const nextScore = cloneScore(score);
  nextScore.measures[measureIndex] = {
    ...nextScore.measures[measureIndex]!,
    events: createEmptyMeasure(measureIndex, effectiveTs, expectedTicks).events,
  };
  cleanupInvalidConnections(nextScore);
  return {
    ok: true,
    score: nextScore,
    selectedEventId: null,
    message: `${measureIndex + 1}마디 음표를 모두 비우고 쉼표로 채웠습니다.`,
  };
}

export function changeBpm(score: Score, bpm: number): EditResult {
  if (!Number.isInteger(bpm) || bpm < MIN_BPM || bpm > MAX_BPM) {
    return { ok: false, score, message: `BPM은 ${MIN_BPM}~${MAX_BPM} 사이의 정수여야 합니다.` };
  }
  const nextScore = cloneScore(score);
  nextScore.bpm = bpm;
  return { ok: true, score: nextScore, message: `BPM을 ${bpm}(으)로 변경했습니다.` };
}

export function addSystemRow(score: Score): EditResult {
  const nextScore = cloneScore(score);
  const startIndex = nextScore.measures.length;
  const trailingTs = getEffectiveTimeSignature(nextScore, startIndex - 1);
  for (let i = 0; i < MEASURES_PER_LINE; i++) {
    nextScore.measures.push(createEmptyMeasure(startIndex + i, trailingTs));
  }
  return {
    ok: true,
    score: nextScore,
    message: `${MEASURES_PER_LINE}마디를 추가했습니다 (총 ${nextScore.measures.length}마디).`,
  };
}

export function removeLastSystemRow(score: Score): EditResult {
  if (score.measures.length <= MEASURES_PER_LINE) {
    return { ok: false, score, message: `최소 1줄(${MEASURES_PER_LINE}마디)은 유지해야 합니다.` };
  }
  const nextScore = cloneScore(score);
  nextScore.measures = nextScore.measures.slice(0, nextScore.measures.length - MEASURES_PER_LINE);
  cleanupInvalidConnections(nextScore);
  return {
    ok: true,
    score: nextScore,
    message: `마지막 ${MEASURES_PER_LINE}마디를 제거했습니다 (총 ${nextScore.measures.length}마디).`,
  };
}

/**
 * 지정 개수만큼 빈 마디를 끝에 추가한다 (1..32개, 총합 최대 64마디).
 */
export function addMeasures(score: Score, count: number): EditResult {
  if (!Number.isInteger(count) || count < 1 || count > 32) {
    return { ok: false, score, message: '한 번에 추가할 마디 수는 1~32 사이의 정수여야 합니다.' };
  }
  if (score.measures.length + count > MAX_MEASURES) {
    return {
      ok: false,
      score,
      message: `최대 ${MAX_MEASURES}마디까지만 생성할 수 있습니다 (현재 ${score.measures.length}마디).`,
    };
  }
  const nextScore = cloneScore(score);
  const startIndex = nextScore.measures.length;
  const trailingTs = getEffectiveTimeSignature(nextScore, startIndex - 1);
  for (let i = 0; i < count; i++) {
    nextScore.measures.push(createEmptyMeasure(startIndex + i, trailingTs));
  }
  return {
    ok: true,
    score: nextScore,
    message: `${count}마디를 추가했습니다 (총 ${nextScore.measures.length}마디).`,
  };
}

/**
 * 끝에서부터 지정 개수만큼 마디를 삭제한다 (최소 1마디 유지).
 */
export function removeMeasures(score: Score, count: number): EditResult {
  if (!Number.isInteger(count) || count < 1) {
    return { ok: false, score, message: '삭제할 마디 수는 1 이상의 정수여야 합니다.' };
  }
  if (score.measures.length - count < 1) {
    return {
      ok: false,
      score,
      message: `최소 1마디는 유지해야 합니다 (현재 ${score.measures.length}마디, 요청 ${count}마디 삭제 불가).`,
    };
  }
  const nextScore = cloneScore(score);
  nextScore.measures = nextScore.measures.slice(0, nextScore.measures.length - count);
  cleanupInvalidConnections(nextScore);
  return {
    ok: true,
    score: nextScore,
    message: `마지막 ${count}마디를 삭제했습니다 (총 ${nextScore.measures.length}마디).`,
  };
}

/**
 * 해당 이벤트가 앞 음표의 붙임줄(tieToNext)로 이어지는 뒷음인지 판별한다.
 * 가사 입력 제외 및 재생 시 중복 어택 방지에 공통 사용한다.
 */
export function isTieContinuation(
  score: Score,
  measureIndex: number,
  eventIndex: number,
): boolean {
  const measure = score.measures[measureIndex];
  const ev = measure?.events[eventIndex];
  if (!ev || ev.kind !== 'note' || !ev.pitch) return false;

  let prevMeasureIndex = measureIndex;
  let prevEvent: ScoreEvent | undefined;
  if (eventIndex > 0) {
    prevEvent = measure?.events[eventIndex - 1];
  } else if (measureIndex > 0) {
    prevMeasureIndex = measureIndex - 1;
    const prevMeasure = score.measures[prevMeasureIndex];
    prevEvent = prevMeasure?.events[prevMeasure.events.length - 1];
  }

  if (!prevEvent || prevEvent.kind !== 'note' || !prevEvent.pitch || !prevEvent.tieToNext) {
    return false;
  }

  const prevKey = getEffectiveKeySignature(score, prevMeasureIndex);
  const curKey = getEffectiveKeySignature(score, measureIndex);
  return (
    prevEvent.pitch.step === ev.pitch.step &&
    prevEvent.pitch.octave === ev.pitch.octave &&
    effectiveAccidental(prevEvent.pitch, prevKey) === effectiveAccidental(ev.pitch, curKey)
  );
}

/**
 * 마디 섹션 라벨(Intro/Verse/Chorus 등) 설정 또는 삭제.
 */
export function setMeasureSection(
  score: Score,
  measureIndex: number,
  section: string | null,
): EditResult {
  const measure = score.measures[measureIndex];
  if (!measure) {
    return { ok: false, score, message: `존재하지 않는 마디입니다: ${measureIndex + 1}` };
  }
  const trimmed = section === null ? '' : section.trim();
  if (trimmed.length > MAX_SECTION_LENGTH) {
    return {
      ok: false,
      score,
      message: `섹션 라벨은 최대 ${MAX_SECTION_LENGTH}자까지 입력할 수 있습니다.`,
    };
  }
  const nextScore = cloneScore(score);
  nextScore.measures[measureIndex]!.section = trimmed || null;
  return {
    ok: true,
    score: nextScore,
    message: trimmed
      ? `${measureIndex + 1}마디 섹션을 "${trimmed}"(으)로 설정했습니다.`
      : `${measureIndex + 1}마디 섹션 라벨을 삭제했습니다.`,
  };
}

/**
 * 지정 마디·틱에 코드 심볼을 추가/수정/삭제한다 (빈 문자열이면 해당 틱 코드 삭제).
 */
export function setChordAtTick(
  score: Score,
  measureIndex: number,
  tick: number,
  rawSymbol: string,
): EditResult {
  const measure = score.measures[measureIndex];
  if (!measure) {
    return { ok: false, score, message: `존재하지 않는 마디입니다: ${measureIndex + 1}` };
  }
  const expectedTicks = getMeasureExpectedTicks(score, measureIndex);
  if (!Number.isInteger(tick) || tick < 0 || tick >= expectedTicks) {
    return {
      ok: false,
      score,
      message: `${measureIndex + 1}마디 코드 위치(${tick}틱)가 범위(0~${expectedTicks - 1})를 벗어났습니다.`,
      error: {
        code: 'INVALID_CHORD',
        measureIndex,
        message: '코드 틱 범위 초과',
      },
    };
  }

  const trimmed = rawSymbol.trim();
  if (trimmed.length > MAX_CHORD_LENGTH) {
    return {
      ok: false,
      score,
      message: `코드 심볼은 최대 ${MAX_CHORD_LENGTH}자까지 입력할 수 있습니다.`,
    };
  }
  if (trimmed && !/^[A-G][#b♯♭]?[^\s]*$/.test(trimmed)) {
    return {
      ok: false,
      score,
      message: `올바른 코드 심볼 형식이 아닙니다: "${trimmed}" (예: C, Am7, Dm7, G7, F/C)`,
      error: {
        code: 'INVALID_CHORD',
        measureIndex,
        message: `유효하지 않은 코드 심볼: ${trimmed}`,
      },
    };
  }

  const nextScore = cloneScore(score);
  const target = nextScore.measures[measureIndex]!;
  const existingIdx = target.chords.findIndex((c) => c.tick === tick);

  if (!trimmed) {
    if (existingIdx !== -1) target.chords.splice(existingIdx, 1);
    return {
      ok: true,
      score: nextScore,
      message: `${measureIndex + 1}마디 ${tick}틱 코드를 삭제했습니다.`,
    };
  }

  if (existingIdx !== -1) {
    target.chords[existingIdx]!.symbol = trimmed;
  } else {
    target.chords.push({
      id: createEventId('chord'),
      tick,
      symbol: trimmed,
    });
    target.chords.sort((a, b) => a.tick - b.tick);
  }

  return {
    ok: true,
    score: nextScore,
    message: `${measureIndex + 1}마디 코드 "${trimmed}" 입력 완료`,
  };
}

export function clearMeasureChords(score: Score, measureIndex: number): EditResult {
  const measure = score.measures[measureIndex];
  if (!measure) {
    return { ok: false, score, message: `존재하지 않는 마디입니다: ${measureIndex + 1}` };
  }
  const nextScore = cloneScore(score);
  nextScore.measures[measureIndex]!.chords = [];
  return {
    ok: true,
    score: nextScore,
    message: `${measureIndex + 1}마디 코드를 삭제했습니다.`,
  };
}

/**
 * 지정 음표의 가사를 설정/수정/삭제한다. 쉼표 및 붙임줄 뒷음에는 입력을 차단한다.
 */
export function setEventLyric(
  score: Score,
  measureIndex: number,
  eventId: string,
  rawLyric: string | undefined,
): EditResult {
  const measure = score.measures[measureIndex];
  if (!measure) {
    return { ok: false, score, message: `존재하지 않는 마디입니다: ${measureIndex + 1}` };
  }
  const eventIndex = measure.events.findIndex((ev) => ev.id === eventId);
  if (eventIndex === -1) {
    return { ok: false, score, message: '가사를 입력할 음표를 찾을 수 없습니다.' };
  }
  const ev = measure.events[eventIndex]!;
  if (ev.kind !== 'note') {
    return { ok: false, score, message: '쉼표에는 가사를 입력할 수 없습니다.' };
  }
  if (isTieContinuation(score, measureIndex, eventIndex)) {
    return { ok: false, score, message: '붙임줄 뒷음에는 가사를 입력할 수 없습니다. 앞 음표를 선택하세요.' };
  }

  const trimmed = (rawLyric ?? '').trim();
  if (trimmed.length > MAX_LYRIC_LENGTH) {
    return {
      ok: false,
      score,
      message: `가사는 한 음표당 최대 ${MAX_LYRIC_LENGTH}자까지 입력할 수 있습니다.`,
    };
  }

  const nextScore = cloneScore(score);
  const targetEv = nextScore.measures[measureIndex]!.events[eventIndex]!;
  if (!trimmed) {
    delete targetEv.lyric;
    return {
      ok: true,
      score: nextScore,
      selectedEventId: eventId,
      message: `${measureIndex + 1}마디 음표 가사를 삭제했습니다.`,
    };
  }
  targetEv.lyric = trimmed;
  return {
    ok: true,
    score: nextScore,
    selectedEventId: eventId,
    message: `${measureIndex + 1}마디 가사 "${trimmed}" 저장`,
  };
}

/**
 * 마디의 전체 이벤트 시퀀스를 교체한다(로컬 명령 파서 멜로디 입력용).
 * - 총합 초과 시 차단하고 원본 악보를 보존한다.
 * - 총합 부족 시 검증기 규칙대로 남는 박을 쉼표로 자동 채운다.
 */
export function replaceMeasureEvents(
  score: Score,
  measureIndex: number,
  drafts: EventDraft[],
): EditResult {
  const measure = score.measures[measureIndex];
  if (!measure) {
    return { ok: false, score, message: `존재하지 않는 마디입니다: ${measureIndex + 1}` };
  }
  if (drafts.length === 0) {
    return clearMeasureEvents(score, measureIndex);
  }

  const effectiveTs = getEffectiveTimeSignature(score, measureIndex);
  const expectedTicks = getMeasureExpectedTicks(score, measureIndex);

  const builtEvents: ScoreEvent[] = [];
  let cursor = 0;

  for (const draft of drafts) {
    let durationTicks: number;
    try {
      durationTicks = durationToTicks(draft.duration, draft.dots);
    } catch (err) {
      return {
        ok: false,
        score,
        message: err instanceof Error ? err.message : '유효하지 않은 음표 길이입니다.',
      };
    }

    if (draft.kind === 'note' && !isValidPitch(draft.pitch)) {
      return { ok: false, score, message: '유효하지 않은 음높이가 포함되어 있습니다.' };
    }

    const ev: ScoreEvent =
      draft.kind === 'note'
        ? {
            id: createEventId('note'),
            kind: 'note',
            startTick: cursor,
            durationTicks,
            duration: draft.duration,
            dots: draft.dots,
            pitch: { ...draft.pitch! },
            ...(draft.tieToNext ? { tieToNext: true } : {}),
            ...(draft.lyric ? { lyric: draft.lyric } : {}),
          }
        : {
            id: createEventId('rest'),
            kind: 'rest',
            startTick: cursor,
            durationTicks,
            duration: draft.duration,
            dots: draft.dots,
          };

    builtEvents.push(ev);
    cursor += durationTicks;
  }

  if (cursor > expectedTicks) {
    return {
      ok: false,
      score,
      message: `${measureIndex + 1}마디 박자 초과: 입력 총합(${cursor}틱)이 정원(${expectedTicks}틱)을 초과했습니다.`,
      error: {
        code: 'MEASURE_OVERFLOW',
        measureIndex,
        message: `${measureIndex + 1}마디 박자 초과 (${cursor} > ${expectedTicks})`,
      },
    };
  }

  const nextScore = cloneScore(score);
  const nextMeasure = nextScore.measures[measureIndex]!;
  nextMeasure.events = builtEvents;

  const normalized = normalizeMeasure(nextMeasure, effectiveTs, expectedTicks);
  if (!normalized.ok) {
    return {
      ok: false,
      score,
      message: normalized.errors[0]?.message ?? '박자 검증에 실패했습니다.',
      error: normalized.errors[0],
    };
  }

  nextScore.measures[measureIndex] = normalized.measure;
  cleanupInvalidConnections(nextScore);

  const filledNote =
    normalized.autoFilledTicks > 0 ? ` (남는 ${normalized.autoFilledTicks}틱 쉼표 자동 채움)` : '';
  return {
    ok: true,
    score: nextScore,
    selectedEventId: null,
    message: `${measureIndex + 1}마디에 ${drafts.length}개 이벤트를 반영했습니다.${filledNote}`,
  };
}
