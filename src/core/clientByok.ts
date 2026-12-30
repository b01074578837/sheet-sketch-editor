/**
 * Android(Capacitor Keystore) 및 iPad/iPhone/웹 PWA 전용 클라이언트 BYOK Gemini 컨트롤러.
 * - 배포 파일이나 소스 코드에 개발자 API 키를 절대 포함하지 않는다.
 * - 사용자가 등록한 본인 키로 Google Gemini REST API(x-goog-api-key 헤더)를 직접 호출한다.
 */

import { SecureStorage } from '@aparajita/capacitor-secure-storage';
import { Capacitor } from '@capacitor/core';
import type { AIKeyController, DesktopAIKeyStatus, DesktopAISaveResult } from './desktopBridge';
import type { CompactScoreSummary, LLMPatchPayload } from './llmAdapter';

const STORAGE_PREFIX = 'sheetsketch_';
const SECURE_KEY_NAME = 'gemini_api_key';
const SECURE_MODEL_NAME = 'gemini_model';
const BROWSER_STORAGE_KEY = 'sheet-sketch-editor:byok:v1';

export const DEFAULT_CLIENT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'] as const;
const MAX_PROMPT_LENGTH = 1200;
const MAX_SCORE_JSON_BYTES = 128 * 1024;
const TOTAL_BUDGET_MS = 35_000;
const PRIMARY_ATTEMPT_TIMEOUT_MS = 12_000;
const FALLBACK_ATTEMPT_TIMEOUT_MS = 15_000;
const ALLOWED_EXTERNAL_URLS = new Set(['https://aistudio.google.com/apikey']);

const ALLOWED_KEY_SIGNATURES = [
  'C', 'G', 'D', 'A', 'E', 'B', 'F#',
  'F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb',
  'Am', 'Em', 'Bm', 'Dm', 'Gm', 'Cm', 'Fm',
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
- 변경하지 않는 meta 항목(keySignature, timeSignature, bpm)은 현재 값 그대로 유지하거나 null로 반환한다.`;

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    operation: {
      type: 'STRING',
      enum: ['replace_measures', 'append_measures', 'update_meta'],
    },
    meta: {
      type: 'OBJECT',
      nullable: true,
      properties: {
        keySignature: { type: 'STRING', nullable: true },
        timeSignature: { type: 'STRING', nullable: true },
        bpm: { type: 'INTEGER', nullable: true },
      },
      required: ['keySignature', 'timeSignature', 'bpm'],
    },
    measures: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          index: { type: 'INTEGER' },
          section: { type: 'STRING', nullable: true },
          chords: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                beat: { type: 'NUMBER' },
                symbol: { type: 'STRING' },
              },
              required: ['beat', 'symbol'],
            },
          },
          events: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                type: { type: 'STRING', enum: ['note', 'rest'] },
                pitch: { type: 'STRING', nullable: true },
                duration: { type: 'STRING', enum: ['w', 'h', 'q', '8', '16', '32'] },
                dotted: { type: 'BOOLEAN' },
                tieToNext: { type: 'BOOLEAN' },
                lyric: { type: 'STRING' },
              },
              required: ['type', 'duration', 'dotted'],
            },
          },
        },
        required: ['index', 'chords', 'events'],
      },
    },
    error: { type: 'STRING', nullable: true },
  },
  required: ['operation', 'meta', 'measures', 'error'],
};

export function sanitizeClientModelName(rawModel: unknown): string {
  if (typeof rawModel !== 'string') return DEFAULT_CLIENT_GEMINI_MODEL;
  const trimmed = rawModel.trim();
  if (!trimmed || trimmed.length > 64 || !/^[A-Za-z0-9._-]+$/.test(trimmed)) {
    return DEFAULT_CLIENT_GEMINI_MODEL;
  }
  return trimmed;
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

function stripJsonFence(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? (fenced[1] ?? '').trim() : trimmed;
}

function isNativeCapacitor(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

interface StoredBrowserByok {
  apiKey: string | null;
  model: string;
}

function readBrowserByok(): StoredBrowserByok {
  try {
    const raw = window.localStorage.getItem(BROWSER_STORAGE_KEY);
    if (!raw) return { apiKey: null, model: DEFAULT_CLIENT_GEMINI_MODEL };
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      apiKey: typeof parsed.apiKey === 'string' && parsed.apiKey.length > 0 ? parsed.apiKey : null,
      model: sanitizeClientModelName(parsed.model),
    };
  } catch {
    return { apiKey: null, model: DEFAULT_CLIENT_GEMINI_MODEL };
  }
}

function writeBrowserByok(data: StoredBrowserByok): void {
  window.localStorage.setItem(BROWSER_STORAGE_KEY, JSON.stringify(data));
}

async function ensureSecurePrefix(): Promise<void> {
  await SecureStorage.setKeyPrefix(STORAGE_PREFIX);
}

async function callGeminiRestWithUserKey(
  apiKey: string,
  model: string,
  prompt: string,
  score: CompactScoreSummary,
): Promise<LLMPatchPayload> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    return {
      operation: 'update_meta',
      measures: [],
      error: '내 Gemini API 키가 등록되지 않았습니다. 하단 "키" 버튼에서 API 키를 등록하세요.',
    };
  }

  const trimmedPrompt = prompt.trim();
  if (!trimmedPrompt) {
    return {
      operation: 'update_meta',
      measures: [],
      error: 'AI에게 전달할 자연어 지시를 입력하세요.',
    };
  }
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

  const userContent = ['[현재 악보 상태 요약 JSON]', scoreJson, '', '[사용자 지시]', trimmedPrompt].join('\n');
  const candidates = buildModelCandidates(sanitizeClientModelName(model));
  const deadline = Date.now() + TOTAL_BUDGET_MS;

  for (let i = 0; i < candidates.length; i++) {
    const remainingMs = deadline - Date.now();
    if (remainingMs < 1500) break;

    const candidate = candidates[i]!;
    const attemptCap = i === 0 ? PRIMARY_ATTEMPT_TIMEOUT_MS : FALLBACK_ATTEMPT_TIMEOUT_MS;
    const timeoutMs = Math.min(attemptCap, remainingMs);
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidate)}:generateContent`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': trimmedKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: SYSTEM_INSTRUCTION }],
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: userContent }],
            },
          ],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: RESPONSE_SCHEMA,
          },
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        if ((res.status === 503 || res.status === 429 || res.status === 504) && i < candidates.length - 1) {
          continue;
        }
        if (res.status === 400 || res.status === 401 || res.status === 403) {
          return {
            operation: 'update_meta',
            measures: [],
            error: 'API 키가 유효하지 않거나 권한이 없습니다. 하단 "키" 버튼에서 Gemini API 키를 다시 확인하세요.',
          };
        }
        if (res.status === 429) {
          return {
            operation: 'update_meta',
            measures: [],
            error: 'API 호출 한도(Rate Limit/할당량)를 초과했습니다. 잠시 후 다시 시도하세요.',
          };
        }
        if (res.status === 503 || res.status === 504) {
          return {
            operation: 'update_meta',
            measures: [],
            error: 'Gemini 서버가 일시적으로 혼잡합니다. 잠시 후 다시 시도하세요.',
          };
        }
        return {
          operation: 'update_meta',
          measures: [],
          error: `Gemini API 호출에 실패했습니다 (HTTP ${res.status}).`,
        };
      }

      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const rawText =
        data.candidates?.[0]?.content?.parts
          ?.map((p) => (typeof p.text === 'string' ? p.text : ''))
          .join('') ?? '';

      if (!rawText.trim()) {
        return {
          operation: 'update_meta',
          measures: [],
          error: 'Gemini 응답이 비어 있습니다. 지시를 조금 더 구체적으로 입력해 보세요.',
        };
      }

      const parsed: unknown = JSON.parse(stripJsonFence(rawText));
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return {
          operation: 'update_meta',
          measures: [],
          error: 'Gemini가 올바른 JSON Patch 객체를 반환하지 않았습니다.',
        };
      }
      return parsed as LLMPatchPayload;
    } catch (err: unknown) {
      const isAbort = err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
      if (isAbort && i < candidates.length - 1) {
        continue;
      }
      if (isAbort) {
        return {
          operation: 'update_meta',
          measures: [],
          error: 'Gemini 응답 시간이 초과되었습니다. 잠시 후 다시 시도하거나 지시를 짧게 나누어 보세요.',
        };
      }
      return {
        operation: 'update_meta',
        measures: [],
        error: 'Gemini API에 연결할 수 없습니다. 인터넷 연결과 키 설정을 확인하세요.',
      };
    } finally {
      globalThis.clearTimeout(timer);
    }
  }

  return {
    operation: 'update_meta',
    measures: [],
    error: 'Gemini 서버가 일시적으로 혼잡합니다. 잠시 후 다시 시도하세요.',
  };
}

export function createClientBYOKController(): AIKeyController {
  const native = isNativeCapacitor();
  const storageLabel = native
    ? 'Android 보안 저장소(Keystore) 암호화'
    : '브라우저 로컬 저장(이 기기 전용 · 공용 기기 주의)';

  const getKeyAndModel = async (): Promise<{ apiKey: string | null; model: string }> => {
    if (native) {
      await ensureSecurePrefix();
      const rawKey = await SecureStorage.getItem(SECURE_KEY_NAME).catch(() => null);
      const rawModel = await SecureStorage.getItem(SECURE_MODEL_NAME).catch(() => null);
      return {
        apiKey: rawKey && rawKey.length > 0 ? rawKey : null,
        model: sanitizeClientModelName(rawModel),
      };
    }
    return readBrowserByok();
  };

  const getKeyStatus = async (): Promise<DesktopAIKeyStatus> => {
    try {
      const { apiKey, model } = await getKeyAndModel();
      return {
        hasKey: Boolean(apiKey),
        model,
        encryptionAvailable: true,
        storageLabel,
      };
    } catch {
      return {
        hasKey: false,
        model: DEFAULT_CLIENT_GEMINI_MODEL,
        encryptionAvailable: false,
        storageLabel,
      };
    }
  };

  const saveConfig = async (payload: {
    apiKey?: string;
    model?: string;
  }): Promise<DesktopAISaveResult> => {
    const current = await getKeyAndModel().catch(() => ({
      apiKey: null,
      model: DEFAULT_CLIENT_GEMINI_MODEL,
    }));
    const nextModel =
      payload.model !== undefined ? sanitizeClientModelName(payload.model) : current.model;

    let nextKey = current.apiKey;
    if (payload.apiKey !== undefined) {
      const trimmed = payload.apiKey.trim();
      if (trimmed.length > 0) {
        if (trimmed.length < 10 || /\s/.test(trimmed)) {
          return {
            ok: false,
            error: '올바른 Gemini API 키 형식이 아닙니다 (공백 없이 10자 이상 입력).',
            status: await getKeyStatus(),
          };
        }
        nextKey = trimmed;
      }
    }

    try {
      if (native) {
        await ensureSecurePrefix();
        if (nextKey) {
          await SecureStorage.setItem(SECURE_KEY_NAME, nextKey);
        }
        await SecureStorage.setItem(SECURE_MODEL_NAME, nextModel);
      } else {
        writeBrowserByok({ apiKey: nextKey, model: nextModel });
      }
      return { ok: true, status: await getKeyStatus() };
    } catch {
      return {
        ok: false,
        error: 'API 키를 저장하지 못했습니다. 저장 공간/권한 상태를 확인하세요.',
        status: await getKeyStatus(),
      };
    }
  };

  const clearApiKey = async (): Promise<DesktopAISaveResult> => {
    try {
      if (native) {
        await ensureSecurePrefix();
        await SecureStorage.removeItem(SECURE_KEY_NAME).catch(() => {});
      } else {
        const current = readBrowserByok();
        writeBrowserByok({ apiKey: null, model: current.model });
      }
      return { ok: true, status: await getKeyStatus() };
    } catch {
      return {
        ok: false,
        error: 'API 키를 삭제하지 못했습니다.',
        status: await getKeyStatus(),
      };
    }
  };

  const generatePatch = async (
    prompt: string,
    score: CompactScoreSummary,
  ): Promise<LLMPatchPayload> => {
    const { apiKey, model } = await getKeyAndModel().catch(() => ({
      apiKey: null,
      model: DEFAULT_CLIENT_GEMINI_MODEL,
    }));
    return callGeminiRestWithUserKey(apiKey ?? '', model, prompt, score);
  };

  const openExternal = async (url: string): Promise<boolean> => {
    if (!ALLOWED_EXTERNAL_URLS.has(url)) return false;
    window.open(url, '_blank', 'noopener,noreferrer');
    return true;
  };

  return {
    kind: native ? 'capacitor-keystore' : 'browser-local',
    storageLabel,
    getKeyStatus,
    saveConfig,
    clearApiKey,
    generatePatch,
    openExternal,
  };
}
