/**
 * Electron 배포용 데스크톱 앱(BYOK) 전용 Preload IPC 브리지 타입 선언.
 * 웹/Netlify 환경에서는 window.desktopAI가 undefined이므로 기존 서버 프록시로 동작한다.
 */

import type { CompactScoreSummary, LLMPatchPayload } from './llmAdapter';

export interface DesktopAIKeyStatus {
  hasKey: boolean;
  model: string;
  encryptionAvailable: boolean;
}

export interface DesktopAISaveResult {
  ok: boolean;
  error?: string;
  status: DesktopAIKeyStatus;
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
