import { describe, expect, it } from 'vitest';
import {
  type MeasureLayout,
  type ScoreLayout,
  clientToSvgPoint,
  diatonicIndexToY,
  findMeasureAtPoint,
  getDefaultSnapTicks,
  hitTestNote,
  mapPointToTarget,
  tickToX,
  xToTick,
  yToPitch,
} from '../src/core/coordMap';
import { diatonicIndex } from '../src/core/schema';

function makeSampleLayout(): ScoreLayout {
  const m0: MeasureLayout = {
    measureIndex: 0,
    rowIndex: 0,
    colIndex: 0,
    staveX: 34,
    staveWidth: 280,
    noteStartX: 110,
    noteEndX: 300,
    topLineY: 80,
    lineSpacing: 10,
    measureTicks: 192,
    notes: [
      {
        eventId: 'note-1',
        measureIndex: 0,
        kind: 'note',
        startTick: 0,
        durationTicks: 48,
        x: 130,
        y: diatonicIndexToY(diatonicIndex('C', 4), 80, 10),
        left: 121,
        right: 139,
        top: 122,
        bottom: 138,
        diatonicIndex: diatonicIndex('C', 4),
      },
    ],
  };

  const m1: MeasureLayout = {
    measureIndex: 1,
    rowIndex: 0,
    colIndex: 1,
    staveX: 314,
    staveWidth: 200,
    noteStartX: 324,
    noteEndX: 504,
    topLineY: 80,
    lineSpacing: 10,
    measureTicks: 192,
    notes: [],
  };

  return { width: 940, height: 350, measures: [m0, m1] };
}

describe('coordMap (pure SVG inverse mapping, 192-tick)', () => {
  it('converts viewport coordinates to SVG viewBox coordinates with scaling', () => {
    const pt = clientToSvgPoint(250, 125, { left: 50, top: 25, width: 470, height: 175 }, 940, 350);
    expect(pt).toEqual({ x: 400, y: 200 });
  });

  it('selects appropriate snap grids for quarter through dotted 32nd notes', () => {
    expect(getDefaultSnapTicks(192)).toBe(48);
    expect(getDefaultSnapTicks(48)).toBe(48);
    expect(getDefaultSnapTicks(24)).toBe(24);
    expect(getDefaultSnapTicks(12)).toBe(12);
    expect(getDefaultSnapTicks(6)).toBe(6);
    expect(getDefaultSnapTicks(9)).toBe(3);
  });

  it('maps staff line and space Y coordinates accurately to treble pitches', () => {
    const topLineY = 80;
    const spacing = 10;
    expect(yToPitch(80, topLineY, spacing)).toMatchObject({ step: 'F', octave: 5, y: 80 });
    expect(yToPitch(100, topLineY, spacing)).toMatchObject({ step: 'B', octave: 4, y: 100 });
    expect(yToPitch(120, topLineY, spacing)).toMatchObject({ step: 'E', octave: 4, y: 120 });
    expect(yToPitch(130, topLineY, spacing)).toMatchObject({ step: 'C', octave: 4, y: 130 });
    expect(yToPitch(75, topLineY, spacing)).toMatchObject({ step: 'G', octave: 5, y: 75 });
  });

  it('clamps extreme Y coordinates within safe treble editing range', () => {
    expect(yToPitch(-200, 80, 10)).toMatchObject({ step: 'A', octave: 6 });
    expect(yToPitch(400, 80, 10)).toMatchObject({ step: 'G', octave: 3 });
  });

  it('round-trips tickToX and xToTick on 192-tick beat grid', () => {
    const layout = makeSampleLayout();
    const m1 = layout.measures[1]!;
    for (const beatTick of [0, 48, 96, 144]) {
      const x = tickToX(beatTick, m1);
      expect(xToTick(x, m1, 48, 48)).toBe(beatTick);
    }
  });

  it('detects existing note hits before falling back to empty insert', () => {
    const layout = makeSampleLayout();
    expect(hitTestNote(132, 128, layout)?.eventId).toBe('note-1');

    const noteTarget = mapPointToTarget(132, 128, layout, { durationTicks: 48 });
    expect(noteTarget.type).toBe('note');
    if (noteTarget.type === 'note') {
      expect(noteTarget.hit.eventId).toBe('note-1');
    }
  });

  it('reports overflow and outside targets accurately', () => {
    const layout = makeSampleLayout();
    const m1 = layout.measures[1]!;
    const xBeat4 = tickToX(144, m1);
    const overflowTarget = mapPointToTarget(xBeat4, 100, layout, { durationTicks: 96 });
    expect(overflowTarget.type).toBe('insert');
    if (overflowTarget.type === 'insert') {
      expect(overflowTarget.measureIndex).toBe(1);
      expect(overflowTarget.tick).toBe(144);
      expect(overflowTarget.overflows).toBe(true);
      expect(overflowTarget.remainingTicks).toBe(48);
    }

    expect(findMeasureAtPoint(10, 10, layout)).toBeNull();
    expect(mapPointToTarget(10, 10, layout, { durationTicks: 48 }).type).toBe('outside');
  });

  it('normalizes client coordinates identically across zoom levels 0.75, 1.0, and 1.5', () => {
    const viewBoxWidth = 940;
    const viewBoxHeight = 400;
    const targetSvgX = 470;
    const targetSvgY = 200;
    const originLeft = 60;
    const originTop = 80;

    for (const zoom of [0.75, 1.0, 1.5]) {
      const renderedWidth = viewBoxWidth * zoom;
      const renderedHeight = viewBoxHeight * zoom;
      const clientX = originLeft + targetSvgX * zoom;
      const clientY = originTop + targetSvgY * zoom;

      const pt = clientToSvgPoint(
        clientX,
        clientY,
        { left: originLeft, top: originTop, width: renderedWidth, height: renderedHeight },
        viewBoxWidth,
        viewBoxHeight,
      );
      expect(pt.x).toBeCloseTo(targetSvgX, 6);
      expect(pt.y).toBeCloseTo(targetSvgY, 6);
    }

    // ViewBox offset slicing support (minX/minY)
    const sliced = clientToSvgPoint(110, 180, { left: 10, top: 80, width: 200, height: 200 }, 940, 200, 0, 120);
    expect(sliced.x).toBeCloseTo(470, 6);
    expect(sliced.y).toBeCloseTo(220, 6);
  });
});
