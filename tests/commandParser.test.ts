import { describe, expect, it } from 'vitest';
import { applyCommandsToScore, createLocalCommandParser } from '../src/core/commandParser';
import { createEmptyScore } from '../src/core/schema';
import { validateScore } from '../src/core/validator';

describe('local rule-based command parser', () => {
  const parser = createLocalCommandParser();

  it('adds and removes measures within valid bounds', () => {
    const score = createEmptyScore({ measureCount: 8 });

    const addParsed = parser.parse('4마디 추가', score);
    expect(addParsed.ok).toBe(true);
    const added = applyCommandsToScore(score, addParsed.commands);
    expect(added.ok).toBe(true);
    expect(added.score.measures).toHaveLength(12);

    const remParsed = parser.parse('2마디 삭제', added.score);
    expect(remParsed.ok).toBe(true);
    const removed = applyCommandsToScore(added.score, remParsed.commands);
    expect(removed.ok).toBe(true);
    expect(removed.score.measures).toHaveLength(10);
  });

  it('parses range chords, single chord, and chord deletion', () => {
    const score = createEmptyScore();

    const rangeParsed = parser.parse('1-4마디 코드 C | Am | F | G', score);
    expect(rangeParsed.ok).toBe(true);
    const applied = applyCommandsToScore(score, rangeParsed.commands);
    expect(applied.ok).toBe(true);
    expect(applied.score.measures.slice(0, 4).map((m) => m.chords.map((c) => c.symbol))).toEqual([
      ['C'],
      ['Am'],
      ['F'],
      ['G'],
    ]);

    const singleParsed = parser.parse('2마디 코드 Dm7', applied.score);
    expect(singleParsed.ok).toBe(true);
    const singleApplied = applyCommandsToScore(applied.score, singleParsed.commands);
    expect(singleApplied.score.measures[1]?.chords[0]?.symbol).toBe('Dm7');

    const delParsed = parser.parse('2마디 코드 삭제', singleApplied.score);
    expect(delParsed.ok).toBe(true);
    const delApplied = applyCommandsToScore(singleApplied.score, delParsed.commands);
    expect(delApplied.score.measures[1]?.chords).toEqual([]);
  });

  it('parses section labels and section deletion', () => {
    const score = createEmptyScore();

    const setParsed = parser.parse('1마디 섹션 Verse', score);
    expect(setParsed.ok).toBe(true);
    const applied = applyCommandsToScore(score, setParsed.commands);
    expect(applied.score.measures[0]?.section).toBe('Verse');

    const delParsed = parser.parse('1마디 섹션 삭제', applied.score);
    const deleted = applyCommandsToScore(applied.score, delParsed.commands);
    expect(deleted.score.measures[0]?.section).toBeNull();
  });

  it('parses melody, dotted notes, rests, ties, and auto-fills remaining beats', () => {
    const score = createEmptyScore();

    const melodyParsed = parser.parse('1마디 C4:4 E4:4 G4:4. R:8', score);
    expect(melodyParsed.ok).toBe(true);
    const applied = applyCommandsToScore(score, melodyParsed.commands);
    expect(applied.ok).toBe(true);
    expect(validateScore(applied.score).valid).toBe(true);
    expect(applied.score.measures[0]?.events.map((e) => [e.kind, e.duration, e.dots, e.durationTicks])).toEqual([
      ['note', 'q', 0, 48],
      ['note', 'q', 0, 48],
      ['note', 'q', 1, 72],
      ['rest', '8', 0, 24],
    ]);

    // Underflow (only 2 beats entered) -> auto-filled with half rest
    const underParsed = parser.parse('2마디 F#4:4~ F#4:4', applied.score);
    expect(underParsed.ok).toBe(true);
    const underApplied = applyCommandsToScore(applied.score, underParsed.commands);
    expect(underApplied.ok).toBe(true);
    expect(underApplied.score.measures[1]?.events.reduce((s, e) => s + e.durationTicks, 0)).toBe(192);
    expect(underApplied.score.measures[1]?.events[0]?.tieToNext).toBe(true);
    expect(underApplied.score.measures[1]?.events[2]?.kind).toBe('rest');
  });

  it('rejects invalid pitches, measure overflow, missing measures, and bad chord counts without mutating score', () => {
    const score = createEmptyScore({ measureCount: 4 });
    const snapshot = structuredClone(score);

    // Invalid pitch name
    expect(parser.parse('1마디 H4:4 C5:4', score).ok).toBe(false);
    // Beat overflow (5 quarter notes in 4/4)
    expect(parser.parse('1마디 C4:4 D4:4 E4:4 F4:4 G4:4', score).ok).toBe(false);
    // Non-existent measure number
    expect(parser.parse('9마디 C4:4', score).ok).toBe(false);
    expect(parser.parse('5마디 섹션 Chorus', score).ok).toBe(false);
    // Tie on rest rejected
    expect(parser.parse('1마디 R:4~', score).ok).toBe(false);
    // Removing too many measures blocked at apply stage
    const tooManyRem = parser.parse('4마디 삭제', score);
    expect(tooManyRem.ok).toBe(true);
    expect(applyCommandsToScore(score, tooManyRem.commands).ok).toBe(false);
    // Mismatched chord range count
    expect(parser.parse('1-4마디 코드 C | G', score).ok).toBe(false);

    // Original score completely untouched
    expect(score).toEqual(snapshot);
  });
});
