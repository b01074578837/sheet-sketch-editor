/**
 * 하단 고정 규칙 기반 로컬 명령 파서 (외부 API 호출 없음).
 * 추후 Phase 3 LLM 어댑터 연결을 고려해 공통 ScoreCommandParser 인터페이스를 분리한다.
 * (LLM 연동 코드나 스텁은 Phase 2 범위 외이므로 포함하지 않는다.)
 */

import {
  type AccidentalType,
  type DiatonicStep,
  type InputDuration,
  type Score,
  durationToTicks,
  getMeasureExpectedTicks,
} from './schema';
import {
  type EventDraft,
  addMeasures,
  clearMeasureChords,
  removeMeasures,
  replaceMeasureEvents,
  setChordAtTick,
  setMeasureSection,
  validateScore,
} from './validator';

export type ScoreCommand =
  | { type: 'add_measures'; count: number }
  | { type: 'remove_measures'; count: number }
  | { type: 'set_chords'; measureStart: number; measureEnd: number; items: string[][] }
  | { type: 'clear_chords'; measureStart: number; measureEnd: number }
  | { type: 'set_section'; measureIndex: number; label: string | null }
  | { type: 'replace_melody'; measureIndex: number; events: EventDraft[] };

export interface CommandParseResult {
  ok: boolean;
  commands: ScoreCommand[];
  message: string;
  error?: string;
}

export interface CommandApplyResult {
  ok: boolean;
  score: Score;
  message: string;
}

/**
 * 공통 파서 인터페이스 — 로컬 규칙 파서와 추후 Phase 3 어댑터가 동일 계약을 구현할 수 있다.
 */
export interface ScoreCommandParser {
  readonly name: string;
  parse(input: string, score: Score): CommandParseResult;
}

/**
 * 도움말 토글 UI 및 SPEC.md에서 공통 참조하는 단일 명령 문법 명세.
 */
export const COMMAND_HELP_LINES: ReadonlyArray<{
  syntax: string;
  example: string;
  description: string;
}> = [
  {
    syntax: '<N>마디 추가 / 삭제',
    example: '4마디 추가 | 2마디 삭제',
    description: '악보 끝에 N개 마디 추가(1~32, 최대 64마디) 또는 삭제(최소 1마디 유지)',
  },
  {
    syntax: '<A>-<B>마디 코드 <c1> | <c2> ...',
    example: '1-4마디 코드 C | Am | F | G',
    description: '범위 마디에 |로 구분해 코드 입력 (한 마디에 공백 구분 복수 코드 가능)',
  },
  {
    syntax: '<M>마디 코드 <심볼> / 삭제',
    example: '2마디 코드 Dm7 | 2마디 코드 삭제',
    description: '단일 마디 코드 입력 또는 삭제 (예: Dm7, G7, F/C)',
  },
  {
    syntax: '<M>마디 섹션 <라벨> / 삭제',
    example: '1마디 섹션 Verse | 1마디 섹션 삭제',
    description: '마디 상단 좌측 송폼 섹션 라벨 설정 또는 삭제',
  },
  {
    syntax: '<M>마디 <음표/쉼표 나열>',
    example: '1마디 C4:4 E4:4 G4:4. R:8',
    description:
      '음이름(A-G, #/b/n)+옥타브(0-8):분모(1,2,4,8,16,32)+점(.)+붙임줄(~), 쉼표는 R:<분모>. 부족한 박자는 쉼표 자동 채우기, 초과는 차단',
  },
];

const DENOMINATOR_TO_DURATION: Record<string, InputDuration> = {
  '1': 'w',
  '2': 'h',
  '4': 'q',
  '8': '8',
  '16': '16',
  '32': '32',
};

function parseMeasureRange(
  rawStart: string,
  rawEnd: string | undefined,
  totalMeasures: number,
): { ok: true; start: number; end: number } | { ok: false; error: string } {
  const startNum = Number(rawStart);
  const endNum = rawEnd ? Number(rawEnd) : startNum;
  if (!Number.isInteger(startNum) || !Number.isInteger(endNum) || startNum < 1 || endNum < 1) {
    return { ok: false, error: `마디 번호는 1 이상의 정수여야 합니다: ${rawStart}${rawEnd ? `-${rawEnd}` : ''}` };
  }
  if (startNum > endNum) {
    return { ok: false, error: `시작 마디(${startNum})가 끝 마디(${endNum})보다 클 수 없습니다.` };
  }
  if (endNum > totalMeasures) {
    return {
      ok: false,
      error: `존재하지 않는 마디 번호입니다: ${endNum}마디 (현재 총 ${totalMeasures}마디)`,
    };
  }
  return { ok: true, start: startNum - 1, end: endNum - 1 };
}

function parseSingleEventToken(
  token: string,
): { ok: true; draft: EventDraft } | { ok: false; error: string } {
  // 쉼표: R:4, R:8., r:16
  const restMatch = /^[Rr]:(\d+)(\.)?(~)?$/.exec(token);
  if (restMatch) {
    if (restMatch[3]) {
      return { ok: false, error: `쉼표("${token}")에는 붙임줄(~)을 붙일 수 없습니다.` };
    }
    const duration = DENOMINATOR_TO_DURATION[restMatch[1]!];
    if (!duration) {
      return {
        ok: false,
        error: `지원하지 않는 길이 분모입니다: "${token}" (허용: 1, 2, 4, 8, 16, 32)`,
      };
    }
    const dots: 0 | 1 = restMatch[2] ? 1 : 0;
    return { ok: true, draft: { kind: 'rest', duration, dots } };
  }

  // 음표: C4:4, F#4:8., Bb3:4~, Cn5:16
  const noteMatch = /^([A-Ga-g])([#bBnN])?([0-8]):(\d+)(\.)?(~)?$/.exec(token);
  if (!noteMatch) {
    return {
      ok: false,
      error: `올바르지 않은 음표/쉼표 토큰입니다: "${token}" (예: C4:4, F#4:8., Bb3:4~, R:4)`,
    };
  }

  const step = noteMatch[1]!.toUpperCase() as DiatonicStep;
  const rawAcc = noteMatch[2];
  let accidental: AccidentalType | undefined;
  if (rawAcc === '#') accidental = '#';
  else if (rawAcc === 'b' || rawAcc === 'B') accidental = 'b';
  else if (rawAcc === 'n' || rawAcc === 'N') accidental = 'n';

  const octave = Number(noteMatch[3]);
  const duration = DENOMINATOR_TO_DURATION[noteMatch[4]!];
  if (!duration) {
    return {
      ok: false,
      error: `지원하지 않는 길이 분모입니다: "${token}" (허용: 1, 2, 4, 8, 16, 32)`,
    };
  }
  const dots: 0 | 1 = noteMatch[5] ? 1 : 0;
  const tieToNext = Boolean(noteMatch[6]);

  return {
    ok: true,
    draft: {
      kind: 'note',
      duration,
      dots,
      pitch: {
        step,
        octave,
        ...(accidental ? { accidental } : {}),
      },
      ...(tieToNext ? { tieToNext: true } : {}),
    },
  };
}

function isValidChordToken(symbol: string): boolean {
  return /^[A-G][#b♯♭]?[^\s]*$/.test(symbol);
}

export function createLocalCommandParser(): ScoreCommandParser {
  return {
    name: 'local-rule-parser',
    parse(rawInput: string, score: Score): CommandParseResult {
      const input = rawInput.trim();
      if (!input) {
        return { ok: false, commands: [], message: '', error: '실행할 명령을 입력하세요.' };
      }

      // 1) 마디 추가/삭제: "4마디 추가", "2마디 삭제"
      const measureCountMatch = /^(-?\d+)\s*마디\s*(추가|삭제|제거)$/.exec(input);
      if (measureCountMatch) {
        const count = Number(measureCountMatch[1]);
        const action = measureCountMatch[2]!;
        if (!Number.isInteger(count) || count <= 0) {
          return { ok: false, commands: [], message: '', error: '마디 개수는 1 이상의 정수여야 합니다.' };
        }
        if (action === '추가') {
          return {
            ok: true,
            commands: [{ type: 'add_measures', count }],
            message: `${count}마디 추가`,
          };
        }
        return {
          ok: true,
          commands: [{ type: 'remove_measures', count }],
          message: `${count}마디 삭제`,
        };
      }

      // 2) 코드 삭제: "2마디 코드 삭제", "1-4마디 코드 삭제"
      const clearChordMatch = /^(\d+)(?:\s*[-~]\s*(\d+))?\s*마디\s*코드\s*(삭제|제거)$/.exec(input);
      if (clearChordMatch) {
        const range = parseMeasureRange(clearChordMatch[1]!, clearChordMatch[2], score.measures.length);
        if (!range.ok) return { ok: false, commands: [], message: '', error: range.error };
        return {
          ok: true,
          commands: [{ type: 'clear_chords', measureStart: range.start, measureEnd: range.end }],
          message: `${range.start + 1}${range.end > range.start ? `-${range.end + 1}` : ''}마디 코드 삭제`,
        };
      }

      // 3) 코드 입력: "1-4마디 코드 C | Am | F | G", "2마디 코드 Dm7"
      const setChordMatch = /^(\d+)(?:\s*[-~]\s*(\d+))?\s*마디\s*코드\s+(.+)$/.exec(input);
      if (setChordMatch) {
        const range = parseMeasureRange(setChordMatch[1]!, setChordMatch[2], score.measures.length);
        if (!range.ok) return { ok: false, commands: [], message: '', error: range.error };

        const expectedCount = range.end - range.start + 1;
        const segments = setChordMatch[3]!
          .split('|')
          .map((seg) => seg.trim());

        if (segments.length !== expectedCount) {
          return {
            ok: false,
            commands: [],
            message: '',
            error: `코드 마디 수(${segments.length}개)가 지정 범위(${expectedCount}마디)와 일치하지 않습니다. "|"로 구분하세요.`,
          };
        }

        const items: string[][] = [];
        for (const seg of segments) {
          if (!seg || seg === '-') {
            items.push([]);
            continue;
          }
          const tokens = seg.split(/\s+/).filter(Boolean);
          for (const tok of tokens) {
            if (!isValidChordToken(tok)) {
              return {
                ok: false,
                commands: [],
                message: '',
                error: `올바르지 않은 코드 심볼입니다: "${tok}" (예: C, Am7, Dm7, G7, F/C)`,
              };
            }
          }
          items.push(tokens);
        }

        return {
          ok: true,
          commands: [
            {
              type: 'set_chords',
              measureStart: range.start,
              measureEnd: range.end,
              items,
            },
          ],
          message: `${range.start + 1}${range.end > range.start ? `-${range.end + 1}` : ''}마디 코드 입력`,
        };
      }

      // 4) 섹션 라벨 삭제/입력: "1마디 섹션 Verse", "1마디 섹션 삭제"
      const clearSectionMatch = /^(\d+)\s*마디\s*섹션\s*(삭제|제거)$/.exec(input);
      if (clearSectionMatch) {
        const range = parseMeasureRange(clearSectionMatch[1]!, undefined, score.measures.length);
        if (!range.ok) return { ok: false, commands: [], message: '', error: range.error };
        return {
          ok: true,
          commands: [{ type: 'set_section', measureIndex: range.start, label: null }],
          message: `${range.start + 1}마디 섹션 삭제`,
        };
      }

      const setSectionMatch = /^(\d+)\s*마디\s*섹션\s+(.+)$/.exec(input);
      if (setSectionMatch) {
        const range = parseMeasureRange(setSectionMatch[1]!, undefined, score.measures.length);
        if (!range.ok) return { ok: false, commands: [], message: '', error: range.error };
        const label = setSectionMatch[2]!.trim();
        if (!label) {
          return { ok: false, commands: [], message: '', error: '섹션 이름을 입력하세요.' };
        }
        return {
          ok: true,
          commands: [{ type: 'set_section', measureIndex: range.start, label }],
          message: `${range.start + 1}마디 섹션 "${label}"`,
        };
      }

      // 5) 단선 멜로디 / 쉼표 입력: "1마디 C4:4 E4:4 G4:4. R:8"
      const melodyMatch = /^(\d+)\s*마디\s+(.+)$/.exec(input);
      if (melodyMatch) {
        const range = parseMeasureRange(melodyMatch[1]!, undefined, score.measures.length);
        if (!range.ok) return { ok: false, commands: [], message: '', error: range.error };

        const tokens = melodyMatch[2]!.trim().split(/\s+/).filter(Boolean);
        const drafts: EventDraft[] = [];
        let totalTicks = 0;

        for (const tok of tokens) {
          const parsedTok = parseSingleEventToken(tok);
          if (!parsedTok.ok) {
            return { ok: false, commands: [], message: '', error: parsedTok.error };
          }
          const ticks = durationToTicks(parsedTok.draft.duration, parsedTok.draft.dots);
          totalTicks += ticks;
          drafts.push(parsedTok.draft);
        }

        const expectedTicks = getMeasureExpectedTicks(score, range.start);
        if (totalTicks > expectedTicks) {
          return {
            ok: false,
            commands: [],
            message: '',
            error: `${range.start + 1}마디 박자 초과: 입력 합계(${totalTicks}틱)가 정원(${expectedTicks}틱)을 초과했습니다.`,
          };
        }

        return {
          ok: true,
          commands: [{ type: 'replace_melody', measureIndex: range.start, events: drafts }],
          message: `${range.start + 1}마디 멜로디 입력`,
        };
      }

      return {
        ok: false,
        commands: [],
        message: '',
        error: `인식할 수 없는 명령입니다: "${input}". 오른쪽 "?" 도움말에서 지원 문법을 확인하세요.`,
      };
    },
  };
}

/**
 * 파싱된 명령 목록을 원본 악보 복사본에 순차 적용하고 최종 박자 검증기를 통과시킨다.
 * 중간에 하나라도 실패하면 원본 악보를 건드리지 않고 오류를 반환한다.
 */
export function applyCommandsToScore(score: Score, commands: ScoreCommand[]): CommandApplyResult {
  if (commands.length === 0) {
    return { ok: false, score, message: '적용할 명령이 없습니다.' };
  }

  let working = structuredClone(score);
  const summaries: string[] = [];

  for (const cmd of commands) {
    switch (cmd.type) {
      case 'add_measures': {
        const res = addMeasures(working, cmd.count);
        if (!res.ok) return { ok: false, score, message: res.message };
        working = res.score;
        summaries.push(res.message);
        break;
      }
      case 'remove_measures': {
        const res = removeMeasures(working, cmd.count);
        if (!res.ok) return { ok: false, score, message: res.message };
        working = res.score;
        summaries.push(res.message);
        break;
      }
      case 'clear_chords': {
        for (let m = cmd.measureStart; m <= cmd.measureEnd; m++) {
          const res = clearMeasureChords(working, m);
          if (!res.ok) return { ok: false, score, message: res.message };
          working = res.score;
        }
        summaries.push(
          `${cmd.measureStart + 1}${cmd.measureEnd > cmd.measureStart ? `-${cmd.measureEnd + 1}` : ''}마디 코드를 삭제했습니다.`,
        );
        break;
      }
      case 'set_chords': {
        for (let i = 0; i < cmd.items.length; i++) {
          const m = cmd.measureStart + i;
          const chordSymbols = cmd.items[i]!;
          const clearRes = clearMeasureChords(working, m);
          if (!clearRes.ok) return { ok: false, score, message: clearRes.message };
          working = clearRes.score;

          if (chordSymbols.length === 0) continue;
          const expectedTicks = getMeasureExpectedTicks(working, m);
          for (let c = 0; c < chordSymbols.length; c++) {
            // 한 마디에 복수 코드 입력 시 균등 정수 틱 간격으로 배치
            const tick = Math.floor((expectedTicks * c) / chordSymbols.length);
            const res = setChordAtTick(working, m, tick, chordSymbols[c]!);
            if (!res.ok) return { ok: false, score, message: res.message };
            working = res.score;
          }
        }
        summaries.push(
          `${cmd.measureStart + 1}${cmd.measureEnd > cmd.measureStart ? `-${cmd.measureEnd + 1}` : ''}마디 코드를 반영했습니다.`,
        );
        break;
      }
      case 'set_section': {
        const res = setMeasureSection(working, cmd.measureIndex, cmd.label);
        if (!res.ok) return { ok: false, score, message: res.message };
        working = res.score;
        summaries.push(res.message);
        break;
      }
      case 'replace_melody': {
        const res = replaceMeasureEvents(working, cmd.measureIndex, cmd.events);
        if (!res.ok) return { ok: false, score, message: res.message };
        working = res.score;
        summaries.push(res.message);
        break;
      }
    }
  }

  const finalCheck = validateScore(working);
  if (!finalCheck.valid) {
    return {
      ok: false,
      score,
      message: finalCheck.errors[0]?.message ?? '박자 검증에 실패했습니다.',
    };
  }

  return {
    ok: true,
    score: working,
    message: summaries.join(' · '),
  };
}
