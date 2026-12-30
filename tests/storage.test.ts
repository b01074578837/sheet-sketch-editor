import { describe, expect, it } from 'vitest';
import { createEmptyScore } from '../src/core/schema';
import {
  AUTOSAVE_STORAGE_KEY,
  type StorageLike,
  loadScoreFromStorage,
  makeSafeFilename,
  parseAndValidateScoreJson,
  saveScoreToStorage,
  serializeScore,
} from '../src/core/storage';
import { placeEventAtTick, setChordAtTick, setMeasureSection } from '../src/core/validator';

function createMemoryStorage(initial?: Record<string, string>): StorageLike & { data: Record<string, string> } {
  const data: Record<string, string> = { ...(initial ?? {}) };
  return {
    data,
    getItem: (key) => (key in data ? data[key]! : null),
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

describe('storage and JSON import/export', () => {
  it('round-trips a valid score cleanly via serializeScore & parseAndValidateScoreJson', () => {
    let score = createEmptyScore({ title: '저장 테스트곡' });
    score = setMeasureSection(score, 0, 'Intro').score;
    score = setChordAtTick(score, 0, 0, 'Cmaj7').score;
    score = placeEventAtTick(score, 0, 0, {
      kind: 'note',
      duration: 'q',
      dots: 0,
      pitch: { step: 'C', octave: 4 },
    }).score;

    const json = serializeScore(score);
    const parsed = parseAndValidateScoreJson(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.score).toEqual(score);
      expect(parsed.score.schemaVersion).toBe(2);
    }
  });

  it('rejects corrupted JSON, missing fields, wrong schemaVersion, and overflowing measures', () => {
    // Corrupted syntax
    expect(parseAndValidateScoreJson('{invalid json').ok).toBe(false);

    // Wrong schemaVersion
    const wrongVer = JSON.parse(serializeScore(createEmptyScore()));
    wrongVer.schemaVersion = 99;
    expect(parseAndValidateScoreJson(JSON.stringify(wrongVer)).ok).toBe(false);

    // Missing required field (measures)
    const missingMeasures = JSON.parse(serializeScore(createEmptyScore()));
    delete missingMeasures.measures;
    expect(parseAndValidateScoreJson(JSON.stringify(missingMeasures)).ok).toBe(false);

    // Overflowing measure (sum 240 > 192 in 4/4)
    const overflow = createEmptyScore();
    overflow.measures[0]!.events = [
      {
        id: 'n1',
        kind: 'note',
        startTick: 0,
        durationTicks: 192,
        duration: 'w',
        dots: 0,
        pitch: { step: 'C', octave: 4 },
      },
      {
        id: 'n2',
        kind: 'note',
        startTick: 192,
        durationTicks: 48,
        duration: 'q',
        dots: 0,
        pitch: { step: 'E', octave: 4 },
      },
    ];
    expect(parseAndValidateScoreJson(JSON.stringify(overflow)).ok).toBe(false);
  });

  it('handles corrupted localStorage without overwriting raw data and catches QuotaExceededError', () => {
    const rawCorrupt = '{broken-save-data';
    const mem = createMemoryStorage({ [AUTOSAVE_STORAGE_KEY]: rawCorrupt });

    const loaded = loadScoreFromStorage(mem);
    expect(loaded.status).toBe('corrupted');
    // Original corrupted payload preserved
    expect(mem.data[AUTOSAVE_STORAGE_KEY]).toBe(rawCorrupt);

    const quotaStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        const err = new Error('quota full');
        err.name = 'QuotaExceededError';
        throw err;
      },
    };
    const saveRes = saveScoreToStorage(createEmptyScore(), quotaStorage);
    expect(saveRes.ok).toBe(false);
    if (!saveRes.ok) {
      expect(saveRes.quotaExceeded).toBe(true);
    }
  });

  it('sanitizes score titles into OS-safe .json filenames', () => {
    expect(makeSafeFilename('봄날 스케치 / v1:2?')).toBe('봄날_스케치_v1_2.json');
    expect(makeSafeFilename('   ///   ')).toBe('score-sketch.json');
  });
});
