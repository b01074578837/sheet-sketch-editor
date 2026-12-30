/**
 * 클릭/터치 좌표(x, y) ↔ 마디·박(틱)·음높이 순수 역변환 모듈.
 * VexFlow 렌더링 코드 및 DOM API와 완전히 분리되어 단독 단위 테스트가 가능하다.
 */

import {
  type DiatonicStep,
  MAX_DIATONIC_INDEX,
  MIN_DIATONIC_INDEX,
  MIN_TICK_STEP,
  TREBLE_TOP_LINE_DIATONIC,
  clampDiatonicIndex,
  fromDiatonicIndex,
} from './schema';

export interface NoteHitBox {
  eventId: string;
  measureIndex: number;
  kind: 'note' | 'rest';
  startTick: number;
  durationTicks: number;
  x: number;
  y: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  diatonicIndex?: number;
}

export interface RectBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface MeasureLayout {
  measureIndex: number;
  rowIndex: number;
  colIndex: number;
  staveX: number;
  staveWidth: number;
  noteStartX: number;
  noteEndX: number;
  topLineY: number;
  lineSpacing: number;
  measureTicks: number;
  notes: NoteHitBox[];
  /** 실제 렌더링된 코드 입력 상단 영역 (클릭 편집 좌표 동기화) */
  chordY?: number;
  /** 실제 렌더링된 기존 코드 심볼 클릭 영역 */
  chordBoxes?: Array<RectBox & { tick: number; symbol: string }>;
  /** 실제 렌더링된 섹션 라벨 클릭 영역 */
  sectionBox?: RectBox;
  /** 가사 표시 ON일 때 실제 렌더링된 가사 기준선 Y */
  lyricY?: number;
}

export interface ScoreLayout {
  width: number;
  height: number;
  measures: MeasureLayout[];
}

export interface SvgRectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface SvgViewBoxLike {
  minX?: number;
  minY?: number;
  width: number;
  height: number;
}

export interface MappedPitch {
  step: DiatonicStep;
  octave: number;
  diatonicIndex: number;
  y: number;
}

export interface MapPointOptions {
  durationTicks: number;
  hitPaddingPx?: number;
  verticalBandMarginPx?: number;
  minDiatonicIndex?: number;
  maxDiatonicIndex?: number;
  snapTicks?: number;
}

export type MappedPointTarget =
  | {
      type: 'note';
      measureIndex: number;
      hit: NoteHitBox;
      pitch: MappedPitch;
      measure: MeasureLayout;
    }
  | {
      type: 'insert';
      measureIndex: number;
      tick: number;
      x: number;
      pitch: MappedPitch;
      measure: MeasureLayout;
      remainingTicks: number;
      overflows: boolean;
      overlapsNote: boolean;
    }
  | {
      type: 'outside';
    };

/**
 * 브라우저 뷰포트 좌표를 SVG viewBox 좌표계로 변환하는 단일 정규화 함수.
 * 줌 배율(0.75~1.5 등), CSS transform, 기기 DPR이 달라져도
 * 실제 getBoundingClientRect()와 viewBox 비율을 기준으로 동일한 논리 좌표를 반환한다.
 */
export function clientToSvgPoint(
  clientX: number,
  clientY: number,
  svgRect: SvgRectLike,
  viewBoxWidth: number,
  viewBoxHeight: number,
  viewBoxMinX = 0,
  viewBoxMinY = 0,
): { x: number; y: number } {
  if (svgRect.width <= 0 || svgRect.height <= 0 || viewBoxWidth <= 0 || viewBoxHeight <= 0) {
    return { x: viewBoxMinX, y: viewBoxMinY };
  }
  const scaleX = viewBoxWidth / svgRect.width;
  const scaleY = viewBoxHeight / svgRect.height;
  return {
    x: viewBoxMinX + (clientX - svgRect.left) * scaleX,
    y: viewBoxMinY + (clientY - svgRect.top) * scaleY,
  };
}

/**
 * 실제 SVG 요소의 getBoundingClientRect()와 viewBox를 읽어 단일 좌표 변환을 수행한다.
 */
export function clientToSvgPointFromElement(
  clientX: number,
  clientY: number,
  svgEl: SVGSVGElement,
  fallbackViewBox: SvgViewBoxLike,
): { x: number; y: number } {
  const rect = svgEl.getBoundingClientRect();
  const vb = svgEl.viewBox?.baseVal;
  const hasValidVb = Boolean(vb && vb.width > 0 && vb.height > 0);
  const width = hasValidVb ? vb!.width : fallbackViewBox.width;
  const height = hasValidVb ? vb!.height : fallbackViewBox.height;
  const minX = hasValidVb ? vb!.x : (fallbackViewBox.minX ?? 0);
  const minY = hasValidVb ? vb!.y : (fallbackViewBox.minY ?? 0);
  return clientToSvgPoint(clientX, clientY, rect, width, height, minX, minY);
}

/**
 * 음높이(diatonicIndex)에 대응하는 SVG Y 좌표를 반환한다.
 * 높은음자리표 기준: F5(38)가 topLineY(line 0), 아래로 halfSpace당 1온음 하강.
 */
export function diatonicIndexToY(index: number, topLineY: number, lineSpacing: number): number {
  const halfSpace = lineSpacing / 2;
  return topLineY + (TREBLE_TOP_LINE_DIATONIC - index) * halfSpace;
}

/**
 * SVG Y 좌표를 높은음자리표 가장 가까운 선/칸 음높이로 역변환한다.
 */
export function yToPitch(
  y: number,
  topLineY: number,
  lineSpacing: number,
  minDiatonic = MIN_DIATONIC_INDEX,
  maxDiatonic = MAX_DIATONIC_INDEX,
): MappedPitch {
  if (lineSpacing <= 0) {
    throw new Error(`lineSpacing은 0보다 커야 합니다: ${lineSpacing}`);
  }
  const halfSpace = lineSpacing / 2;
  const stepsBelowTop = Math.round((y - topLineY) / halfSpace);
  const rawIndex = TREBLE_TOP_LINE_DIATONIC - stepsBelowTop;
  const clamped = clampDiatonicIndex(rawIndex, minDiatonic, maxDiatonic);
  const { step, octave } = fromDiatonicIndex(clamped);
  return {
    step,
    octave,
    diatonicIndex: clamped,
    y: diatonicIndexToY(clamped, topLineY, lineSpacing),
  };
}

/**
 * 주어진 마디 내 틱 오프셋의 대표 X 좌표를 반환한다.
 */
export function tickToX(tick: number, measure: MeasureLayout): number {
  const usableStart = measure.noteStartX + 12;
  const usableEnd = Math.max(usableStart + 1, measure.noteEndX - 18);
  const ratio = measure.measureTicks > 0 ? tick / measure.measureTicks : 0;
  const clampedRatio = Math.max(0, Math.min(1, ratio));
  return usableStart + clampedRatio * (usableEnd - usableStart);
}

/**
 * 선택된 음표 길이에 적합한 기본 스냅 틱 단위를 결정한다 (4분음표=48틱, 4/4=192틱 기준).
 */
export function getDefaultSnapTicks(durationTicks: number): number {
  if (durationTicks >= 48) return 48; // 온/2분/4분은 박 단위(48틱) 스냅
  if (durationTicks === 24) return 24; // 8분은 반박(24틱) 스냅
  if (durationTicks === 12 || durationTicks === 36) return 12; // 16분/점8분은 12틱 스냅
  if (durationTicks === 6 || durationTicks === 18) return 6; // 32분/점16분은 6틱 스냅
  return MIN_TICK_STEP; // 점32분(9틱) 등 최소 3틱 스냅
}

/**
 * SVG X 좌표를 마디 내 정수 틱 오프셋으로 역변환한다.
 * 기존 이벤트 끝점(싱코페이션 입력 지점)이 가까우면 경계로도 스냅한다.
 */
export function xToTick(
  x: number,
  measure: MeasureLayout,
  snapTicks: number,
  durationTicks: number,
): number {
  const usableStart = measure.noteStartX + 12;
  const usableEnd = Math.max(usableStart + 1, measure.noteEndX - 18);
  const rawRatio = (x - usableStart) / (usableEnd - usableStart);
  const clampedRatio = Math.max(0, Math.min(1, rawRatio));
  const rawTick = clampedRatio * measure.measureTicks;

  const step = Math.max(MIN_TICK_STEP, snapTicks);
  const maxStart = Math.max(0, measure.measureTicks - MIN_TICK_STEP);
  let snapped = Math.round(rawTick / step) * step;
  snapped = Math.max(0, Math.min(maxStart, snapped));

  // 기존 음표 직후 위치(예: 8분음표 뒤 tick=6)에도 편리하게 붙일 수 있게 근접 경계 스냅
  const snapThreshold = Math.min(step / 2, 6);
  for (const hit of measure.notes) {
    if (hit.kind !== 'note') continue;
    const endTick = hit.startTick + hit.durationTicks;
    if (
      endTick < measure.measureTicks &&
      endTick + durationTicks <= measure.measureTicks &&
      Math.abs(rawTick - endTick) <= snapThreshold &&
      endTick % MIN_TICK_STEP === 0
    ) {
      snapped = endTick;
      break;
    }
  }

  return snapped;
}

/**
 * 좌표 (x, y)가 속한 마디를 찾는다.
 */
export function findMeasureAtPoint(
  x: number,
  y: number,
  layout: ScoreLayout,
  verticalBandMarginPx = 38,
): MeasureLayout | null {
  for (const measure of layout.measures) {
    const staveBottomY = measure.topLineY + measure.lineSpacing * 4;
    if (
      x >= measure.staveX &&
      x <= measure.staveX + measure.staveWidth &&
      y >= measure.topLineY - verticalBandMarginPx &&
      y <= staveBottomY + verticalBandMarginPx
    ) {
      return measure;
    }
  }
  return null;
}

/**
 * 기존 음표 히트 테스트. 겹칠 때는 중심 거리가 가장 가까운 음표를 반환한다.
 */
export function hitTestNote(
  x: number,
  y: number,
  layout: ScoreLayout,
  options?: { hitPaddingPx?: number; includeRests?: boolean },
): NoteHitBox | null {
  const padding = options?.hitPaddingPx ?? 9;
  const includeRests = options?.includeRests ?? false;

  let best: NoteHitBox | null = null;
  let bestDistSq = Number.POSITIVE_INFINITY;

  for (const measure of layout.measures) {
    for (const hit of measure.notes) {
      if (!includeRests && hit.kind !== 'note') continue;
      const inBox =
        x >= hit.left - padding &&
        x <= hit.right + padding &&
        y >= hit.top - padding &&
        y <= hit.bottom + padding;
      if (!inBox) continue;

      const dx = x - hit.x;
      const dy = y - hit.y;
      const distSq = dx * dx + dy * dy;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        best = hit;
      }
    }
  }

  return best;
}

/**
 * 포인터 좌표를 해석해 '기존 음표 조작' 또는 '빈 오선 입력 위치'를 반환한다.
 */
export function mapPointToTarget(
  x: number,
  y: number,
  layout: ScoreLayout,
  options: MapPointOptions,
): MappedPointTarget {
  const hit = hitTestNote(x, y, layout, {
    hitPaddingPx: options.hitPaddingPx ?? 9,
    includeRests: false,
  });

  if (hit) {
    const measure = layout.measures.find((m) => m.measureIndex === hit.measureIndex);
    if (measure) {
      const pitch = yToPitch(
        y,
        measure.topLineY,
        measure.lineSpacing,
        options.minDiatonicIndex,
        options.maxDiatonicIndex,
      );
      return { type: 'note', measureIndex: measure.measureIndex, hit, pitch, measure };
    }
  }

  const measure = findMeasureAtPoint(x, y, layout, options.verticalBandMarginPx ?? 38);
  if (!measure) {
    return { type: 'outside' };
  }

  const snapTicks = options.snapTicks ?? getDefaultSnapTicks(options.durationTicks);
  const tick = xToTick(x, measure, snapTicks, options.durationTicks);
  const pitch = yToPitch(
    y,
    measure.topLineY,
    measure.lineSpacing,
    options.minDiatonicIndex,
    options.maxDiatonicIndex,
  );
  const remainingTicks = measure.measureTicks - tick;
  const overflows = tick + options.durationTicks > measure.measureTicks;

  const insertEnd = tick + options.durationTicks;
  const overlapsNote = measure.notes.some((item) => {
    if (item.kind !== 'note') return false;
    const itemEnd = item.startTick + item.durationTicks;
    return item.startTick < insertEnd && itemEnd > tick;
  });

  return {
    type: 'insert',
    measureIndex: measure.measureIndex,
    tick,
    x: tickToX(tick, measure),
    pitch,
    measure,
    remainingTicks,
    overflows,
    overlapsNote,
  };
}
