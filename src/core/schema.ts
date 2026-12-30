/**
 * 192틱 정수 기반 악보 단일 데이터 구조 (Single Source of Truth)
 * 4분음표 = 48틱, 4/4 기준 1마디 = 192틱.
 * 32분음표(6틱), 점32분음표(9틱), 64분쉼표 보정(3틱), 박자표 분모 32(6틱)까지 모두 정수 틱으로 처리한다.
 * 마디별 조표/박자표 변경, 못갖춘마디(pickupTicks), 도돌이표·코다·세뇨·볼타 특수기호를 포함한다.
 */

export const TICKS_PER_QUARTER = 48;
export const TICKS_PER_WHOLE = 192;
export const MIN_TICK_STEP = 3; // gcd(6, 9) = 3 (64분쉼표 단위)
export const MEASURES_PER_LINE = 4;

export const MIN_BPM = 30;
export const MAX_BPM = 240;
export const MAX_TITLE_LENGTH = 80;
export const MIN_TIME_NUMERATOR = 1;
export const MAX_TIME_NUMERATOR = 32;

export const DIATONIC_STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
export type DiatonicStep = (typeof DIATONIC_STEPS)[number];

/** 높은음자리표(treble) 기본 편집 범위: G3(25) ~ A6(47) */
export const MIN_DIATONIC_INDEX = 3 * 7 + 4; // G3 = 25
export const MAX_DIATONIC_INDEX = 6 * 7 + 5; // A6 = 47
export const TREBLE_TOP_LINE_DIATONIC = 5 * 7 + 3; // F5 = 38 (VexFlow line 0)

export const VALID_DENOMINATORS = [1, 2, 4, 8, 16, 32] as const;
export type TimeDenominator = (typeof VALID_DENOMINATORS)[number];

export interface TimeSignature {
  numerator: number;
  denominator: TimeDenominator;
}

export const TIME_SIGNATURE_PRESETS: readonly TimeSignature[] = [
  { numerator: 4, denominator: 4 },
  { numerator: 3, denominator: 4 },
  { numerator: 2, denominator: 4 },
  { numerator: 5, denominator: 4 },
  { numerator: 7, denominator: 4 },
  { numerator: 6, denominator: 8 },
  { numerator: 7, denominator: 8 },
  { numerator: 9, denominator: 8 },
  { numerator: 12, denominator: 8 },
  { numerator: 15, denominator: 16 },
  { numerator: 7, denominator: 32 },
];

export const SUPPORTED_KEY_SIGNATURES = [
  'C',
  'G',
  'D',
  'A',
  'E',
  'B',
  'F#',
  'F',
  'Bb',
  'Eb',
  'Ab',
  'Db',
  'Gb',
  'Am',
  'Em',
  'Bm',
  'Dm',
  'Gm',
  'Cm',
  'Fm',
] as const;
export type KeySignature = (typeof SUPPORTED_KEY_SIGNATURES)[number];

/**
 * 음표 길이 코드.
 * '64'(3틱)는 점32분음표(9틱) 뒤에 남는 3틱 잔여 구간을 정수 쉼표로 채우기 위한 내부/쉼표 보정용이다.
 */
export type EventDuration = 'w' | 'h' | 'q' | '8' | '16' | '32' | '64';
export type InputDuration = 'w' | 'h' | 'q' | '8' | '16' | '32';
export type AccidentalType = '#' | 'b' | 'n';

export const INPUT_DURATIONS: readonly InputDuration[] = ['w', 'h', 'q', '8', '16', '32'];

export type MeasureBarlineStart = 'single' | 'repeat_begin';
export type MeasureBarlineEnd = 'single' | 'double' | 'end' | 'repeat_end' | 'repeat_both';

export type RepetitionMark =
  | 'none'
  | 'segno_left'
  | 'segno_right'
  | 'coda_left'
  | 'coda_right'
  | 'to_coda'
  | 'dc'
  | 'dc_al_coda'
  | 'dc_al_fine'
  | 'ds'
  | 'ds_al_coda'
  | 'ds_al_fine'
  | 'fine';

export type VoltaEndingType = 'none' | 'begin' | 'mid' | 'end' | 'begin_end';

export interface VoltaSpec {
  type: Exclude<VoltaEndingType, 'none'>;
  label: string;
}

export const REPETITION_MARK_OPTIONS: ReadonlyArray<{ value: RepetitionMark; label: string }> = [
  { value: 'none', label: '없음' },
  { value: 'segno_left', label: '세뇨 (𝄋) 시작' },
  { value: 'segno_right', label: '세뇨 (𝄋) 끝' },
  { value: 'coda_left', label: '코다 (𝄌) 시작' },
  { value: 'coda_right', label: '코다 (𝄌) 끝' },
  { value: 'to_coda', label: 'To Coda 𝄌' },
  { value: 'dc', label: 'D.C.' },
  { value: 'dc_al_coda', label: 'D.C. al Coda' },
  { value: 'dc_al_fine', label: 'D.C. al Fine' },
  { value: 'ds', label: 'D.S.' },
  { value: 'ds_al_coda', label: 'D.S. al Coda' },
  { value: 'ds_al_fine', label: 'D.S. al Fine' },
  { value: 'fine', label: 'Fine' },
];

export const BARLINE_START_OPTIONS: ReadonlyArray<{ value: MeasureBarlineStart; label: string }> = [
  { value: 'single', label: '기본 세로줄' },
  { value: 'repeat_begin', label: '도돌이 시작 (𝄆)' },
];

export const BARLINE_END_OPTIONS: ReadonlyArray<{ value: MeasureBarlineEnd; label: string }> = [
  { value: 'single', label: '기본 세로줄' },
  { value: 'double', label: '겹세로줄' },
  { value: 'repeat_end', label: '도돌이 끝 (𝄇)' },
  { value: 'repeat_both', label: '양쪽 도돌이 (𝄇𝄆)' },
  { value: 'end', label: '끝세로줄' },
];

export const VOLTA_TYPE_OPTIONS: ReadonlyArray<{ value: VoltaEndingType; label: string }> = [
  { value: 'none', label: '없음' },
  { value: 'begin_end', label: '단독 (시작+끝)' },
  { value: 'begin', label: '시작' },
  { value: 'mid', label: '계속' },
  { value: 'end', label: '끝' },
];

export interface Pitch {
  step: DiatonicStep;
  octave: number;
  accidental?: AccidentalType;
}

export interface ChordEvent {
  id: string;
  tick: number;
  symbol: string;
}

export interface SlurSpan {
  id: string;
  startEventId: string;
  endEventId: string;
}

export interface ScoreEvent {
  id: string;
  kind: 'note' | 'rest';
  startTick: number;
  durationTicks: number;
  duration: EventDuration;
  dots: 0 | 1;
  pitch?: Pitch;
  tieToNext?: boolean;
  lyric?: string;
}

export interface Measure {
  index: number;
  section: string | null;
  chords: ChordEvent[];
  events: ScoreEvent[];
  /** 이 마디부터 다음 명시 변경 지점까지 적용되는 조표 (미지정 시 이전 마디 값 유지) */
  keySignature?: KeySignature;
  /** 이 마디부터 다음 명시 변경 지점까지 적용되는 박자표 (미지정 시 이전 마디 값 유지) */
  timeSignature?: TimeSignature;
  barlineStart?: MeasureBarlineStart;
  barlineEnd?: MeasureBarlineEnd;
  repetition?: RepetitionMark;
  volta?: VoltaSpec;
}

export interface Score {
  schemaVersion: 2;
  title: string;
  keySignature: KeySignature;
  timeSignature: TimeSignature;
  bpm: number;
  /** 1마디(index 0) 못갖춘마디 총 틱. 미지정 또는 0이면 일반 마디. */
  pickupTicks?: number;
  measures: Measure[];
  slurs: SlurSpan[];
}

export interface DurationSpec {
  duration: EventDuration;
  dots: 0 | 1;
  ticks: number;
  label: string;
}

export const BASE_DURATION_TICKS: Record<EventDuration, number> = {
  w: 192,
  h: 96,
  q: 48,
  '8': 24,
  '16': 12,
  '32': 6,
  '64': 3,
};

export const DURATION_LABELS: Record<EventDuration, string> = {
  w: '온음표',
  h: '2분음표',
  q: '4분음표',
  '8': '8분음표',
  '16': '16분음표',
  '32': '32분음표',
  '64': '64분음표',
};

export const REST_DURATION_LABELS: Record<EventDuration, string> = {
  w: '온쉼표',
  h: '2분쉼표',
  q: '4분쉼표',
  '8': '8분쉼표',
  '16': '16분쉼표',
  '32': '32분쉼표',
  '64': '64분쉼표',
};

export const VALID_DURATION_SPECS: readonly DurationSpec[] = [
  { duration: 'w', dots: 0, ticks: 192, label: '온음표' },
  { duration: 'h', dots: 1, ticks: 144, label: '점2분음표' },
  { duration: 'h', dots: 0, ticks: 96, label: '2분음표' },
  { duration: 'q', dots: 1, ticks: 72, label: '점4분음표' },
  { duration: 'q', dots: 0, ticks: 48, label: '4분음표' },
  { duration: '8', dots: 1, ticks: 36, label: '점8분음표' },
  { duration: '8', dots: 0, ticks: 24, label: '8분음표' },
  { duration: '16', dots: 1, ticks: 18, label: '점16분음표' },
  { duration: '16', dots: 0, ticks: 12, label: '16분음표' },
  { duration: '32', dots: 1, ticks: 9, label: '점32분음표' },
  { duration: '32', dots: 0, ticks: 6, label: '32분음표' },
  { duration: '64', dots: 0, ticks: 3, label: '64분음표' },
];

const KEY_SIGNATURE_ACCIDENTALS: Record<KeySignature, Partial<Record<DiatonicStep, '#' | 'b'>>> = {
  C: {},
  Am: {},
  G: { F: '#' },
  Em: { F: '#' },
  D: { F: '#', C: '#' },
  Bm: { F: '#', C: '#' },
  A: { F: '#', C: '#', G: '#' },
  E: { F: '#', C: '#', G: '#', D: '#' },
  B: { F: '#', C: '#', G: '#', D: '#', A: '#' },
  'F#': { F: '#', C: '#', G: '#', D: '#', A: '#', E: '#' },
  F: { B: 'b' },
  Dm: { B: 'b' },
  Bb: { B: 'b', E: 'b' },
  Gm: { B: 'b', E: 'b' },
  Eb: { B: 'b', E: 'b', A: 'b' },
  Cm: { B: 'b', E: 'b', A: 'b' },
  Ab: { B: 'b', E: 'b', A: 'b', D: 'b' },
  Fm: { B: 'b', E: 'b', A: 'b', D: 'b' },
  Db: { B: 'b', E: 'b', A: 'b', D: 'b', G: 'b' },
  Gb: { B: 'b', E: 'b', A: 'b', D: 'b', G: 'b', C: 'b' },
};

let idCounter = 1;

export function createEventId(prefix = 'ev'): string {
  const num = idCounter++;
  return `${prefix}-${num}`;
}

export function isValidKeySignature(value: string): value is KeySignature {
  return (SUPPORTED_KEY_SIGNATURES as readonly string[]).includes(value);
}

export function isValidTimeSignature(ts: TimeSignature): boolean {
  if (
    !Number.isInteger(ts.numerator) ||
    ts.numerator < MIN_TIME_NUMERATOR ||
    ts.numerator > MAX_TIME_NUMERATOR
  ) {
    return false;
  }
  if (!(VALID_DENOMINATORS as readonly number[]).includes(ts.denominator)) {
    return false;
  }
  return TICKS_PER_WHOLE % ts.denominator === 0;
}

export function isSameTimeSignature(a: TimeSignature, b: TimeSignature): boolean {
  return a.numerator === b.numerator && a.denominator === b.denominator;
}

export function parseTimeSignatureInput(
  raw: string,
): { ok: true; value: TimeSignature } | { ok: false; message: string } {
  const trimmed = raw.trim();
  const match = /^(\d+)\s*\/\s*(\d+)$/.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      message: '박자표는 "분자/분모" 형식으로 입력하세요 (예: 4/4, 7/4, 12/8, 15/16, 7/32).',
    };
  }

  const numerator = Number(match[1]);
  const denominator = Number(match[2]);

  if (!Number.isInteger(numerator) || numerator < MIN_TIME_NUMERATOR || numerator > MAX_TIME_NUMERATOR) {
    return {
      ok: false,
      message: `분자는 ${MIN_TIME_NUMERATOR}~${MAX_TIME_NUMERATOR} 사이의 정수여야 합니다: ${match[1]}`,
    };
  }

  if (!(VALID_DENOMINATORS as readonly number[]).includes(denominator)) {
    return {
      ok: false,
      message: `분모는 ${VALID_DENOMINATORS.join(', ')} 중 하나여야 합니다: ${match[2]}`,
    };
  }

  return {
    ok: true,
    value: { numerator, denominator: denominator as TimeDenominator },
  };
}

export function getMeasureTicks(ts: TimeSignature): number {
  if (!isValidTimeSignature(ts)) {
    throw new Error(`지원하지 않는 박자표입니다: ${ts.numerator}/${ts.denominator}`);
  }
  return ts.numerator * (TICKS_PER_WHOLE / ts.denominator);
}

/**
 * 지정한 마디에 실제로 적용되는 유효 조표를 반환한다 (앞선 중간 조표 변경을 전파).
 */
export function getEffectiveKeySignature(score: Score, measureIndex: number): KeySignature {
  let active: KeySignature = score.keySignature;
  const limit = Math.min(measureIndex, score.measures.length - 1);
  for (let i = 0; i <= limit; i++) {
    const override = score.measures[i]?.keySignature;
    if (override) active = override;
  }
  return active;
}

/**
 * 지정한 마디에 실제로 적용되는 유효 박자표를 반환한다 (앞선 중간 박자표 변경을 전파).
 */
export function getEffectiveTimeSignature(score: Score, measureIndex: number): TimeSignature {
  let active: TimeSignature = score.timeSignature;
  const limit = Math.min(measureIndex, score.measures.length - 1);
  for (let i = 0; i <= limit; i++) {
    const override = score.measures[i]?.timeSignature;
    if (override) active = override;
  }
  return active;
}

/**
 * 지정한 마디의 정원 틱을 반환한다. 1마디(index 0)에 못갖춘마디(pickupTicks)가 설정된 경우 그 값을 반환한다.
 */
export function getMeasureExpectedTicks(score: Score, measureIndex: number): number {
  if (measureIndex === 0 && score.pickupTicks && score.pickupTicks > 0) {
    return score.pickupTicks;
  }
  return getMeasureTicks(getEffectiveTimeSignature(score, measureIndex));
}

/**
 * 현재 1마디 박자표에서 선택 가능한 못갖춘마디(pickup) 옵션 목록을 반환한다.
 */
export function getPickupPresetOptions(
  ts: TimeSignature,
): Array<{ label: string; ticks: number }> {
  const fullTicks = getMeasureTicks(ts);
  const candidates: Array<{ label: string; ticks: number }> = [
    { label: '16분음표 (12틱)', ticks: 12 },
    { label: '8분음표 (24틱)', ticks: 24 },
    { label: '점8분음표 (36틱)', ticks: 36 },
    { label: '4분음표 / 1박 (48틱)', ticks: 48 },
    { label: '점4분음표 (72틱)', ticks: 72 },
    { label: '2분음표 / 2박 (96틱)', ticks: 96 },
    { label: '점2분음표 / 3박 (144틱)', ticks: 144 },
  ];
  return candidates.filter((c) => c.ticks < fullTicks);
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

/**
 * 못갖춘마디 등의 틱 길이를 VexFlow Voice용 기약 분수(numBeats, beatValue)로 변환한다.
 */
export function getVoiceTimeForTicks(ticks: number): { numBeats: number; beatValue: number } {
  const divisor = gcd(ticks, TICKS_PER_WHOLE);
  return {
    numBeats: Math.max(1, ticks / divisor),
    beatValue: Math.max(1, TICKS_PER_WHOLE / divisor),
  };
}

export function getBeatTicks(ts: TimeSignature): number {
  if (!isValidTimeSignature(ts)) {
    throw new Error(`지원하지 않는 박자표입니다: ${ts.numerator}/${ts.denominator}`);
  }
  if (isCompoundMeter(ts)) {
    return 72;
  }
  return TICKS_PER_WHOLE / ts.denominator;
}

export function isCompoundMeter(ts: TimeSignature): boolean {
  return ts.denominator === 8 && ts.numerator >= 6 && ts.numerator % 3 === 0;
}

export function isValidDurationSpec(duration: EventDuration, dots: 0 | 1): boolean {
  return VALID_DURATION_SPECS.some((spec) => spec.duration === duration && spec.dots === dots);
}

export function durationToTicks(duration: EventDuration, dots: 0 | 1 = 0): number {
  const base = BASE_DURATION_TICKS[duration];
  if (dots === 0) return base;
  if (base % 2 !== 0) {
    throw new Error(`점 ${duration} 음표는 192틱 기준에서 정수 틱(${base * 1.5})이 아니므로 지원하지 않습니다.`);
  }
  return base + base / 2;
}

export function ticksToDurationSpec(ticks: number): { duration: EventDuration; dots: 0 | 1 } | null {
  const found = VALID_DURATION_SPECS.find((spec) => spec.ticks === ticks);
  return found ? { duration: found.duration, dots: found.dots } : null;
}

export function formatDurationLabel(duration: EventDuration, dots: 0 | 1, kind: 'note' | 'rest' = 'note'): string {
  const base = kind === 'rest' ? REST_DURATION_LABELS[duration] : DURATION_LABELS[duration];
  return dots === 1 ? `점${base}` : base;
}

export function formatTimeSignature(ts: TimeSignature): string {
  return `${ts.numerator}/${ts.denominator}`;
}

export function formatPitchLabel(pitch: Pitch): string {
  const acc = pitch.accidental === 'n' ? '♮' : pitch.accidental ?? '';
  return `${pitch.step}${acc}${pitch.octave}`;
}

export function pitchToVexKey(pitch: Pitch): string {
  return `${pitch.step.toLowerCase()}/${pitch.octave}`;
}

export function diatonicIndex(step: DiatonicStep, octave: number): number {
  return octave * 7 + DIATONIC_STEPS.indexOf(step);
}

export function fromDiatonicIndex(index: number): { step: DiatonicStep; octave: number } {
  const octave = Math.floor(index / 7);
  const stepIdx = ((index % 7) + 7) % 7;
  const step = DIATONIC_STEPS[stepIdx] as DiatonicStep;
  return { step, octave };
}

export function clampDiatonicIndex(
  index: number,
  min = MIN_DIATONIC_INDEX,
  max = MAX_DIATONIC_INDEX,
): number {
  return Math.max(min, Math.min(max, Math.round(index)));
}

export function effectiveAccidental(pitch: Pitch, keySignature: KeySignature): '#' | 'b' | '' {
  if (pitch.accidental === 'n') return '';
  if (pitch.accidental === '#' || pitch.accidental === 'b') return pitch.accidental;
  return KEY_SIGNATURE_ACCIDENTALS[keySignature][pitch.step] ?? '';
}

export function isSameSoundingPitch(a: Pitch, b: Pitch, keySignature: KeySignature): boolean {
  return (
    a.step === b.step &&
    a.octave === b.octave &&
    effectiveAccidental(a, keySignature) === effectiveAccidental(b, keySignature)
  );
}

export function isSameWrittenPitch(a: Pitch, b: Pitch): boolean {
  return a.step === b.step && a.octave === b.octave && (a.accidental ?? '') === (b.accidental ?? '');
}

/**
 * 주어진 시작 틱과 남은 길이를 박 경계에 맞춰 유효한 정수 쉼표 시퀀스로 분해한다.
 * expectedTicksOverride가 주어지면 못갖춘마디 등 비표준 마디 정원에도 대응한다.
 */
export function decomposeTicksIntoRests(
  startTick: number,
  lengthTicks: number,
  timeSignature: TimeSignature,
  expectedTicksOverride?: number,
): Array<{ duration: EventDuration; dots: 0 | 1; durationTicks: number }> {
  if (lengthTicks === 0) return [];
  if (!Number.isInteger(lengthTicks) || lengthTicks < 0) {
    throw new Error(`쉼표 길이는 0 이상의 정수 틱이어야 합니다: ${lengthTicks}`);
  }
  if (lengthTicks % MIN_TICK_STEP !== 0) {
    throw new Error(`최소 틱 단위(${MIN_TICK_STEP}틱)로 나눌 수 없는 잔여 틱입니다: ${lengthTicks}`);
  }

  const measureTicks = expectedTicksOverride ?? getMeasureTicks(timeSignature);
  const compound = isCompoundMeter(timeSignature);

  // 빈 마디 전체가 단일 유효 쉼표 길이(192=w, 144=h., 96=h, 못갖춘마디 48=q 등)라면 한 기호로 표기한다.
  if (startTick === 0 && lengthTicks === measureTicks) {
    const wholeMatch = ticksToDurationSpec(lengthTicks);
    if (wholeMatch) {
      return [{ duration: wholeMatch.duration, dots: wholeMatch.dots, durationTicks: lengthTicks }];
    }
  }

  const candidates: Array<{ duration: EventDuration; dots: 0 | 1; ticks: number }> = compound
    ? [
        { duration: 'h', dots: 1, ticks: 144 },
        { duration: 'q', dots: 1, ticks: 72 },
        { duration: 'q', dots: 0, ticks: 48 },
        { duration: '8', dots: 1, ticks: 36 },
        { duration: '8', dots: 0, ticks: 24 },
        { duration: '16', dots: 0, ticks: 12 },
        { duration: '32', dots: 0, ticks: 6 },
        { duration: '64', dots: 0, ticks: 3 },
      ]
    : [
        { duration: 'w', dots: 0, ticks: 192 },
        { duration: 'h', dots: 0, ticks: 96 },
        { duration: 'q', dots: 0, ticks: 48 },
        { duration: '8', dots: 0, ticks: 24 },
        { duration: '16', dots: 0, ticks: 12 },
        { duration: '32', dots: 0, ticks: 6 },
        { duration: '64', dots: 0, ticks: 3 },
      ];

  const results: Array<{ duration: EventDuration; dots: 0 | 1; durationTicks: number }> = [];
  let cursor = startTick;
  let remaining = lengthTicks;

  while (remaining > 0) {
    let picked: { duration: EventDuration; dots: 0 | 1; ticks: number } | undefined;

    for (const cand of candidates) {
      if (cand.ticks > remaining) continue;
      const alignment = compound
        ? cand.ticks >= 72
          ? 72
          : cand.ticks === 48
            ? 24
            : cand.ticks
        : cand.ticks >= 96
          ? 96
          : cand.ticks;
      if (cursor % alignment === 0) {
        picked = cand;
        break;
      }
    }

    if (!picked) {
      picked = candidates.find((cand) => cand.ticks <= remaining);
    }
    if (!picked) {
      throw new Error(`쉼표 분해에 실패했습니다 (start=${startTick}, remaining=${remaining}).`);
    }

    results.push({ duration: picked.duration, dots: picked.dots, durationTicks: picked.ticks });
    cursor += picked.ticks;
    remaining -= picked.ticks;
  }

  return results;
}

export function createEmptyMeasure(
  index: number,
  timeSignature: TimeSignature,
  expectedTicksOverride?: number,
): Measure {
  const measureTicks = expectedTicksOverride ?? getMeasureTicks(timeSignature);
  const rests = decomposeTicksIntoRests(0, measureTicks, timeSignature, measureTicks);
  let cursor = 0;
  const events: ScoreEvent[] = rests.map((r) => {
    const ev: ScoreEvent = {
      id: createEventId('rest'),
      kind: 'rest',
      startTick: cursor,
      durationTicks: r.durationTicks,
      duration: r.duration,
      dots: r.dots,
    };
    cursor += r.durationTicks;
    return ev;
  });

  return {
    index,
    section: null,
    chords: [],
    events,
  };
}

export function createEmptyScore(options?: {
  title?: string;
  keySignature?: KeySignature;
  timeSignature?: TimeSignature;
  bpm?: number;
  measureCount?: number;
  pickupTicks?: number;
}): Score {
  const timeSignature = options?.timeSignature ?? { numerator: 4, denominator: 4 };
  const keySignature = options?.keySignature ?? 'C';
  const bpm = options?.bpm ?? 120;
  const measureCount = options?.measureCount ?? MEASURES_PER_LINE * 2;
  const title = (options?.title ?? '새 악보 스케치').trim();
  const pickupTicks = options?.pickupTicks;

  if (!title || title.length > MAX_TITLE_LENGTH) {
    throw new Error(`곡제목은 1~${MAX_TITLE_LENGTH}자 사이여야 합니다.`);
  }
  if (!isValidKeySignature(keySignature)) {
    throw new Error(`지원하지 않는 조표입니다: ${keySignature}`);
  }
  if (!isValidTimeSignature(timeSignature)) {
    throw new Error(`지원하지 않는 박자표입니다: ${formatTimeSignature(timeSignature)}`);
  }
  if (!Number.isInteger(bpm) || bpm < MIN_BPM || bpm > MAX_BPM) {
    throw new Error(`BPM은 ${MIN_BPM}~${MAX_BPM} 사이의 정수여야 합니다: ${bpm}`);
  }
  if (!Number.isInteger(measureCount) || measureCount < MEASURES_PER_LINE) {
    throw new Error(`마디 수는 최소 ${MEASURES_PER_LINE} 이상의 정수여야 합니다: ${measureCount}`);
  }
  if (pickupTicks !== undefined) {
    const full = getMeasureTicks(timeSignature);
    if (!Number.isInteger(pickupTicks) || pickupTicks <= 0 || pickupTicks >= full || pickupTicks % MIN_TICK_STEP !== 0) {
      throw new Error(`유효하지 않은 못갖춘마디 틱 길이입니다: ${pickupTicks}`);
    }
  }

  return {
    schemaVersion: 2,
    title,
    keySignature,
    timeSignature: { ...timeSignature },
    bpm,
    ...(pickupTicks ? { pickupTicks } : {}),
    measures: Array.from({ length: measureCount }, (_, i) =>
      createEmptyMeasure(i, timeSignature, i === 0 ? pickupTicks : undefined),
    ),
    slurs: [],
  };
}
