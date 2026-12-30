import { describe, expect, it } from 'vitest';
import { buildPlaybackSchedule, midiToFrequency, pitchToMidi, ticksToSeconds } from '../src/audio/scheduler';
import { createEmptyScore } from '../src/core/schema';
import { placeEventAtTick, setEventLyric, toggleNoteTie } from '../src/core/validator';

describe('audio playback scheduler (pure tie merging & timing)', () => {
  it('converts pitch and key signature accurately to MIDI and frequency', () => {
    expect(pitchToMidi({ step: 'C', octave: 4 }, 'C')).toBe(60);
    expect(pitchToMidi({ step: 'A', octave: 4 }, 'C')).toBe(69);
    expect(midiToFrequency(69)).toBeCloseTo(440, 5);
    expect(pitchToMidi({ step: 'F', octave: 4 }, 'G')).toBe(66); // F#4
    expect(pitchToMidi({ step: 'F', octave: 4, accidental: 'n' }, 'G')).toBe(65); // F4 natural
    expect(ticksToSeconds(48, 120)).toBeCloseTo(0.5, 5);
  });

  it('merges tied notes across measures into a single sustained attack with summed duration ticks', () => {
    let score = createEmptyScore({ measureCount: 4 });
    // m1 tick 144: G4 quarter (48) tied -> m2 tick 0: G4 half (96) tied -> m2 tick 96: G4 quarter (48)
    const n1 = placeEventAtTick(score, 0, 144, {
      kind: 'note',
      duration: 'q',
      dots: 0,
      pitch: { step: 'G', octave: 4 },
    });
    const n2 = placeEventAtTick(n1.score, 1, 0, {
      kind: 'note',
      duration: 'h',
      dots: 0,
      pitch: { step: 'G', octave: 4 },
    });
    const n3 = placeEventAtTick(n2.score, 1, 96, {
      kind: 'note',
      duration: 'q',
      dots: 0,
      pitch: { step: 'G', octave: 4 },
    });
    const t1 = toggleNoteTie(n3.score, 0, n1.selectedEventId!);
    const t2 = toggleNoteTie(t1.score, 1, n2.selectedEventId!);
    score = t2.score;

    // Lyric on tied continuation note must be rejected!
    expect(setEventLyric(score, 1, n2.selectedEventId!, '라').ok).toBe(false);
    // Lyric on first note allowed
    expect(setEventLyric(score, 0, n1.selectedEventId!, '솔').ok).toBe(true);

    const schedule = buildPlaybackSchedule(score);
    expect(schedule.notes).toHaveLength(1);
    const merged = schedule.notes[0]!;
    expect(merged.startTick).toBe(144);
    expect(merged.durationTicks).toBe(48 + 96 + 48); // 192 ticks total sustained!
    expect(merged.coveredEventIds).toEqual([
      n1.selectedEventId,
      n2.selectedEventId,
      n3.selectedEventId,
    ]);
    // Cursor segments still cover all three individual noteheads for visual highlight tracking
    expect(schedule.segments.filter((s) => s.kind === 'note')).toHaveLength(3);
  });

  it('generates strong downbeats and weak beats across 4/4 and pickup measure', () => {
    const score = createEmptyScore({ measureCount: 4, pickupTicks: 48 });
    const schedule = buildPlaybackSchedule(score);
    // Pickup (1 beat, non-downbeat) + 3 measures × 4 beats (downbeat + 3 weak each)
    expect(schedule.beats).toHaveLength(1 + 12);
    expect(schedule.beats[0]?.isDownbeat).toBe(false);
    expect(schedule.beats[1]?.isDownbeat).toBe(true);
    expect(schedule.beats[1]?.tick).toBe(48);
    expect(schedule.beats[2]?.isDownbeat).toBe(false);
  });
});
