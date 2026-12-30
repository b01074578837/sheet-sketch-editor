import { GoogleGenAI, Type } from '@google/genai';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
export const SUPPORTED_MODEL_CHOICES = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-helium',
];

const MAX_PROMPT_LENGTH = 1200;
const MAX_SCORE_JSON_BYTES = 128 * 1024;
const TOTAL_BUDGET_MS = 35_000;
const PRIMARY_ATTEMPT_TIMEOUT_MS = 12_000;
const FALLBACK_ATTEMPT_TIMEOUT_MS = 15_000;

const ALLOWED_KEY_SIGNATURES = [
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
];

const SYSTEM_INSTRUCTION = `너는 자연어 음악 지시를 오선악보 에디터용 JSON Patch로만 변환하는 변환기다.
설명 문장, 마크다운 코드펜스 외부 텍스트를 절대 출력하지 말고 지정된 JSON 스키마만 반환하라.

[엄격 규칙]
1. 모든 마디의 events 길이 합(quarters 기준)은 timeSignature의 1마디 박 수와 정확히 같아야 한다. (예: 4/4 = 4.0, 3/4 = 3.0, 6/8 = 3.0)
2. 사용자가 일부 박만 지정하면 남은 박은 type: "rest" 이벤트로 채워 마디 합을 맞춘다.
3. 음높이는 scientific pitch notation(예: "C4", "F#4", "Bb3")을 사용한다. keySignature 조표에 맞는 이명동음을 우선 사용한다(예: F키에서는 A# 대신 Bb).
4. 기존 마디 중 사용자가 언급하지 않은 마디는 수정하지 말고 patch 대상만 반환한다.
5. 요청이 모호하거나 지원 범위(단선 멜로디, 코드, 섹션)를 벗어나면 error 필드에 사유를 적고 measures는 빈 배열로 반환한다.

[에디터 스키마 제약]
- duration 허용 값: "w"(온음표=4.0), "h"(2분음표=2.0), "q"(4분음표=1.0), "8"(8분음표=0.5), "16"(16분음표=0.25), "32"(32분음표=0.125). dotted=true면 길이 1.5배.
- keySignature 허용 값: ${ALLOWED_KEY_SIGNATURES.join(', ')}
- bpm 허용 범위: 30~240 정수
- timeSignature 형식: "분자/분모" (분자 1~32, 분모 1|2|4|8|16|32)
- index는 0-based 마디 인덱스(1마디 = 0)이며, chords[].beat는 1-based 박 위치(예: 첫박 1.0, 셋째박 3.0)다.
- meta와 measures를 함께 변경할 때는 operation을 반드시 "replace_measures"(기존 마디 수정) 또는 "append_measures"(끝에 마디 추가)로 지정한다. meta만 단독 변경할 때만 "update_meta"를 쓴다.
- measures[] 각 항목에는 반드시 index, chords, events를 채워라(기존 코드/음표 중 유지해야 할 항목은 현재 악보 요약 JSON에서 그대로 복사해 유지한다).
- 변경하지 않는 meta 항목(keySignature, timeSignature, bpm)은 현재 값 그대로 유지하거나 null로 반환한다.

[출력 JSON 형식]
{
  "operation": "replace_measures" | "append_measures" | "update_meta",
  "meta": { "keySignature": "C", "timeSignature": "4/4", "bpm": 100 },
  "measures": [
    {
      "index": 0,
      "section": "Verse",
      "chords": [{ "beat": 1.0, "symbol": "C" }],
      "events": [
        { "type": "note", "pitch": "C4", "duration": "q", "dotted": false, "tieToNext": false, "lyric": "" },
        { "type": "rest", "duration": "h", "dotted": false }
      ]
    }
  ],
  "error": null
}`;

const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    operation: {
      type: Type.STRING,
      enum: ['replace_measures', 'append_measures', 'update_meta'],
    },
    meta: {
      type: Type.OBJECT,
      nullable: true,
      properties: {
        keySignature: { type: Type.STRING, nullable: true },
        timeSignature: { type: Type.STRING, nullable: true },
        bpm: { type: Type.INTEGER, nullable: true },
      },
      required: ['keySignature', 'timeSignature', 'bpm'],
    },
    measures: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          index: { type: Type.INTEGER },
          section: { type: Type.STRING, nullable: true },
          chords: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                beat: { type: Type.NUMBER },
                symbol: { type: Type.STRING },
              },
              required: ['beat', 'symbol'],
            },
          },
          events: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                type: { type: Type.STRING, enum: ['note', 'rest'] },
                pitch: { type: Type.STRING, nullable: true },
                duration: { type: Type.STRING, enum: ['w', 'h', 'q', '8', '16', '32'] },
                dotted: { type: Type.BOOLEAN },
                tieToNext: { type: Type.BOOLEAN },
                lyric: { type: Type.STRING },
              },
              required: ['type', 'duration', 'dotted'],
            },
          },
        },
        required: ['index', 'chords', 'events'],
      },
    },
    error: { type: Type.STRING, nullable: true },
  },
  required: ['operation', 'meta', 'measures', 'error'],
};

function stripJsonFence(text) {
  const trimmed = String(text ?? '').trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? (fenced[1] ?? '').trim() : trimmed;
}

function isRetryableModelError(err) {
  if (!(err instanceof Error)) return false;
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return true;
  const status = err.status;
  if (status === 503 || status === 429 || status === 504) return true;
  const msg = err.message.toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('timeout')
  );
}

function buildModelCandidates(primary) {
  const seen = new Set();
  const list = [];
  for (const name of [primary, ...FALLBACK_MODELS]) {
    const trimmed = String(name ?? '').trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    list.push(trimmed);
  }
  return list;
}

export function sanitizeModelName(rawModel) {
  if (typeof rawModel !== 'string') return DEFAULT_GEMINI_MODEL;
  const trimmed = rawModel.trim();
  if (!trimmed || trimmed.length > 64 || !/^[A-Za-z0-9._-]+$/.test(trimmed)) {
    return DEFAULT_GEMINI_MODEL;
  }
  return trimmed;
}

/**
 * 사용자의 개인 Gemini API 키(BYOK)로 직접 JSON Patch를 생성한다.
 * 키 값은 절대 로그나 오류 문자열에 포함하지 않는다.
 */
export async function generatePatchWithUserKey({ apiKey, model, prompt, score }) {
  if (typeof apiKey !== 'string' || apiKey.trim().length === 0) {
    return {
      operation: 'update_meta',
      measures: [],
      error: '내 Gemini API 키가 등록되지 않았습니다. 하단 "키" 버튼에서 API 키를 등록하세요.',
    };
  }

  if (typeof prompt !== 'string' || prompt.trim().length === 0) {
    return {
      operation: 'update_meta',
      measures: [],
      error: 'AI에게 전달할 자연어 지시를 입력하세요.',
    };
  }

  const trimmedPrompt = prompt.trim();
  if (trimmedPrompt.length > MAX_PROMPT_LENGTH) {
    return {
      operation: 'update_meta',
      measures: [],
      error: `지시문은 ${MAX_PROMPT_LENGTH}자 이하로 입력하세요.`,
    };
  }

  const scoreJson = JSON.stringify(score ?? {});
  if (scoreJson.length > MAX_SCORE_JSON_BYTES) {
    return {
      operation: 'update_meta',
      measures: [],
      error: '악보 데이터가 너무 커서 요청을 처리할 수 없습니다.',
    };
  }

  const modelCandidates = buildModelCandidates(sanitizeModelName(model));
  const userContent = [
    '[현재 악보 상태 요약 JSON]',
    scoreJson,
    '',
    '[사용자 지시]',
    trimmedPrompt,
  ].join('\n');

  const deadline = Date.now() + TOTAL_BUDGET_MS;
  let lastError = null;

  try {
    const ai = new GoogleGenAI({ apiKey: apiKey.trim() });
    let rawText = '';

    for (let i = 0; i < modelCandidates.length; i++) {
      const remainingMs = deadline - Date.now();
      if (remainingMs < 1500) break;

      const candidate = modelCandidates[i];
      const attemptCap = i === 0 ? PRIMARY_ATTEMPT_TIMEOUT_MS : FALLBACK_ATTEMPT_TIMEOUT_MS;
      const attemptTimeoutMs = Math.min(attemptCap, remainingMs);

      try {
        const result = await ai.models.generateContent({
          model: candidate,
          contents: userContent,
          config: {
            systemInstruction: SYSTEM_INSTRUCTION,
            responseMimeType: 'application/json',
            responseSchema: RESPONSE_SCHEMA,
            abortSignal: AbortSignal.timeout(attemptTimeoutMs),
          },
        });
        rawText = result.text ?? '';
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
        const canRetry = i < modelCandidates.length - 1 && isRetryableModelError(err);
        if (!canRetry) throw err;
      }
    }

    if (lastError !== null) {
      throw lastError;
    }

    if (!rawText.trim()) {
      return {
        operation: 'update_meta',
        measures: [],
        error: 'Gemini 응답이 비어 있습니다. 지시를 조금 더 구체적으로 입력해 보세요.',
      };
    }

    const parsed = JSON.parse(stripJsonFence(rawText));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {
        operation: 'update_meta',
        measures: [],
        error: 'Gemini가 올바른 JSON Patch 객체를 반환하지 않았습니다.',
      };
    }

    return parsed;
  } catch (err) {
    const status = err && typeof err === 'object' ? err.status : undefined;
    const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    let message = 'Gemini API 호출 또는 응답 파싱에 실패했습니다. 키와 네트워크 상태를 확인하세요.';
    if (status === 400 || status === 401 || status === 403) {
      message = 'API 키가 유효하지 않거나 권한이 없습니다. 하단 "키" 버튼에서 Gemini API 키를 다시 확인하세요.';
    } else if (status === 429) {
      message = 'API 호출 한도(Rate Limit/할당량)를 초과했습니다. 잠시 후 다시 시도하세요.';
    } else if (status === 503 || status === 504) {
      message = 'Gemini 서버가 일시적으로 혼잡합니다. 잠시 후 다시 시도하세요.';
    } else if (isTimeout) {
      message = 'Gemini 응답 시간이 초과되었습니다. 잠시 후 다시 시도하거나 지시를 짧게 나누어 보세요.';
    }
    return {
      operation: 'update_meta',
      measures: [],
      error: message,
    };
  }
}
