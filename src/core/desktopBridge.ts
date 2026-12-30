/**
 * 플랫폼 통합 AI 키(BYOK) 컨트롤러 인터페이스 및 Electron IPC 브리지 타입 선언.
 * - Windows Electron(.exe): OS DPAPI(safeStorage) 암호화 저장
 * - Android Capacitor(.apk): Android Keystore 암호화 저장
 * - iPad / iPhone / 웹 PWA: 이 기기 브라우저 localStorage 보관
 */

import type { CompactScoreSummary, LLMPatchPayload } from './llmAdapter';

export interface DesktopAIKeyStatus {
  hasKey: boolean;
  model: string;
  encryptionAvailable: boolean;
  storageLabel?: string;
}

export interface DesktopAISaveResult {
  ok: boolean;
  error?: string;
  status: DesktopAIKeyStatus;
}

export interface AIKeyController {
  readonly kind: 'electron-dpapi' | 'capacitor-keystore' | 'browser-local';
  readonly storageLabel: string;
  getKeyStatus(): Promise<DesktopAIKeyStatus>;
  saveConfig(payload: { apiKey?: string; model?: string }): Promise<DesktopAISaveResult>;
  clearApiKey(): Promise<DesktopAISaveResult>;
  generatePatch(prompt: string, score: CompactScoreSummary): Promise<LLMPatchPayload>;
  openExternal(url: string): Promise<boolean>;
}

export interface DesktopAIBridge {
  readonly isDesktop: true;
  getKeyStatus(): Promise<DesktopAIKeyStatus>;
  saveConfig(payload: { apiKey?: string; model?: string }): Promise<DesktopAISaveResult>;
  clearApiKey(): Promise<DesktopAISaveResult>;
  generatePatch(prompt: string, score: CompactScoreSummary): Promise<LLMPatchPayload>;
  openExternal(url: string): Promise<boolean>;
}

declare global {
  interface Window {
    desktopAI?: DesktopAIBridge;
  }
}

export function getDesktopBridge(): DesktopAIBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return window.desktopAI?.isDesktop ? window.desktopAI : undefined;
}

export function wrapElectronBridgeAsController(bridge: DesktopAIBridge): AIKeyController {
  return {
    kind: 'electron-dpapi',
    storageLabel: 'Windows DPAPI 암호화 저장',
    getKeyStatus: async () => ({
      ...(await bridge.getKeyStatus()),
      storageLabel: 'Windows DPAPI 암호화 저장',
    }),
    saveConfig: (payload) => bridge.saveConfig(payload),
    clearApiKey: () => bridge.clearApiKey(),
    generatePatch: (prompt, score) => bridge.generatePatch(prompt, score),
    openExternal: (url) => bridge.openExternal(url),
  };
}
