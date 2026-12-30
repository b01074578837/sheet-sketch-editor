/**
 * VexFlow 5.12.0 기반 SVG 악보 렌더러.
 * - 레이아웃 기본값: 1줄당 4마디 고정
 * - 도돌이표/겹세로줄/끝세로줄, 세뇨/코다/D.C./D.S./Fine/To Coda, 볼타(1./2.)
 * - 악보 중간 조표/박자표 변경 + 줄 끝 예고 기호(courtesy signature)
 * - 못갖춘마디(pickupTicks) 기약 분수 Voice 및 관례 마디 번호 표기
 * - 코드 심볼, 송폼 섹션 라벨, 선택형 가사 렌더링 (실제 그려진 오선 좌표를 ScoreLayout에 동기화)
 * - 붙임줄(StaveTie) + 이음줄(Curve) + partial tie/curve
 */

import {
  Accidental,
  BarlineType,
  Beam,
  Curve,
  CurvePosition,
  Dot,
  Formatter,
  Fraction,
  Renderer,
  Repetition,
  Stave,
  StaveNote,
  StaveTie,
  Voice,
  VoiceMode,
  VoltaType,
} from 'vexflow/bravura';
import { type MeasureLayout, type NoteHitBox, type ScoreLayout, tickToX } from '../core/coordMap';
import {
  type Measure,
  type MeasureBarlineEnd,
  type RepetitionMark,
  type Score,
  type ScoreEvent,
  type TimeSignature,
  type VoltaEndingType,
  MEASURES_PER_LINE,
  diatonicIndex,
  formatTimeSignature,
  getEffectiveKeySignature,
  getEffectiveTimeSignature,
  getMeasureExpectedTicks,
  getVoiceTimeForTicks,
  isCompoundMeter,
  isSameTimeSignature,
  pitchToVexKey,
} from '../core/schema';
import { findNextEvent, isTieContinuation } from '../core/validator';

export const SCORE_PAGE_WIDTH = 940;
export const SCORE_COMPACT_PAGE_WIDTH = 560;
const PAGE_MARGIN_X = 34;
const BASE_TOP_PADDING = 66;
const BASE_BOTTOM_PADDING = 54;
const CHORD_TOP_EXTRA = 24;
const SECTION_TOP_EXTRA = 22;
const LYRIC_BOTTOM_EXTRA = 30;
const STAFF_LINE_SPACING = 11;
const STAFF_HEIGHT = STAFF_LINE_SPACING * 4;
const PAGE_FOOTER_PADDING = 28;

const FIRST_MEASURE_EXTRA_WITH_TIME = 90;
const FIRST_MEASURE_EXTRA_NO_TIME = 48;
const INLINE_KEY_EXTRA = 38;
const INLINE_TIME_EXTRA = 32;

const SELECTED_COLOR = '#1d4ed8';
const SLUR_PENDING_COLOR = '#7c3aed';
const INK_COLOR = '#18181b';

export interface RenderOptions {
  selectedEventId?: string | null;
  slurPendingStartId?: string | null;
  dimmedEventId?: string | null;
  activeMeasureIndex?: number | null;
  showLyrics?: boolean;
  /** 화면 표시용 한 줄 마디 수 (기본 4, 스마트폰 2 선택 가능). A4 인쇄는 항상 4 고정. */
  measuresPerLine?: 2 | 4;
}

interface RenderedNoteRef {
  note: StaveNote;
  event: ScoreEvent;
  measureIndex: number;
  rowIndex: number;
}

const REPETITION_MAP: Record<Exclude<RepetitionMark, 'none'>, number> = {
  segno_left: Repetition.type.SEGNO_LEFT,
  segno_right: Repetition.type.SEGNO_RIGHT,
  coda_left: Repetition.type.CODA_LEFT,
  coda_right: Repetition.type.CODA_RIGHT,
  to_coda: Repetition.type.TO_CODA,
  dc: Repetition.type.DC,
  dc_al_coda: Repetition.type.DC_AL_CODA,
  dc_al_fine: Repetition.type.DC_AL_FINE,
  ds: Repetition.type.DS,
  ds_al_coda: Repetition.type.DS_AL_CODA,
  ds_al_fine: Repetition.type.DS_AL_FINE,
  fine: Repetition.type.FINE,
};

const VOLTA_MAP: Record<Exclude<VoltaEndingType, 'none'>, VoltaType> = {
  begin: VoltaType.BEGIN,
  mid: VoltaType.MID,
  end: VoltaType.END,
  begin_end: VoltaType.BEGIN_END,
};

function mapEndBarline(end: MeasureBarlineEnd | undefined, isLast: boolean): BarlineType {
  switch (end) {
    case 'double':
      return BarlineType.DOUBLE;
    case 'repeat_end':
      return BarlineType.REPEAT_END;
    case 'repeat_both':
      return BarlineType.REPEAT_BOTH;
    case 'end':
      return BarlineType.END;
    case 'single':
    default:
      return isLast ? BarlineType.END : BarlineType.SINGLE;
  }
}

function getRowColumnWidths(
  score: Score,
  rowIndex: number,
  totalRowWidth: number,
  perLine: number,
): number[] {
  const rowStart = rowIndex * perLine;
  const extras = Array.from({ length: perLine }, (_, col) => {
    const mIdx = rowStart + col;
    const measure = score.measures[mIdx];
    if (!measure) return 0;

    let extra = 0;
    const prevKey = mIdx > 0 ? getEffectiveKeySignature(score, mIdx - 1) : score.keySignature;
    const effKey = getEffectiveKeySignature(score, mIdx);
    const prevTs = mIdx > 0 ? getEffectiveTimeSignature(score, mIdx - 1) : score.timeSignature;
    const effTs = getEffectiveTimeSignature(score, mIdx);

    if (col === 0) {
      const needsTime = mIdx === 0 || !isSameTimeSignature(effTs, prevTs);
      extra += needsTime ? FIRST_MEASURE_EXTRA_WITH_TIME : FIRST_MEASURE_EXTRA_NO_TIME;
      if (effKey !== 'C') extra += 14;
    } else {
      if (measure.keySignature && effKey !== prevKey) extra += INLINE_KEY_EXTRA;
      if (measure.timeSignature && !isSameTimeSignature(effTs, prevTs)) extra += INLINE_TIME_EXTRA;
    }

    if (col === perLine - 1 && mIdx + 1 < score.measures.length) {
      const nextM = score.measures[mIdx + 1];
      if (nextM?.keySignature && getEffectiveKeySignature(score, mIdx + 1) !== effKey) {
        extra += 26;
      }
      if (
        nextM?.timeSignature &&
        !isSameTimeSignature(getEffectiveTimeSignature(score, mIdx + 1), effTs)
      ) {
        extra += 26;
      }
    }

    return extra;
  });

  const totalExtra = extras.reduce((sum, v) => sum + v, 0);
  const baseWidth = Math.max(80, (totalRowWidth - totalExtra) / perLine);
  return extras.map((extra) => baseWidth + extra);
}

function buildBeamGroups(ts: TimeSignature): Fraction[] {
  try {
    return Beam.getDefaultBeamGroups(formatTimeSignature(ts));
  } catch {
    if (isCompoundMeter(ts)) {
      return [new Fraction(3, 8)];
    }
    return [new Fraction(1, ts.denominator)];
  }
}

function applyMeasureModifiers(
  stave: Stave,
  score: Score,
  measure: Measure,
  measureIndex: number,
  colIndex: number,
  perLine: number,
): { effTs: TimeSignature; effKey: string } {
  const prevKey = measureIndex > 0 ? getEffectiveKeySignature(score, measureIndex - 1) : score.keySignature;
  const effKey = getEffectiveKeySignature(score, measureIndex);
  const prevTs = measureIndex > 0 ? getEffectiveTimeSignature(score, measureIndex - 1) : score.timeSignature;
  const effTs = getEffectiveTimeSignature(score, measureIndex);

  if (colIndex === 0) {
    stave.addClef('treble');
    if (measureIndex > 0 && effKey !== prevKey) {
      stave.addKeySignature(effKey, prevKey !== 'C' ? prevKey : undefined);
    } else if (effKey !== 'C') {
      stave.addKeySignature(effKey);
    }
    if (measureIndex === 0 || !isSameTimeSignature(effTs, prevTs)) {
      stave.addTimeSignature(formatTimeSignature(effTs));
    }
  } else {
    if (measure.keySignature && effKey !== prevKey) {
      stave.addKeySignature(effKey, prevKey !== 'C' ? prevKey : undefined);
    }
    if (measure.timeSignature && !isSameTimeSignature(effTs, prevTs)) {
      stave.addTimeSignature(formatTimeSignature(effTs));
    }
  }

  if (colIndex === perLine - 1 && measureIndex + 1 < score.measures.length) {
    const nextMeasure = score.measures[measureIndex + 1];
    const nextKey = getEffectiveKeySignature(score, measureIndex + 1);
    const nextTs = getEffectiveTimeSignature(score, measureIndex + 1);
    if (nextMeasure?.keySignature && nextKey !== effKey) {
      stave.setEndKeySignature(nextKey, effKey !== 'C' ? effKey : undefined);
    }
    if (nextMeasure?.timeSignature && !isSameTimeSignature(nextTs, effTs)) {
      stave.setEndTimeSignature(formatTimeSignature(nextTs));
    }
  }

  if (measure.barlineStart === 'repeat_begin') {
    stave.setBegBarType(BarlineType.REPEAT_BEGIN);
  }
  const isLast = measureIndex === score.measures.length - 1;
  stave.setEndBarType(mapEndBarline(measure.barlineEnd, isLast));

  if (measure.repetition && measure.repetition !== 'none') {
    stave.setRepetitionType(REPETITION_MAP[measure.repetition], 0);
  }

  if (measure.volta) {
    stave.setVoltaType(VOLTA_MAP[measure.volta.type], measure.volta.label, 0);
  }

  return { effTs, effKey };
}

interface RowVerticalPlan {
  staveY: number;
  hasChords: boolean;
  hasSection: boolean;
  hasRepOrVolta: boolean;
}

function planRows(
  score: Score,
  showLyrics: boolean,
  perLine: number,
): { plans: RowVerticalPlan[]; totalHeight: number } {
  const rowCount = Math.max(1, Math.ceil(score.measures.length / perLine));
  const plans: RowVerticalPlan[] = [];
  let cursorY = 0;

  for (let r = 0; r < rowCount; r++) {
    const slice = score.measures.slice(r * perLine, (r + 1) * perLine);
    const hasChords = slice.some((m) => m.chords.length > 0);
    const hasSection = slice.some((m) => Boolean(m.section));
    const hasRepOrVolta = slice.some(
      (m) => Boolean(m.volta) || (m.repetition !== undefined && m.repetition !== 'none'),
    );
    const topPad =
      BASE_TOP_PADDING +
      (hasChords || hasRepOrVolta ? CHORD_TOP_EXTRA : 0) +
      (hasSection ? SECTION_TOP_EXTRA : 0);
    const bottomPad = BASE_BOTTOM_PADDING + (showLyrics ? LYRIC_BOTTOM_EXTRA : 0);

    const staveY = cursorY + topPad;
    plans.push({ staveY, hasChords, hasSection, hasRepOrVolta });
    cursorY = staveY + STAFF_HEIGHT + bottomPad;
  }

  return { plans, totalHeight: Math.max(300, cursorY + PAGE_FOOTER_PADDING) };
}

export function renderScoreSvg(
  container: HTMLElement,
  score: Score,
  options: RenderOptions = {},
): ScoreLayout {
  container.innerHTML = '';

  const showLyrics = Boolean(options.showLyrics);
  const perLine = options.measuresPerLine ?? MEASURES_PER_LINE;
  const { plans: rowPlans, totalHeight: height } = planRows(score, showLyrics, perLine);
  const width = perLine === 2 ? SCORE_COMPACT_PAGE_WIDTH : SCORE_PAGE_WIDTH;
  const rowTotalWidth = width - PAGE_MARGIN_X * 2;
  const hasPickup = Boolean(score.pickupTicks && score.pickupTicks > 0);

  const renderer = new Renderer(container as HTMLDivElement, Renderer.Backends.SVG);
  renderer.resize(width, height);
  const context = renderer.getContext();

  const svg = container.querySelector('svg');
  if (svg) {
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('width', '100%');
    svg.removeAttribute('height');
    svg.style.display = 'block';
    svg.style.height = 'auto';
  }

  context.setFillStyle(INK_COLOR);
  context.setStrokeStyle(INK_COLOR);

  const measureLayouts: MeasureLayout[] = [];
  const noteRefById = new Map<string, RenderedNoteRef>();

  for (let i = 0; i < score.measures.length; i++) {
    const measure = score.measures[i]!;
    const rowIndex = Math.floor(i / perLine);
    const colIndex = i % perLine;
    const widths = getRowColumnWidths(score, rowIndex, rowTotalWidth, perLine);
    const rowPlan = rowPlans[rowIndex]!;

    let x = PAGE_MARGIN_X;
    for (let c = 0; c < colIndex; c++) {
      x += widths[c]!;
    }
    const staveWidth = widths[colIndex]!;
    const y = rowPlan.staveY;

    const stave = new Stave(x, y, staveWidth, {
      spacingBetweenLinesPx: STAFF_LINE_SPACING,
    });

    const { effTs } = applyMeasureModifiers(stave, score, measure, i, colIndex, perLine);
    stave.setContext(context).draw();

    const topLineY = stave.getYForLine(0);
    const bottomLineY = stave.getYForLine(4);
    const lineSpacing = stave.getSpacingBetweenLines();

    // 마디 번호 표시
    const isActiveMeasure = options.activeMeasureIndex === i;
    const measureLabel = hasPickup ? (i === 0 ? '못' : String(i)) : String(i + 1);
    context.save();
    if (isActiveMeasure) {
      context.setFillStyle('#dbeafe');
      context.fillRect(x + 1, topLineY - 21, 18, 13);
      context.setFillStyle('#1e3a8a');
    } else {
      context.setFillStyle('#52525b');
    }
    context.setFont('system-ui, -apple-system, sans-serif', 8, isActiveMeasure ? '700' : '600');
    context.fillText(measureLabel, x + 4, topLineY - 11);
    context.restore();

    const expectedTicks = getMeasureExpectedTicks(score, i);
    const voiceTime = getVoiceTimeForTicks(expectedTicks);
    const beamGroups = buildBeamGroups(effTs);

    const staveNotes: StaveNote[] = [];
    for (const ev of measure.events) {
      const isSelected = options.selectedEventId === ev.id;
      const isSlurStart = options.slurPendingStartId === ev.id;
      const isDimmed = options.dimmedEventId === ev.id;

      let note: StaveNote;
      if (ev.kind === 'rest') {
        note = new StaveNote({
          keys: ['b/4'],
          duration: `${ev.duration}r`,
          dots: ev.dots === 1 ? 1 : undefined,
          alignCenter: measure.events.length === 1,
          clef: 'treble',
        });
      } else {
        const pitch = ev.pitch ?? { step: 'C', octave: 4 };
        note = new StaveNote({
          keys: [pitchToVexKey(pitch)],
          duration: ev.duration,
          dots: ev.dots === 1 ? 1 : undefined,
          autoStem: true,
          clef: 'treble',
        });

        if (pitch.accidental) {
          note.addModifier(new Accidental(pitch.accidental), 0);
        }
      }

      if (ev.dots === 1) {
        Dot.buildAndAttach([note], { all: true });
      }

      if (isSlurStart) {
        note.setStyle({ fillStyle: SLUR_PENDING_COLOR, strokeStyle: SLUR_PENDING_COLOR });
        note.setStemStyle({ fillStyle: SLUR_PENDING_COLOR, strokeStyle: SLUR_PENDING_COLOR });
      } else if (isSelected) {
        note.setStyle({ fillStyle: SELECTED_COLOR, strokeStyle: SELECTED_COLOR });
        note.setStemStyle({ fillStyle: SELECTED_COLOR, strokeStyle: SELECTED_COLOR });
      } else if (isDimmed) {
        note.setStyle({ fillStyle: 'rgba(29, 78, 216, 0.25)', strokeStyle: 'rgba(29, 78, 216, 0.25)' });
        note.setStemStyle({ fillStyle: 'rgba(29, 78, 216, 0.25)', strokeStyle: 'rgba(29, 78, 216, 0.25)' });
      }

      staveNotes.push(note);
      noteRefById.set(ev.id, { note, event: ev, measureIndex: i, rowIndex });
    }

    const noteStartX = stave.getNoteStartX();
    const noteEndX = stave.getNoteEndX();

    if (staveNotes.length > 0) {
      const voice = new Voice({
        numBeats: voiceTime.numBeats,
        beatValue: voiceTime.beatValue,
      });
      voice.setMode(VoiceMode.SOFT);
      voice.addTickables(staveNotes);

      const beams = Beam.generateBeams(staveNotes, {
        groups: beamGroups,
        maintainStemDirections: false,
      });

      const justifyWidth = Math.max(36, noteEndX - noteStartX - 24);
      new Formatter().joinVoices([voice]).format([voice], justifyWidth);

      voice.draw(context, stave);

      for (const beam of beams) {
        beam.setContext(context).draw();
      }
    }

    const hits: NoteHitBox[] = [];
    let highestNoteY = topLineY;
    let lowestNoteY = bottomLineY;

    for (let eIdx = 0; eIdx < measure.events.length; eIdx++) {
      const ev = measure.events[eIdx]!;
      const sNote = staveNotes[eIdx]!;

      if (ev.kind === 'note' && ev.pitch) {
        const ys = sNote.getYs();
        const headBegin = sNote.getNoteHeadBeginX();
        const headEnd = sNote.getNoteHeadEndX();
        const headWidth = Math.max(10, headEnd - headBegin);
        const cx = headBegin + headWidth / 2;
        const cy = ys[0] ?? stave.getYForLine(2);

        highestNoteY = Math.min(highestNoteY, cy - (ev.pitch.accidental ? 14 : 6));
        lowestNoteY = Math.max(lowestNoteY, cy + 12);

        hits.push({
          eventId: ev.id,
          measureIndex: i,
          kind: 'note',
          startTick: ev.startTick,
          durationTicks: ev.durationTicks,
          x: cx,
          y: cy,
          left: cx - Math.max(9, headWidth * 0.6),
          right: cx + Math.max(9, headWidth * 0.6),
          top: cy - 8,
          bottom: cy + 8,
          diatonicIndex: diatonicIndex(ev.pitch.step, ev.pitch.octave),
        });
      } else {
        const rx = sNote.getAbsoluteX() + 6;
        const ry = stave.getYForLine(2);
        hits.push({
          eventId: ev.id,
          measureIndex: i,
          kind: 'rest',
          startTick: ev.startTick,
          durationTicks: ev.durationTicks,
          x: rx,
          y: ry,
          left: rx - 10,
          right: rx + 10,
          top: ry - 14,
          bottom: ry + 14,
        });
      }
    }

    const tempLayout: MeasureLayout = {
      measureIndex: i,
      rowIndex,
      colIndex,
      staveX: x,
      staveWidth,
      noteStartX,
      noteEndX,
      topLineY,
      lineSpacing,
      measureTicks: expectedTicks,
      notes: hits,
    };

    // 코드 심볼 렌더링 (임시표/높은 덧줄/볼타·반복기호와 겹치지 않도록 최소 여백 확보)
    const repOffset = rowPlan.hasRepOrVolta ? 16 : 0;
    const chordY = Math.min(topLineY - 26 - repOffset, highestNoteY - 20);
    tempLayout.chordY = chordY;

    if (measure.chords.length > 0) {
      tempLayout.chordBoxes = [];
      const isEmptyWholeRestMeasure =
        measure.events.length === 1 && measure.events[0]?.kind === 'rest';
      context.save();
      context.setFillStyle('#0f172a');
      context.setFont('system-ui, -apple-system, sans-serif', 11, '700');
      for (const chord of measure.chords) {
        const alignedHit = isEmptyWholeRestMeasure
          ? undefined
          : hits.find((h) => h.startTick === chord.tick);
        const cx = alignedHit ? alignedHit.x - 6 : tickToX(chord.tick, tempLayout) - 4;
        const clampedX = Math.max(noteStartX - 2, Math.min(noteEndX - 18, cx));
        context.fillText(chord.symbol, clampedX, chordY);
        const boxW = Math.max(24, chord.symbol.length * 8.5 + 8);
        tempLayout.chordBoxes.push({
          tick: chord.tick,
          symbol: chord.symbol,
          left: clampedX - 4,
          right: clampedX + boxW,
          top: chordY - 14,
          bottom: chordY + 5,
        });
      }
      context.restore();
    }

    // 섹션 라벨 렌더링 (마디 상단 좌측 박스 배지)
    if (measure.section) {
      const text = measure.section;
      const boxW = Math.max(42, text.length * 8 + 14);
      const boxH = 18;
      const boxX = x + 2;
      const boxY = Math.min(chordY - 24, topLineY - 46 - repOffset);
      tempLayout.sectionBox = { left: boxX, right: boxX + boxW, top: boxY, bottom: boxY + boxH };

      context.save();
      context.setFillStyle('#f1f5f9');
      context.setStrokeStyle('#64748b');
      context.setLineWidth(1);
      context.fillRect(boxX, boxY, boxW, boxH);
      context.beginPath();
      context.rect(boxX, boxY, boxW, boxH);
      context.stroke();
      context.setFillStyle('#0f172a');
      context.setFont('system-ui, -apple-system, sans-serif', 9, '700');
      context.fillText(text, boxX + 6, boxY + 12.5);
      context.restore();
    }

    // 가사 렌더링 (토글 ON 시, 쉼표 및 붙임줄 뒷음 제외)
    if (showLyrics) {
      const lyricY = Math.max(bottomLineY + 26, lowestNoteY + 18);
      tempLayout.lyricY = lyricY;
      context.save();
      context.setFillStyle('#1e293b');
      context.setFont('system-ui, -apple-system, sans-serif', 9.5, '500');
      for (let eIdx = 0; eIdx < measure.events.length; eIdx++) {
        const ev = measure.events[eIdx]!;
        if (ev.kind !== 'note' || !ev.lyric) continue;
        if (isTieContinuation(score, i, eIdx)) continue;
        const hit = hits[eIdx];
        if (!hit) continue;
        const approxHalfW = ev.lyric.length * 4.5;
        context.fillText(ev.lyric, Math.max(x + 4, hit.x - approxHalfW), lyricY);
      }
      context.restore();
    }

    measureLayouts.push(tempLayout);
  }

  // 붙임줄(StaveTie) 패스
  for (let m = 0; m < score.measures.length; m++) {
    const measure = score.measures[m]!;
    for (let eIdx = 0; eIdx < measure.events.length; eIdx++) {
      const ev = measure.events[eIdx]!;
      if (!ev.tieToNext || ev.kind !== 'note') continue;

      const next = findNextEvent(score.measures, m, eIdx);
      if (!next || next.event.kind !== 'note') continue;

      const firstRef = noteRefById.get(ev.id);
      const lastRef = noteRefById.get(next.event.id);
      if (!firstRef || !lastRef) continue;

      if (firstRef.rowIndex === lastRef.rowIndex) {
        new StaveTie({
          firstNote: firstRef.note,
          lastNote: lastRef.note,
          firstIndexes: [0],
          lastIndexes: [0],
        })
          .setContext(context)
          .draw();
      } else {
        new StaveTie({
          firstNote: firstRef.note,
          lastNote: null,
          firstIndexes: [0],
        })
          .setContext(context)
          .draw();
        new StaveTie({
          firstNote: null,
          lastNote: lastRef.note,
          lastIndexes: [0],
        })
          .setContext(context)
          .draw();
      }
    }
  }

  // 이음줄(Curve) 패스
  for (const slur of score.slurs) {
    const startRef = noteRefById.get(slur.startEventId);
    const endRef = noteRefById.get(slur.endEventId);
    if (!startRef || !endRef) continue;

    if (startRef.rowIndex === endRef.rowIndex) {
      new Curve(startRef.note, endRef.note, {
        position: CurvePosition.NEAR_HEAD,
        positionEnd: CurvePosition.NEAR_HEAD,
        cps: [
          { x: 0, y: 18 },
          { x: 0, y: 18 },
        ],
        thickness: 2,
      })
        .setContext(context)
        .draw();
    } else {
      new Curve(startRef.note, undefined, {
        position: CurvePosition.NEAR_HEAD,
        cps: [
          { x: 0, y: 16 },
          { x: 0, y: 16 },
        ],
        thickness: 2,
      })
        .setContext(context)
        .draw();
      new Curve(undefined, endRef.note, {
        positionEnd: CurvePosition.NEAR_HEAD,
        cps: [
          { x: 0, y: 16 },
          { x: 0, y: 16 },
        ],
        thickness: 2,
      })
        .setContext(context)
        .draw();
    }
  }

  return {
    width,
    height,
    measures: measureLayouts,
  };
}
