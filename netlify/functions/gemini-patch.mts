import { GoogleGenAI, Type, type Schema } from '@google/genai';
import type { Config, Context } from '@netlify/functions';

const MAX_PROMPT_LENGTH = 1200;
const MAX_REQUEST_BYTES = 128 * 1024;
const TOTAL_BUDGET_MS = 25_000;
const PRIMARY_ATTEMPT_TIMEOUT_MS = 10_000;
const FALLBACK_ATTEMPT_TIMEOUT_MS = 12_000;
const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'] as const;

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
] as const;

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

const RESPONSE_SCHEMA: Schema = {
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
                type: {
                  type: Type.STRING,
                  enum: ['note', 'rest'],
                },
                pitch: { type: Type.STRING, nullable: true },
                duration: {
                  type: Type.STRING,
                  enum: ['w', 'h', 'q', '8', '16', '32'],
                },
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

interface ProxyRequestBody {
  prompt?: unknown;
  score?: unknown;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function stripJsonFence(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? (fenced[1] ?? '').trim() : trimmed;
}

function isRetryableModelError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return true;
  const maybeStatus = (err as { status?: unknown }).status;
  if (maybeStatus === 503 || maybeStatus === 429 || maybeStatus === 504) return true;
  const msg = err.message.toLowerCase();
  return msg.includes('503') || msg.includes('unavailable') || msg.includes('high demand') || msg.includes('timeout');
}

function buildModelCandidates(primary: string): string[] {
  const seen = new Set<string>();
  const list: string[] = [];
  for (const name of [primary, ...FALLBACK_MODELS]) {
    const trimmed = name.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    list.push(trimmed);
  }
  return list;
}

export default async (req: Request, _context: Context): Promise<Response> => {
  if (req.method !== 'POST') {
    return jsonResponse(
      { operation: 'update_meta', measures: [], error: 'POST 요청만 지원합니다.' },
      405,
    );
  }

  const hasApiKey = Boolean(
    Netlify.env.get('GEMINI_API_KEY') || Netlify.env.get('GOOGLE_API_KEY'),
  );
  if (!hasApiKey) {
    return jsonResponse(
      {
        operation: 'update_meta',
        measures: [],
        error:
          'GEMINI_API_KEY 또는 Netlify AI Gateway가 설정되지 않았습니다. Netlify 환경 변수(Functions 스코프) 또는 로컬 .env에 GEMINI_API_KEY를 설정하거나, 사이트를 1회 프로덕션 배포해 AI Gateway를 활성화하세요.',
      },
      503,
    );
  }

  let rawBodyText: string;
  try {
    rawBodyText = await req.text();
  } catch {
    return jsonResponse(
      { operation: 'update_meta', measures: [], error: '요청 본문을 읽을 수 없습니다.' },
      400,
    );
  }

  if (rawBodyText.length > MAX_REQUEST_BYTES) {
    return jsonResponse(
      { operation: 'update_meta', measures: [], error: '요청 크기가 허용 한도를 초과했습니다.' },
      413,
    );
  }

  let body: ProxyRequestBody;
  try {
    const parsed: unknown = JSON.parse(rawBodyText);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return jsonResponse(
        { operation: 'update_meta', measures: [], error: '요청 본문은 JSON 객체여야 합니다.' },
        400,
      );
    }
    body = parsed as ProxyRequestBody;
  } catch {
    return jsonResponse(
      { operation: 'update_meta', measures: [], error: '요청 본문이 올바른 JSON이 아닙니다.' },
      400,
    );
  }

  if (typeof body.prompt !== 'string' || body.prompt.trim().length === 0) {
    return jsonResponse(
      { operation: 'update_meta', measures: [], error: '변환할 자연어 지시(prompt)를 입력하세요.' },
      400,
    );
  }

  const prompt = body.prompt.trim();
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return jsonResponse(
      {
        operation: 'update_meta',
        measures: [],
        error: `지시문은 ${MAX_PROMPT_LENGTH}자 이하로 입력하세요.`,
      },
      400,
    );
  }

  const primaryModel = Netlify.env.get('GEMINI_MODEL')?.trim() || DEFAULT_GEMINI_MODEL;
  const modelCandidates = buildModelCandidates(primaryModel);
  const userContent = [
    '[현재 악보 상태 요약 JSON]',
    JSON.stringify(body.score ?? {}),
    '',
    '[사용자 지시]',
    prompt,
  ].join('\n');

  const deadline = Date.now() + TOTAL_BUDGET_MS;
  let lastError: unknown = null;

  try {
    // Netlify AI Gateway가 주입한 GEMINI_API_KEY + GOOGLE_GEMINI_BASE_URL,
    // 또는 사용자가 직접 설정한 GEMINI_API_KEY를 공식 SDK가 자동 사용한다.
    const ai = new GoogleGenAI({});

    let rawText = '';
    for (let i = 0; i < modelCandidates.length; i++) {
      const remainingMs = deadline - Date.now();
      if (remainingMs < 1500) break;

      const candidate = modelCandidates[i]!;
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
      } catch (err: unknown) {
        lastError = err;
        const canRetry = i < modelCandidates.length - 1 && isRetryableModelError(err);
        if (!canRetry) throw err;
      }
    }

    if (lastError !== null) {
      throw lastError;
    }

    if (!rawText.trim()) {
      return jsonResponse(
        {
          operation: 'update_meta',
          measures: [],
          error: 'Gemini 응답이 비어 있습니다. 지시를 조금 더 구체적으로 입력해 보세요.',
        },
        502,
      );
    }

    const cleaned = stripJsonFence(rawText);
    const parsedPatch: unknown = JSON.parse(cleaned);
    if (typeof parsedPatch !== 'object' || parsedPatch === null || Array.isArray(parsedPatch)) {
      return jsonResponse(
        {
          operation: 'update_meta',
          measures: [],
          error: 'Gemini가 올바른 JSON Patch 객체를 반환하지 않았습니다.',
        },
        502,
      );
    }

    return jsonResponse(parsedPatch, 200);
  } catch (err: unknown) {
    const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    const maybeStatus = err instanceof Error ? (err as { status?: unknown }).status : undefined;
    const message = isTimeout
      ? 'Gemini 응답 시간이 초과되었습니다. 잠시 후 다시 시도하거나 지시를 짧게 나누어 보세요.'
      : maybeStatus === 503 || maybeStatus === 429
        ? 'Gemini 서버가 일시적으로 혼잡하거나 호출 한도에 도달했습니다. 잠시 후 다시 시도하세요.'
        : 'Gemini API 호출 또는 JSON 파싱에 실패했습니다. 모델 설정과 환경 변수를 확인하세요.';
    return jsonResponse({ operation: 'update_meta', measures: [], error: message }, 502);
  }
};

export const config: Config = {
  path: '/api/gemini-patch',
  method: ['POST'],
};
