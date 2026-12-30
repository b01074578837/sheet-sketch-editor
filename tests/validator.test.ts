import { describe, expect, it } from 'vitest';
import { createEmptyScore, type Measure } from '../src/core/schema';
import {
  addSystemRow,
  changeBpm,
  changeTimeSignature,
  changeTitle,
  clearMeasureEvents,
  copyMeasureEvents,
  deleteEventById,
  moveNotePitch,
  normalizeMeasure,
  pasteMeasureEvents,
  placeEventAtTick,
  removeLastSystemRow,
  setMeasureBarline,
  setMeasureKeySignature,
  setMeasureRepetition,
  setMeasureTimeSignature,
  setMeasureVolta,
  setNoteAccidental,
  setPickupTicks,
  toggleNoteTie,
  toggleSlurSpan,
  validateMeasure,
  validateScore,
} from '../src/core/validator';

describe('validator and safe edit operations (192-tick)', () => {
  it('validates a freshly created empty score with zero errors and warnings', () => {
    const score = createEmptyScore();
    const res = validateScore(score);
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
  });

  it('validates and updates score title with empty/length guards', () => {
    const score = createEmptyScore();
    expect(changeTitle(score, '   ').ok).toBe(false);
    expect(changeTitle(score, '가'.repeat(81)).ok).toBe(false);
    const updated = changeTitle(score, '  봄날 스케치  ');
    expect(updated.ok).toBe(true);
    expect(updated.score.title).toBe('봄날 스케치');
  });

  it('detects measure underflow and fills remaining ticks with beat-aligned rests', () => {
    const ts = { numerator: 4, denominator: 4 as const };
    const measure: Measure = {
      index: 0,
      section: null,
      chords: [],
      events: [
        {
          id: 'n1',
          kind: 'note',
          startTick: 0,
          durationTicks: 48,
          duration: 'q',
          dots: 0,
          pitch: { step: 'C', octave: 4 },
        },
      ],
    };

    const check = validateMeasure(measure, ts);
    expect(check.valid).toBe(true);
    expect(check.remainingTicks).toBe(144);
    expect(check.warnings[0]?.code).toBe('MEASURE_UNDERFLOW');

    const normalized = normalizeMeasure(measure, ts);
    expect(normalized.ok).toBe(true);
    expect(normalized.autoFilledTicks).toBe(144);
    expect(normalized.measure.events.map((e) => [e.kind, e.startTick, e.durationTicks])).toEqual([
      ['note', 0, 48],
      ['rest', 48, 48],
      ['rest', 96, 96],
    ]);
  });

  it('blocks measure overflow without dropping events', () => {
    const ts = { numerator: 4, denominator: 4 as const };
    const measure: Measure = {
      index: 0,
      section: null,
      chords: [],
      events: [
        {
          id: 'n1',
          kind: 'note',
          startTick: 0,
          durationTicks: 96,
          duration: 'h',
          dots: 0,
          pitch: { step: 'C', octave: 4 },
        },
        {
          id: 'n2',
          kind: 'note',
          startTick: 96,
          durationTicks: 96,
          duration: 'h',
          dots: 0,
          pitch: { step: 'E', octave: 4 },
        },
        {
          id: 'n3',
          kind: 'note',
          startTick: 192,
          durationTicks: 48,
          duration: 'q',
          dots: 0,
          pitch: { step: 'G', octave: 4 },
        },
      ],
    };

    const normalized = normalizeMeasure(measure, ts);
    expect(normalized.ok).toBe(false);
    expect(normalized.errors[0]?.code).toBe('MEASURE_OVERFLOW');
    expect(normalized.measure.events).toHaveLength(3);
  });

  it('places 32nd and dotted 32nd notes cleanly and auto-fills 3-tick 64th remainder', () => {
    let score = createEmptyScore();
    const r32 = placeEventAtTick(score, 0, 0, {
      kind: 'note',
      duration: '32',
      dots: 0,
      pitch: { step: 'E', octave: 5 },
    });
    expect(r32.ok).toBe(true);
    score = r32.score;
    expect(score.measures[0]?.events.reduce((s, e) => s + e.durationTicks, 0)).toBe(192);

    const r32d = placeEventAtTick(score, 1, 0, {
      kind: 'note',
      duration: '32',
      dots: 1,
      pitch: { step: 'G', octave: 5 },
    });
    expect(r32d.ok).toBe(true);
    expect(r32d.score.measures[1]?.events[0]?.durationTicks).toBe(9);
    expect(r32d.score.measures[1]?.events[1]?.duration).toBe('64');
    expect(r32d.score.measures[1]?.events[1]?.durationTicks).toBe(3);
    expect(validateScore(r32d.score).valid).toBe(true);
  });

  it('blocks overflow and overlapping notes', () => {
    let score = createEmptyScore();
    const r1 = placeEventAtTick(score, 0, 0, {
      kind: 'note',
      duration: 'q',
      dots: 0,
      pitch: { step: 'C', octave: 4 },
    });
    expect(r1.ok).toBe(true);
    score = r1.score;

    const overflowRes = placeEventAtTick(score, 0, 144, {
      kind: 'note',
      duration: 'h',
      dots: 0,
      pitch: { step: 'G', octave: 4 },
    });
    expect(overflowRes.ok).toBe(false);
    expect(overflowRes.error?.code).toBe('MEASURE_OVERFLOW');

    const overlapRes = placeEventAtTick(score, 0, 0, {
      kind: 'note',
      duration: 'q',
      dots: 0,
      pitch: { step: 'D', octave: 4 },
    });
    expect(overlapRes.ok).toBe(false);
    expect(overlapRes.error?.code).toBe('EVENT_OVERLAP');
  });

  it('deletes a note and coalesces rests back to a whole rest', () => {
    const score0 = createEmptyScore();
    const r1 = placeEventAtTick(score0, 0, 48, {
      kind: 'note',
      duration: 'q',
      dots: 0,
      pitch: { step: 'E', octave: 4 },
    });
    const noteId = r1.selectedEventId!;

    const deleted = deleteEventById(r1.score, 0, noteId);
    expect(deleted.ok).toBe(true);
    expect(deleted.score.measures[0]?.events).toHaveLength(1);
    expect(deleted.score.measures[0]?.events[0]?.duration).toBe('w');
    expect(deleted.score.measures[0]?.events[0]?.durationTicks).toBe(192);
  });

  it('supports ties across identical pitches and clears them on mismatch', () => {
    let score = createEmptyScore();
    const first = placeEventAtTick(score, 0, 144, {
      kind: 'note',
      duration: 'q',
      dots: 0,
      pitch: { step: 'G', octave: 4 },
    });
    score = first.score;
    const firstId = first.selectedEventId!;

    expect(toggleNoteTie(score, 0, firstId).ok).toBe(false);

    const second = placeEventAtTick(score, 1, 0, {
      kind: 'note',
      duration: 'q',
      dots: 0,
      pitch: { step: 'G', octave: 4 },
    });
    score = second.score;
    const secondId = second.selectedEventId!;

    const tied = toggleNoteTie(score, 0, firstId);
    expect(tied.ok).toBe(true);
    expect(tied.score.measures[0]?.events.find((e) => e.id === firstId)?.tieToNext).toBe(true);

    const accChanged = setNoteAccidental(tied.score, 1, secondId, '#');
    expect(accChanged.score.measures[0]?.events.find((e) => e.id === firstId)?.tieToNext).toBeUndefined();

    const accCleared = setNoteAccidental(accChanged.score, 1, secondId, undefined);
    const retied = toggleNoteTie(accCleared.score, 0, firstId);
    const moved = moveNotePitch(retied.score, 1, secondId, { step: 'A', octave: 4 });
    expect(moved.score.measures[0]?.events.find((e) => e.id === firstId)?.tieToNext).toBeUndefined();
  });

  it('supports phrase slurs across different pitches & measures, toggles off, and cleans up on delete', () => {
    let score = createEmptyScore();
    const n1 = placeEventAtTick(score, 0, 0, {
      kind: 'note',
      duration: 'q',
      dots: 0,
      pitch: { step: 'C', octave: 4 },
    });
    score = n1.score;
    const n2 = placeEventAtTick(score, 0, 48, {
      kind: 'note',
      duration: 'q',
      dots: 0,
      pitch: { step: 'E', octave: 4 },
    });
    score = n2.score;
    const n3 = placeEventAtTick(score, 1, 0, {
      kind: 'note',
      duration: 'q',
      dots: 0,
      pitch: { step: 'G', octave: 4 },
    });
    score = n3.score;

    // Same note rejected
    expect(toggleSlurSpan(score, n1.selectedEventId!, n1.selectedEventId!).ok).toBe(false);

    // Reverse click order normalizes chronologically
    const slurred = toggleSlurSpan(score, n3.selectedEventId!, n1.selectedEventId!);
    expect(slurred.ok).toBe(true);
    expect(slurred.score.slurs).toHaveLength(1);
    expect(slurred.score.slurs[0]?.startEventId).toBe(n1.selectedEventId);
    expect(slurred.score.slurs[0]?.endEventId).toBe(n3.selectedEventId);

    // Moving pitch preserves slur (unlike tie!)
    const moved = moveNotePitch(slurred.score, 1, n3.selectedEventId!, { step: 'B', octave: 4 });
    expect(moved.score.slurs).toHaveLength(1);

    // Calling toggle with same pair removes slur
    const unslurred = toggleSlurSpan(moved.score, n1.selectedEventId!, n3.selectedEventId!);
    expect(unslurred.score.slurs).toHaveLength(0);

    // Deleting an endpoint removes slur automatically
    const deleted = deleteEventById(moved.score, 1, n3.selectedEventId!);
    expect(deleted.score.slurs).toHaveLength(0);
  });

  it('guards custom time signature change on overflow and accepts odd meters like 7/4 and 12/8', () => {
    const score0 = createEmptyScore();
    const placed = placeEventAtTick(score0, 0, 144, {
      kind: 'note',
      duration: 'q',
      dots: 0,
      pitch: { step: 'C', octave: 5 },
    });
    // 3/4 = 144 ticks; note ends at 192 -> blocked
    const blocked = changeTimeSignature(placed.score, { numerator: 3, denominator: 4 });
    expect(blocked.ok).toBe(false);
    expect(blocked.error?.code).toBe('MEASURE_OVERFLOW');

    // 7/4 = 336 ticks -> allowed
    const m74 = changeTimeSignature(placed.score, { numerator: 7, denominator: 4 });
    expect(m74.ok).toBe(true);
    expect(m74.score.measures[0]?.events.reduce((s, e) => s + e.durationTicks, 0)).toBe(336);

    // 12/8 = 288 ticks -> allowed
    const m128 = changeTimeSignature(m74.score, { numerator: 12, denominator: 8 });
    expect(m128.ok).toBe(true);
    expect(m128.score.measures[0]?.events.reduce((s, e) => s + e.durationTicks, 0)).toBe(288);
  });

  it('validates BPM range and system row add/remove bounds', () => {
    const score = createEmptyScore({ measureCount: 4 });
    expect(changeBpm(score, 20).ok).toBe(false);
    expect(changeBpm(score, 120.5).ok).toBe(false);
    expect(changeBpm(score, 140).ok).toBe(true);

    expect(removeLastSystemRow(score).ok).toBe(false);
    const added = addSystemRow(score);
    expect(added.ok).toBe(true);
    expect(added.score.measures).toHaveLength(8);
    expect(removeLastSystemRow(added.score).score.measures).toHaveLength(4);
  });

  it('supports mid-score key & time signature changes with propagation and tie cleanup', () => {
    let score = createEmptyScore();
    // Place F4 in measure 1 (tick 144) and F4 in measure 2 (tick 0), tie them in C major
    const n1 = placeEventAtTick(score, 0, 144, {
      kind: 'note',
      duration: 'q',
      dots: 0,
      pitch: { step: 'F', octave: 4 },
    });
    const n2 = placeEventAtTick(n1.score, 1, 0, {
      kind: 'note',
      duration: 'q',
      dots: 0,
      pitch: { step: 'F', octave: 4 },
    });
    const tied = toggleNoteTie(n2.score, 0, n1.selectedEventId!);
    expect(tied.ok).toBe(true);
    score = tied.score;

    // Key change to G at measure 2 turns F4 -> F#4, breaking cross-measure tie!
    const keyChg = setMeasureKeySignature(score, 1, 'G');
    expect(keyChg.ok).toBe(true);
    expect(keyChg.score.measures[0]?.events.find((e) => e.id === n1.selectedEventId)?.tieToNext).toBeUndefined();
    expect(validateScore(keyChg.score).valid).toBe(true);

    // Mid-score time change to 3/4 at measure 5 (index 4) propagates cleanly
    const timeChg = setMeasureTimeSignature(keyChg.score, 4, { numerator: 3, denominator: 4 });
    expect(timeChg.ok).toBe(true);
    expect(timeChg.score.measures[4]?.events.reduce((s, e) => s + e.durationTicks, 0)).toBe(144);
    expect(timeChg.score.measures[7]?.events.reduce((s, e) => s + e.durationTicks, 0)).toBe(144);
    expect(timeChg.score.measures[3]?.events.reduce((s, e) => s + e.durationTicks, 0)).toBe(192);
    expect(validateScore(timeChg.score).valid).toBe(true);
  });

  it('supports pickup measure (anacrusis) and blocks overflow on shortening', () => {
    let score = createEmptyScore();
    const p1 = setPickupTicks(score, 48); // 1-beat pickup
    expect(p1.ok).toBe(true);
    score = p1.score;
    expect(score.pickupTicks).toBe(48);
    expect(score.measures[0]?.events[0]?.durationTicks).toBe(48);
    expect(validateScore(score).valid).toBe(true);

    // Placing quarter at tick 0 fills the pickup measure completely
    const placed = placeEventAtTick(score, 0, 0, {
      kind: 'note',
      duration: 'q',
      dots: 0,
      pitch: { step: 'G', octave: 4 },
    });
    expect(placed.ok).toBe(true);

    // Placing another note overflows pickup
    expect(
      placeEventAtTick(placed.score, 0, 48, {
        kind: 'note',
        duration: 'q',
        dots: 0,
        pitch: { step: 'A', octave: 4 },
      }).ok,
    ).toBe(false);

    // Shortening pickup to 24 ticks is blocked because note ends at 48
    expect(setPickupTicks(placed.score, 24).ok).toBe(false);

    // Clearing pickup restores 192-tick measure 0
    const cleared = setPickupTicks(placed.score, undefined);
    expect(cleared.ok).toBe(true);
    expect(cleared.score.measures[0]?.events.reduce((s, e) => s + e.durationTicks, 0)).toBe(192);
  });

  it('supports repeat barlines, repetition marks, and volta endings', () => {
    let score = createEmptyScore();
    score = setMeasureBarline(score, 0, 'start', 'repeat_begin').score;
    score = setMeasureBarline(score, 3, 'end', 'repeat_end').score;
    score = setMeasureRepetition(score, 1, 'segno_left').score;
    score = setMeasureRepetition(score, 7, 'ds_al_coda').score;
    score = setMeasureVolta(score, 2, { type: 'begin_end', label: '1.' }).score;
    expect(score.measures[0]?.barlineStart).toBe('repeat_begin');
    expect(score.measures[3]?.barlineEnd).toBe('repeat_end');
    expect(score.measures[1]?.repetition).toBe('segno_left');
    expect(score.measures[7]?.repetition).toBe('ds_al_coda');
    expect(score.measures[2]?.volta).toEqual({ type: 'begin_end', label: '1.' });
    expect(validateScore(score).valid).toBe(true);
  });

  it('copies, pastes with fresh IDs, guards overflow, and clears measures', () => {
    let score = createEmptyScore();
    const n1 = placeEventAtTick(score, 0, 0, {
      kind: 'note',
      duration: 'q',
      dots: 0,
      pitch: { step: 'C', octave: 4 },
    });
    const n2 = placeEventAtTick(n1.score, 0, 144, {
      kind: 'note',
      duration: 'q',
      dots: 0,
      pitch: { step: 'G', octave: 4 },
    });
    score = n2.score;

    const clip = copyMeasureEvents(score, 0)!;
    const pasted = pasteMeasureEvents(score, 2, clip);
    expect(pasted.ok).toBe(true);
    const m0Ids = new Set(pasted.score.measures[0]!.events.map((e) => e.id));
    const m2Ids = pasted.score.measures[2]!.events.map((e) => e.id);
    expect(m2Ids.some((id) => m0Ids.has(id))).toBe(false);
    expect(pasted.score.measures[2]?.events.filter((e) => e.kind === 'note')).toHaveLength(2);

    // Pasting into a shorter 3/4 measure overflows (note ends at 192 > 144) -> blocked!
    const shorter = setMeasureTimeSignature(pasted.score, 4, { numerator: 3, denominator: 4 }).score;
    expect(pasteMeasureEvents(shorter, 4, clip).ok).toBe(false);

    // Clear measure restores whole rest
    const cleared = clearMeasureEvents(pasted.score, 2);
    expect(cleared.ok).toBe(true);
    expect(cleared.score.measures[2]?.events).toHaveLength(1);
    expect(cleared.score.measures[2]?.events[0]?.duration).toBe('w');
  });
});
