import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  STUB_DISABLED_MESSAGE,
  createAutoLLMAdapter,
  createClientBYOKLLMAdapter,
  createDesktopBYOKLLMAdapter,
  createDisabledLLMAdapter,
  createProxyLLMAdapter,
  createStubAICommandParser,
  parsePatchPitch,
  summarizeScoreForLLM,
  validateAndApplyLLMPatch,
} from '../src/core/llmAdapter';
import type { AIKeyController, DesktopAIBridge } from '../src/core/desktopBridge';
import { sanitizeClientModelName } from '../src/core/clientByok';
import { createEmptyScore } from '../src/core/schema';
import { validateScore } from '../src/core/validator';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LLM adapter stub, Gemini proxy adapter, and JSON Patch validator', () => {
  it('returns disabled stub error without any network call', async () => {
    const adapter = createDisabledLLMAdapter();
    expect(adapter.enabled).toBe(false);
    const patch = await adapter.generatePatch('Add jazz chords', createEmptyScore());
    expect(patch.error).toBe(STUB_DISABLED_MESSAGE);

    const stubParser = createStubAICommandParser();
    const res = stubParser.parse('anything', createEmptyScore());
    expect(res.ok).toBe(false);
    expect(res.message).toBe(STUB_DISABLED_MESSAGE);
  });

  it('applies valid update_meta, replace_measures, and append_measures patches with rest auto-fill', () => {
    let score = createEmptyScore({ measureCount: 4 });

    // update_meta
    const metaRes = validateAndApplyLLMPatch(score, {
      operation: 'update_meta',
      meta: { title: 'AI 패치 테스트', keySignature: 'G', bpm: 132 },
    });
    expect(metaRes.ok).toBe(true);
    score = metaRes.score;
    expect(score.title).toBe('AI 패치 테스트');
    expect(score.keySignature).toBe('G');
    expect(score.bpm).toBe(132);

    // replace_measures (partial 2 beats -> auto-filled with half rest)
    const repRes = validateAndApplyLLMPatch(score, {
      operation: 'replace_measures',
      measures: [
        {
          measureNumber: 1,
          section: 'Verse',
          chords: [{ beat: 1, symbol: 'G' }, { beat: 3, symbol: 'D7' }],
          events: [
            { kind: 'note', duration: 'q', pitch: { step: 'G', octave: 4 } },
            { kind: 'note', duration: 'q', pitch: { step: 'B', octave: 4 } },
          ],
        },
      ],
    });
    expect(repRes.ok).toBe(true);
    score = repRes.score;
    expect(score.measures[0]?.section).toBe('Verse');
    expect(score.measures[0]?.chords.map((c) => [c.tick, c.symbol])).toEqual([
      [0, 'G'],
      [96, 'D7'],
    ]);
    expect(score.measures[0]?.events.reduce((s, e) => s + e.durationTicks, 0)).toBe(192);
    expect(score.measures[0]?.events[2]?.kind).toBe('rest');

    // append_measures
    const appRes = validateAndApplyLLMPatch(score, {
      operation: 'append_measures',
      measures: [
        {
          chords: [{ beat: 1, symbol: 'Em7' }],
          events: [{ kind: 'note', duration: 'w', pitch: { step: 'E', octave: 4 } }],
        },
      ],
    });
    expect(appRes.ok).toBe(true);
    expect(appRes.score.measures).toHaveLength(5);
    expect(appRes.score.measures[4]?.chords[0]?.symbol).toBe('Em7');
    expect(validateScore(appRes.score).valid).toBe(true);
  });

  it('applies exact Gemini prompt JSON Patch schema (index, string timeSignature, scientific pitch, dotted, float beat, error: null)', () => {
    const score = createEmptyScore({ measureCount: 4 });
    const res = validateAndApplyLLMPatch(score, {
      operation: 'replace_measures',
      meta: { keySignature: 'F', timeSignature: '4/4', bpm: 100 },
      measures: [
        {
          index: 0,
          section: 'Verse',
          chords: [
            { beat: 1.0, symbol: 'F' },
            { beat: 2.5, symbol: 'C7' },
          ],
          events: [
            { type: 'note', pitch: 'F4', duration: 'q', dotted: true, tieToNext: false, lyric: '밤' },
            { type: 'note', pitch: 'Bb4', duration: '8', dotted: false, tieToNext: false, lyric: '하' },
            { type: 'rest', duration: 'h', dotted: false },
          ],
        },
      ],
      error: null,
    });

    expect(res.ok).toBe(true);
    expect(res.score.keySignature).toBe('F');
    expect(res.score.bpm).toBe(100);
    const m0 = res.score.measures[0]!;
    expect(m0.section).toBe('Verse');
    expect(m0.chords.map((c) => [c.tick, c.symbol])).toEqual([
      [0, 'F'],
      [72, 'C7'],
    ]);
    expect(m0.events.map((e) => [e.kind, e.durationTicks, e.dots])).toEqual([
      ['note', 72, 1],
      ['note', 24, 0],
      ['rest', 96, 0],
    ]);
    expect(m0.events[1]?.pitch).toEqual({ step: 'B', octave: 4, accidental: 'b' });
    expect(m0.events[0]?.lyric).toBe('밤');
    expect(validateScore(res.score).valid).toBe(true);

    // update_meta with combined measures patch (e.g. "BPM 96 + measure 1 C chord & C4")
    const comboRes = validateAndApplyLLMPatch(createEmptyScore({ measureCount: 4 }), {
      operation: 'update_meta',
      meta: { keySignature: 'C', timeSignature: '4/4', bpm: 96 },
      measures: [
        {
          index: 0,
          chords: [{ beat: 1, symbol: 'C' }],
          events: [
            { type: 'note', duration: 'q', dotted: false, pitch: 'C4', tieToNext: false },
            { type: 'rest', duration: 'h', dotted: true },
          ],
          section: null,
        },
      ],
      error: null,
    });
    expect(comboRes.ok).toBe(true);
    expect(comboRes.score.bpm).toBe(96);
    expect(comboRes.score.measures[0]?.chords[0]?.symbol).toBe('C');
    expect(comboRes.score.measures[0]?.events[0]?.pitch).toEqual({ step: 'C', octave: 4 });
    expect(comboRes.score.measures[0]?.events.reduce((s, e) => s + e.durationTicks, 0)).toBe(192);

    // Other measures remain untouched
    expect(res.score.measures[1]?.section).toBeNull();
  });

  it('rejects error field, beat overflow, invalid pitch strings, non-aligned beat, and out-of-range index without mutating score', () => {
    const score = createEmptyScore({ measureCount: 4 });
    const snapshot = structuredClone(score);

    // Explicit error field
    expect(
      validateAndApplyLLMPatch(score, { operation: 'update_meta', measures: [], error: '모호한 요청입니다.' }).ok,
    ).toBe(false);

    // Beat overflow (5 quarter notes in 4/4)
    expect(
      validateAndApplyLLMPatch(score, {
        operation: 'replace_measures',
        measures: [
          {
            index: 0,
            events: [
              { type: 'note', duration: 'q', dotted: false, pitch: 'C4' },
              { type: 'note', duration: 'q', dotted: false, pitch: 'D4' },
              { type: 'note', duration: 'q', dotted: false, pitch: 'E4' },
              { type: 'note', duration: 'q', dotted: false, pitch: 'F4' },
              { type: 'note', duration: 'q', dotted: false, pitch: 'G4' },
            ],
          },
        ],
        error: null,
      }).ok,
    ).toBe(false);

    // Invalid scientific pitch strings
    expect(parsePatchPitch('H4').ok).toBe(false);
    expect(parsePatchPitch('C##4').ok).toBe(false);
    expect(parsePatchPitch('C9').ok).toBe(false);
    expect(
      validateAndApplyLLMPatch(score, {
        operation: 'replace_measures',
        measures: [
          {
            index: 0,
            events: [{ type: 'note', duration: 'q', dotted: false, pitch: 'H4' }],
          },
        ],
        error: null,
      }).ok,
    ).toBe(false);

    // Non-aligned fractional chord beat
    expect(
      validateAndApplyLLMPatch(score, {
        operation: 'replace_measures',
        measures: [
          {
            index: 0,
            chords: [{ beat: 1.333, symbol: 'C' }],
          },
        ],
        error: null,
      }).ok,
    ).toBe(false);

    // Out-of-range 0-based index
    expect(
      validateAndApplyLLMPatch(score, {
        operation: 'replace_measures',
        measures: [{ index: 4, section: 'Chorus' }],
        error: null,
      }).ok,
    ).toBe(false);

    // Non-existent 1-based measureNumber
    expect(
      validateAndApplyLLMPatch(score, {
        operation: 'replace_measures',
        measures: [{ measureNumber: 9, section: 'Chorus' }],
      }).ok,
    ).toBe(false);

    // Invalid string timeSignature
    expect(
      validateAndApplyLLMPatch(score, {
        operation: 'update_meta',
        meta: { timeSignature: '5/6' },
      }).ok,
    ).toBe(false);

    expect(score).toEqual(snapshot);
  });

  it('summarizes score compactly and handles proxy adapter HTTP/network/parse cases cleanly', async () => {
    const score = createEmptyScore({ measureCount: 4 });
    const summary = summarizeScoreForLLM(score);
    expect(summary.timeSignature).toBe('4/4');
    expect(summary.totalMeasures).toBe(4);
    expect(summary.measures[0]?.index).toBe(0);

    const adapter = createProxyLLMAdapter('/api/gemini-patch');

    // 200 OK
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            operation: 'update_meta',
            meta: { bpm: 96 },
            measures: [],
            error: null,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );
    const okPatch = await adapter.generatePatch('BPM을 96으로 변경', score);
    expect(okPatch.error).toBeNull();
    expect(okPatch.meta?.bpm).toBe(96);

    // 503 missing key
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: 'GEMINI_API_KEY가 설정되지 않았습니다.' }), { status: 503 }),
      ),
    );
    const err503 = await adapter.generatePatch('코드 넣어줘', score);
    expect(err503.error).toContain('GEMINI_API_KEY');

    // 404 static preview
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Not Found', { status: 404 })));
    const err404 = await adapter.generatePatch('코드 넣어줘', score);
    expect(err404.error).toContain('start-editor-ai.bat');

    // Network rejection
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const errNet = await adapter.generatePatch('코드 넣어줘', score);
    expect(errNet.error).toContain('연결할 수 없습니다');

    // Invalid JSON response
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not json', { status: 200 })));
    const errJson = await adapter.generatePatch('코드 넣어줘', score);
    expect(errJson.error).toContain('JSON Patch');
  });

  it('uses desktop BYOK IPC bridge when available and falls back to proxy on web', async () => {
    const score = createEmptyScore({ measureCount: 4 });
    const mockBridge: DesktopAIBridge = {
      isDesktop: true,
      getKeyStatus: async () => ({
        hasKey: true,
        model: 'gemini-3.5-flash-lite',
        encryptionAvailable: true,
      }),
      saveConfig: async () => ({
        ok: true,
        status: { hasKey: true, model: 'gemini-3.5-flash-lite', encryptionAvailable: true },
      }),
      clearApiKey: async () => ({
        ok: true,
        status: { hasKey: false, model: 'gemini-3.5-flash-lite', encryptionAvailable: true },
      }),
      generatePatch: vi.fn().mockResolvedValue({
        operation: 'update_meta',
        meta: { bpm: 88 },
        measures: [],
        error: null,
      }),
      openExternal: async () => true,
    };

    const byokAdapter = createDesktopBYOKLLMAdapter(mockBridge);
    expect(byokAdapter.id).toBe('gemini-desktop-byok');
    const res = await byokAdapter.generatePatch('BPM 88', score);
    expect(res.meta?.bpm).toBe(88);
    expect(mockBridge.generatePatch).toHaveBeenCalledTimes(1);

    // Without window.desktopAI (Node/Web) -> falls back to proxy adapter
    expect(createAutoLLMAdapter().id).toBe('gemini-netlify-proxy');

    // Empty prompt rejected before calling bridge
    const emptyRes = await byokAdapter.generatePatch('   ', score);
    expect(emptyRes.error).toBeTruthy();
    expect(mockBridge.generatePatch).toHaveBeenCalledTimes(1);

    // Client BYOK controller wrapper (Capacitor Android / iPad·iPhone PWA)
    const mockController: AIKeyController = {
      kind: 'capacitor-keystore',
      storageLabel: 'Android 보안 저장소(Keystore) 암호화',
      getKeyStatus: async () => ({
        hasKey: true,
        model: 'gemini-3.5-flash-lite',
        encryptionAvailable: true,
      }),
      saveConfig: async () => ({
        ok: true,
        status: { hasKey: true, model: 'gemini-3.5-flash-lite', encryptionAvailable: true },
      }),
      clearApiKey: async () => ({
        ok: true,
        status: { hasKey: false, model: 'gemini-3.5-flash-lite', encryptionAvailable: true },
      }),
      generatePatch: vi.fn().mockResolvedValue({
        operation: 'update_meta',
        meta: { bpm: 104 },
        measures: [],
        error: null,
      }),
      openExternal: async () => true,
    };
    const clientAdapter = createClientBYOKLLMAdapter(mockController);
    expect(clientAdapter.id).toBe('gemini-capacitor-keystore');
    const cRes = await clientAdapter.generatePatch('BPM 104', score);
    expect(cRes.meta?.bpm).toBe(104);
    expect(sanitizeClientModelName('../evil')).toBe('gemini-3.5-flash-lite');
    expect(sanitizeClientModelName('gemini-3.1-flash-lite')).toBe('gemini-3.1-flash-lite');
  });
});
