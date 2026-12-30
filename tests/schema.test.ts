import { describe, expect, it } from 'vitest';
import {
  TICKS_PER_QUARTER,
  TICKS_PER_WHOLE,
  createEmptyScore,
  decomposeTicksIntoRests,
  diatonicIndex,
  durationToTicks,
  effectiveAccidental,
  fromDiatonicIndex,
  getBeatTicks,
  getEffectiveKeySignature,
  getEffectiveTimeSignature,
  getMeasureExpectedTicks,
  getMeasureTicks,
  getPickupPresetOptions,
  getVoiceTimeForTicks,
  isSameSoundingPitch,
  parseTimeSignatureInput,
  pitchToVexKey,
  ticksToDurationSpec,
} from '../src/core/schema';

describe('schema (192-tick integer model)', () => {
  it('uses quarter note = 48 ticks and whole note = 192 ticks, supporting 32nd & dotted 32nd', () => {
    expect(TICKS_PER_QUARTER).toBe(48);
    expect(TICKS_PER_WHOLE).toBe(192);
    expect(durationToTicks('w')).toBe(192);
    expect(durationToTicks('h', 1)).toBe(144);
    expect(durationToTicks('h')).toBe(96);
    expect(durationToTicks('q', 1)).toBe(72);
    expect(durationToTicks('q')).toBe(48);
    expect(durationToTicks('8', 1)).toBe(36);
    expect(durationToTicks('8')).toBe(24);
    expect(durationToTicks('16', 1)).toBe(18);
    expect(durationToTicks('16')).toBe(12);
    expect(durationToTicks('32', 1)).toBe(9);
    expect(durationToTicks('32')).toBe(6);
    expect(durationToTicks('64')).toBe(3);
  });

  it('rejects dotted 64th note because 4.5 ticks is non-integer', () => {
    expect(() => durationToTicks('64', 1)).toThrow(/정수 틱/);
  });

  it('parses custom time signatures strictly within 1..32 / {1,2,4,8,16,32}', () => {
    expect(parseTimeSignatureInput('7/4')).toEqual({
      ok: true,
      value: { numerator: 7, denominator: 4 },
    });
    expect(parseTimeSignatureInput(' 12 / 8 ')).toEqual({
      ok: true,
      value: { numerator: 12, denominator: 8 },
    });
    expect(parseTimeSignatureInput('15/16')).toEqual({
      ok: true,
      value: { numerator: 15, denominator: 16 },
    });
    expect(parseTimeSignatureInput('7/32')).toEqual({
      ok: true,
      value: { numerator: 7, denominator: 32 },
    });
    expect(parseTimeSignatureInput('0/4').ok).toBe(false);
    expect(parseTimeSignatureInput('33/4').ok).toBe(false);
    expect(parseTimeSignatureInput('5/6').ok).toBe(false);
    expect(parseTimeSignatureInput('2/4+3/8').ok).toBe(false);
    expect(parseTimeSignatureInput('abc').ok).toBe(false);
  });

  it('computes measure and beat ticks accurately across standard and odd meters', () => {
    expect(getMeasureTicks({ numerator: 4, denominator: 4 })).toBe(192);
    expect(getMeasureTicks({ numerator: 3, denominator: 4 })).toBe(144);
    expect(getMeasureTicks({ numerator: 2, denominator: 4 })).toBe(96);
    expect(getMeasureTicks({ numerator: 5, denominator: 4 })).toBe(240);
    expect(getMeasureTicks({ numerator: 7, denominator: 4 })).toBe(336);
    expect(getMeasureTicks({ numerator: 6, denominator: 8 })).toBe(144);
    expect(getMeasureTicks({ numerator: 12, denominator: 8 })).toBe(288);
    expect(getMeasureTicks({ numerator: 15, denominator: 16 })).toBe(180);
    expect(getMeasureTicks({ numerator: 7, denominator: 32 })).toBe(42);

    expect(getBeatTicks({ numerator: 4, denominator: 4 })).toBe(48);
    expect(getBeatTicks({ numerator: 12, denominator: 8 })).toBe(72);
    expect(getBeatTicks({ numerator: 7, denominator: 32 })).toBe(6);
  });

  it('maps ticks back to single duration specs when exact', () => {
    expect(ticksToDurationSpec(192)).toEqual({ duration: 'w', dots: 0 });
    expect(ticksToDurationSpec(144)).toEqual({ duration: 'h', dots: 1 });
    expect(ticksToDurationSpec(72)).toEqual({ duration: 'q', dots: 1 });
    expect(ticksToDurationSpec(18)).toEqual({ duration: '16', dots: 1 });
    expect(ticksToDurationSpec(9)).toEqual({ duration: '32', dots: 1 });
    expect(ticksToDurationSpec(6)).toEqual({ duration: '32', dots: 0 });
    expect(ticksToDurationSpec(3)).toEqual({ duration: '64', dots: 0 });
    expect(ticksToDurationSpec(15)).toBeNull();
  });

  it('decomposes remaining ticks into beat-aligned rests including 64th fallback after dotted 32nd', () => {
    const ts44 = { numerator: 4, denominator: 4 as const };
    expect(decomposeTicksIntoRests(0, 192, ts44)).toEqual([
      { duration: 'w', dots: 0, durationTicks: 192 },
    ]);
    // After beat 1 quarter note (48) -> q rest (48) + h rest (96)
    expect(decomposeTicksIntoRests(48, 144, ts44)).toEqual([
      { duration: 'q', dots: 0, durationTicks: 48 },
      { duration: 'h', dots: 0, durationTicks: 96 },
    ]);
    // After dotted 32nd (9 ticks) -> 64 rest (3) + 16 rest (12) + 8 rest (24) = 39 ticks to beat 2
    expect(decomposeTicksIntoRests(9, 39, ts44)).toEqual([
      { duration: '64', dots: 0, durationTicks: 3 },
      { duration: '16', dots: 0, durationTicks: 12 },
      { duration: '8', dots: 0, durationTicks: 24 },
    ]);

    const ts128 = { numerator: 12, denominator: 8 as const };
    const rests128 = decomposeTicksIntoRests(0, 288, ts128);
    expect(rests128.reduce((s, r) => s + r.durationTicks, 0)).toBe(288);
    expect(rests128).toEqual([
      { duration: 'h', dots: 1, durationTicks: 144 },
      { duration: 'h', dots: 1, durationTicks: 144 },
    ]);
  });

  it('rejects non-3-divisible rest lengths', () => {
    expect(() => decomposeTicksIntoRests(0, 5, { numerator: 4, denominator: 4 })).toThrow();
  });

  it('converts diatonic indices and VexFlow pitch keys losslessly', () => {
    expect(diatonicIndex('C', 4)).toBe(28);
    expect(diatonicIndex('B', 4)).toBe(34);
    expect(diatonicIndex('F', 5)).toBe(38);
    expect(fromDiatonicIndex(28)).toEqual({ step: 'C', octave: 4 });
    expect(fromDiatonicIndex(38)).toEqual({ step: 'F', octave: 5 });
    expect(pitchToVexKey({ step: 'F', octave: 5, accidental: '#' })).toBe('f/5');
  });

  it('resolves effective accidentals against key signature', () => {
    expect(effectiveAccidental({ step: 'F', octave: 4 }, 'G')).toBe('#');
    expect(effectiveAccidental({ step: 'F', octave: 4, accidental: 'n' }, 'G')).toBe('');
    expect(
      isSameSoundingPitch(
        { step: 'F', octave: 4 },
        { step: 'F', octave: 4, accidental: '#' },
        'G',
      ),
    ).toBe(true);
    expect(
      isSameSoundingPitch(
        { step: 'F', octave: 4, accidental: 'n' },
        { step: 'F', octave: 4 },
        'G',
      ),
    ).toBe(false);
  });

  it('creates valid schemaVersion 2 empty score with slurs array', () => {
    const score = createEmptyScore();
    expect(score.schemaVersion).toBe(2);
    expect(score.measures).toHaveLength(8);
    expect(score.slurs).toEqual([]);
    expect(score.keySignature).toBe('C');
    expect(score.timeSignature).toEqual({ numerator: 4, denominator: 4 });
    expect(score.bpm).toBe(120);
    expect(score.measures[0]?.events[0]?.durationTicks).toBe(192);
  });

  it('propagates effective key/time signatures and resolves pickup measure ticks and voice time', () => {
    const score = createEmptyScore({ pickupTicks: 48 });
    score.measures[2]!.keySignature = 'G';
    score.measures[4]!.timeSignature = { numerator: 3, denominator: 4 };

    expect(getEffectiveKeySignature(score, 0)).toBe('C');
    expect(getEffectiveKeySignature(score, 2)).toBe('G');
    expect(getEffectiveKeySignature(score, 5)).toBe('G');

    expect(getEffectiveTimeSignature(score, 3)).toEqual({ numerator: 4, denominator: 4 });
    expect(getEffectiveTimeSignature(score, 4)).toEqual({ numerator: 3, denominator: 4 });
    expect(getEffectiveTimeSignature(score, 7)).toEqual({ numerator: 3, denominator: 4 });

    expect(getMeasureExpectedTicks(score, 0)).toBe(48);
    expect(getMeasureExpectedTicks(score, 1)).toBe(192);
    expect(getMeasureExpectedTicks(score, 4)).toBe(144);
    expect(score.measures[0]?.events[0]?.duration).toBe('q');

    expect(getVoiceTimeForTicks(48)).toEqual({ numBeats: 1, beatValue: 4 });
    expect(getVoiceTimeForTicks(144)).toEqual({ numBeats: 3, beatValue: 4 });
    expect(getPickupPresetOptions({ numerator: 2, denominator: 4 }).every((o) => o.ticks < 96)).toBe(true);
  });
});
