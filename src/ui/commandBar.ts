/**
 * 하단 고정 규칙 기반 프롬프트 명령 바 + 도움말 토글 + 상태/좌표 표시.
 * - Enter: 명령 실행 (한글 IME 안전)
 * - ArrowUp / ArrowDown: 최근 입력 명령 히스토리 탐색
 * - ? 도움말 토글: commandParser.ts의 COMMAND_HELP_LINES와 동일 규칙 노출
 */

import { COMMAND_HELP_LINES } from '../core/commandParser';
import type { AIKeyController } from '../core/desktopBridge';

export type CommandMode = 'local' | 'ai';

export interface CommandBarCallbacks {
  onSubmitCommand: (raw: string, mode: CommandMode) => boolean | Promise<boolean>;
  onModeChange?: (mode: CommandMode) => void;
}

export interface CommandBarOptions {
  aiKeyController?: AIKeyController;
}

export interface CommandBarHandle {
  setStatus: (message: string, tone?: 'normal' | 'error') => void;
  setCursorText: (text: string) => void;
  focusInput: () => void;
  openKeyDialog: () => void;
}

const HELP_POPOVER_ID = 'command-help-popover';
const AI_KEY_POPOVER_ID = 'ai-key-popover';
const AI_KEY_HELP_URL = 'https://aistudio.google.com/apikey';
const MAX_CMD_HISTORY = 50;

export function createCommandBar(
  mount: HTMLElement,
  callbacks: CommandBarCallbacks,
  options?: CommandBarOptions,
): CommandBarHandle {
  const aiKeyController = options?.aiKeyController;
  mount.innerHTML = '';

  const inner = document.createElement('div');
  inner.className = 'bottom-inner';

  // 상단 얇은 상태/좌표 행
  const statusRow = document.createElement('div');
  statusRow.className = 'cmd-status-row';

  const statusReadout = document.createElement('p');
  statusReadout.id = 'status-readout';
  statusReadout.className = 'status-readout';
  statusReadout.setAttribute('role', 'status');
  statusReadout.setAttribute('aria-live', 'polite');
  statusReadout.textContent = '빈 오선에 마우스를 올리면 미리보기 음표가 표시됩니다. 클릭하여 입력하세요.';

  const cursorReadout = document.createElement('p');
  cursorReadout.id = 'cursor-readout';
  cursorReadout.className = 'cursor-readout';
  cursorReadout.setAttribute('aria-label', '현재 위치 정보');
  cursorReadout.textContent = '—';

  statusRow.append(statusReadout, cursorReadout);

  // 모드 토글 ("로컬" / "AI(미연결)")
  let currentMode: CommandMode = 'local';
  const modeGroup = document.createElement('div');
  modeGroup.className = 'cmd-mode-group';
  modeGroup.setAttribute('role', 'group');
  modeGroup.setAttribute('aria-label', '명령 파서 모드');

  const localModeBtn = document.createElement('button');
  localModeBtn.type = 'button';
  localModeBtn.className = 'cmd-mode-btn';
  localModeBtn.setAttribute('aria-pressed', 'true');
  localModeBtn.textContent = '로컬';

  const aiModeBtn = document.createElement('button');
  aiModeBtn.type = 'button';
  aiModeBtn.className = 'cmd-mode-btn';
  aiModeBtn.setAttribute('aria-pressed', 'false');
  aiModeBtn.title = aiKeyController
    ? `Gemini AI (BYOK — ${aiKeyController.storageLabel})`
    : 'Gemini AI 프록시(/api/gemini-patch) — 서버에서 JSON Patch 변환';
  aiModeBtn.textContent = 'AI';

  const setMode = (next: CommandMode): void => {
    currentMode = next;
    localModeBtn.setAttribute('aria-pressed', String(next === 'local'));
    aiModeBtn.setAttribute('aria-pressed', String(next === 'ai'));
    if (next === 'ai') {
      input.placeholder =
        'AI 자연어 지시 (예: 1마디에 C장조 아르페지오 넣고 코드 C 붙여줘  ·  F키로 바꾸고 BPM 92)';
      statusReadout.textContent = aiKeyController
        ? `AI 모드(BYOK) — 등록된 내 Gemini API 키(${aiKeyController.storageLabel})로 변환하고 192틱 검증 후 반영합니다.`
        : 'AI 모드 — 자연어 지시를 서버 프록시(/api/gemini-patch)로 변환하고 192틱 검증 후 반영합니다.';
      statusReadout.dataset.tone = 'normal';
    } else {
      input.placeholder =
        '명령 입력 (예: 1-4마디 코드 C | Am | F | G  ·  1마디 섹션 Verse  ·  1마디 C4:4 E4:4 G4:4 C5:4)';
    }
    callbacks.onModeChange?.(next);
  };

  localModeBtn.addEventListener('click', () => setMode('local'));
  aiModeBtn.addEventListener('click', () => setMode('ai'));
  modeGroup.append(localModeBtn, aiModeBtn);

  // 하단 고정 명령 입력 행
  const promptRow = document.createElement('div');
  promptRow.className = 'cmd-prompt-row';

  const promptPrefix = document.createElement('label');
  promptPrefix.className = 'cmd-prefix';
  promptPrefix.htmlFor = 'command-input';
  promptPrefix.textContent = '>';
  promptPrefix.setAttribute('aria-label', '명령 입력');

  const input = document.createElement('input');
  input.id = 'command-input';
  input.type = 'text';
  input.className = 'cmd-input';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.placeholder =
    '명령 입력 (예: 1-4마디 코드 C | Am | F | G  ·  1마디 섹션 Verse  ·  1마디 C4:4 E4:4 G4:4 C5:4)';
  input.setAttribute('aria-label', '로컬 악보 명령 입력');

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'cmd-btn cmd-run-btn';
  runBtn.textContent = '실행';

  const helpBtn = document.createElement('button');
  helpBtn.id = 'command-help-trigger';
  helpBtn.type = 'button';
  helpBtn.className = 'cmd-btn cmd-help-btn';
  helpBtn.setAttribute('aria-label', '명령 문법 도움말');
  helpBtn.setAttribute('aria-haspopup', 'dialog');
  helpBtn.setAttribute('aria-expanded', 'false');
  helpBtn.setAttribute('popovertarget', HELP_POPOVER_ID);
  helpBtn.title = '명령 문법 도움말';
  helpBtn.textContent = '?';

  let keyBtn: HTMLButtonElement | null = null;
  let keyPop: HTMLDivElement | null = null;

  if (aiKeyController) {
    keyBtn = document.createElement('button');
    keyBtn.id = 'ai-key-trigger';
    keyBtn.type = 'button';
    keyBtn.className = 'cmd-btn cmd-key-btn';
    keyBtn.setAttribute('aria-label', 'Gemini API 키 설정');
    keyBtn.setAttribute('aria-haspopup', 'dialog');
    keyBtn.setAttribute('aria-expanded', 'false');
    keyBtn.setAttribute('popovertarget', AI_KEY_POPOVER_ID);
    keyBtn.title = `내 Gemini API 키 설정 (${aiKeyController.storageLabel})`;
    keyBtn.textContent = '키';
    promptRow.append(modeGroup, keyBtn, promptPrefix, input, runBtn, helpBtn);
  } else {
    promptRow.append(modeGroup, promptPrefix, input, runBtn, helpBtn);
  }
  inner.append(statusRow, promptRow);
  mount.appendChild(inner);

  if (aiKeyController && keyBtn) {
    keyPop = document.createElement('div');
    keyPop.id = AI_KEY_POPOVER_ID;
    keyPop.setAttribute('popover', 'auto');
    keyPop.setAttribute('role', 'dialog');
    keyPop.setAttribute('aria-label', 'Gemini API 키 설정 (BYOK)');
    keyPop.className = 'cmd-help-popover ai-key-popover';

    const title = document.createElement('h2');
    title.className = 'cmd-help-title';
    title.textContent = '내 Gemini API 키 설정 (BYOK)';

    const statusLine = document.createElement('p');
    statusLine.className = 'ai-key-status';
    statusLine.textContent = '상태 확인 중…';

    const keyLabel = document.createElement('label');
    keyLabel.htmlFor = 'ai-key-input';
    keyLabel.className = 'ai-key-label';
    keyLabel.textContent = `Gemini API 키 (${aiKeyController.storageLabel})`;

    const keyInput = document.createElement('input');
    keyInput.id = 'ai-key-input';
    keyInput.type = 'password';
    keyInput.className = 'cmd-input ai-key-input';
    keyInput.autocomplete = 'off';
    keyInput.spellcheck = false;
    keyInput.placeholder = 'Google AI Studio API 키 붙여넣기';

    const modelLabel = document.createElement('label');
    modelLabel.htmlFor = 'ai-model-select';
    modelLabel.className = 'ai-key-label';
    modelLabel.textContent = '모델';

    const modelSelect = document.createElement('select');
    modelSelect.id = 'ai-model-select';
    modelSelect.className = 'cmd-input ai-key-select';
    for (const opt of [
      { value: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite (빠름 · 권장)' },
      { value: 'gemini-3.1-flash-lite', label: 'gemini-3.1-flash-lite (초경량)' },
      { value: 'gemini-helium', label: 'gemini-helium (혼잡 시 자동 폴백)' },
    ]) {
      const optionEl = document.createElement('option');
      optionEl.value = opt.value;
      optionEl.textContent = opt.label;
      modelSelect.appendChild(optionEl);
    }

    const actions = document.createElement('div');
    actions.className = 'ai-key-actions';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'cmd-btn cmd-run-btn';
    saveBtn.textContent = '저장';

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'cmd-btn';
    clearBtn.textContent = '키 삭제';

    const getKeyLink = document.createElement('button');
    getKeyLink.type = 'button';
    getKeyLink.className = 'cmd-btn ai-key-link-btn';
    getKeyLink.textContent = '키 발급 페이지 ↗';

    actions.append(saveBtn, clearBtn, getKeyLink);

    const feedback = document.createElement('p');
    feedback.className = 'cmd-help-note';
    feedback.textContent =
      aiKeyController.kind === 'browser-local'
        ? '키는 개발자 서버가 아닌 이 기기 브라우저에만 저장됩니다. 공용 PC/태블릿에서는 사용 후 삭제하세요.'
        : `키는 외부 중계 서버가 아닌 이 기기의 ${aiKeyController.storageLabel}에만 보관됩니다.`;

    const applyStatusUI = (st: { hasKey: boolean; model: string; encryptionAvailable: boolean }): void => {
      keyBtn!.dataset.configured = st.hasKey ? 'true' : 'false';
      statusLine.dataset.configured = st.hasKey ? 'true' : 'false';
      statusLine.textContent = !st.encryptionAvailable
        ? '보안 저장소 사용 불가'
        : st.hasKey
          ? `저장됨 (${st.model})`
          : '키 미등록 — AI 사용 전에 키를 입력하세요.';
      if ([...modelSelect.options].some((o) => o.value === st.model)) {
        modelSelect.value = st.model;
      }
      clearBtn.disabled = !st.hasKey;
    };

    const refreshStatus = (): void => {
      void aiKeyController.getKeyStatus().then(applyStatusUI).catch(() => {
        statusLine.textContent = '키 상태를 불러오지 못했습니다.';
      });
    };

    saveBtn.addEventListener('click', () => {
      saveBtn.disabled = true;
      const enteredKey = keyInput.value.trim();
      void aiKeyController
        .saveConfig({
          ...(enteredKey ? { apiKey: enteredKey } : {}),
          model: modelSelect.value,
        })
        .then((res) => {
          applyStatusUI(res.status);
          if (res.ok) {
            keyInput.value = '';
            feedback.textContent = enteredKey
              ? 'API 키와 모델 설정을 저장했습니다.'
              : '모델 설정을 저장했습니다.';
            statusReadout.textContent = feedback.textContent;
            statusReadout.dataset.tone = 'normal';
          } else {
            feedback.textContent = res.error ?? '저장에 실패했습니다.';
          }
        })
        .finally(() => {
          saveBtn.disabled = false;
        });
    });

    clearBtn.addEventListener('click', () => {
      void aiKeyController.clearApiKey().then((res) => {
        applyStatusUI(res.status);
        keyInput.value = '';
        feedback.textContent = res.ok ? '저장된 API 키를 삭제했습니다.' : (res.error ?? '삭제 실패');
      });
    });

    getKeyLink.addEventListener('click', () => {
      void aiKeyController.openExternal(AI_KEY_HELP_URL);
    });

    const triggerEl = keyBtn;
    const popEl = keyPop;
    popEl.addEventListener('toggle', (event) => {
      const toggleEv = event as ToggleEvent;
      triggerEl.setAttribute('aria-expanded', String(toggleEv.newState === 'open'));
      if (toggleEv.newState === 'open') {
        refreshStatus();
        if (!CSS.supports('position-area', 'block-start')) {
          const t = triggerEl.getBoundingClientRect();
          const p = popEl.getBoundingClientRect();
          popEl.style.top = `${Math.max(8, t.top - p.height - 8)}px`;
          popEl.style.left = `${Math.max(8, Math.min(t.left, window.innerWidth - p.width - 8))}px`;
        }
      }
    });

    keyPop.append(title, statusLine, keyLabel, keyInput, modelLabel, modelSelect, actions, feedback);
    document.body.appendChild(keyPop);
    refreshStatus();
  }

  // 도움말 팝오버 (commandParser.ts의 COMMAND_HELP_LINES 단일 출처)
  const helpPop = document.createElement('div');
  helpPop.id = HELP_POPOVER_ID;
  helpPop.setAttribute('popover', 'auto');
  helpPop.setAttribute('role', 'dialog');
  helpPop.setAttribute('aria-label', '로컬 명령 파서 문법 안내');
  helpPop.className = 'cmd-help-popover';

  const helpTitle = document.createElement('h2');
  helpTitle.className = 'cmd-help-title';
  helpTitle.textContent = '로컬 명령 문법 안내 (외부 API 없음)';
  helpPop.appendChild(helpTitle);

  const list = document.createElement('dl');
  list.className = 'cmd-help-list';
  for (const item of COMMAND_HELP_LINES) {
    const dt = document.createElement('dt');
    const code = document.createElement('code');
    code.textContent = item.syntax;
    dt.appendChild(code);

    const dd = document.createElement('dd');
    const ex = document.createElement('span');
    ex.className = 'cmd-help-example';
    ex.textContent = `예: ${item.example}`;
    const desc = document.createElement('span');
    desc.className = 'cmd-help-desc';
    desc.textContent = item.description;
    dd.append(ex, desc);
    list.append(dt, dd);
  }
  helpPop.appendChild(list);

  const note = document.createElement('p');
  note.className = 'cmd-help-note';
  note.textContent = 'Enter 실행 · ↑/↓ 최근 명령 탐색 · Space 재생은 명령창 밖에서만 동작';
  helpPop.appendChild(note);

  helpPop.addEventListener('toggle', (event) => {
    const toggleEv = event as ToggleEvent;
    helpBtn.setAttribute('aria-expanded', String(toggleEv.newState === 'open'));
    if (toggleEv.newState !== 'open' || CSS.supports('position-area', 'block-start')) return;
    const t = helpBtn.getBoundingClientRect();
    const p = helpPop.getBoundingClientRect();
    helpPop.style.top = `${Math.max(8, t.top - p.height - 8)}px`;
    helpPop.style.left = `${Math.max(8, Math.min(t.right - p.width, window.innerWidth - p.width - 8))}px`;
  });

  document.body.appendChild(helpPop);

  // 명령 히스토리 상태
  const cmdHistory: string[] = [];
  let historyIndex = -1; // -1 = 새 입력(draft)
  let draftBeforeHistory = '';
  let isSubmitting = false;

  const setPendingState = (pending: boolean): void => {
    isSubmitting = pending;
    runBtn.disabled = pending;
    input.disabled = pending;
    localModeBtn.disabled = pending;
    aiModeBtn.disabled = pending;
    runBtn.textContent = pending ? '변환 중…' : '실행';
  };

  const pushHistory = (raw: string): void => {
    if (cmdHistory[cmdHistory.length - 1] !== raw) {
      cmdHistory.push(raw);
      if (cmdHistory.length > MAX_CMD_HISTORY) cmdHistory.shift();
    }
    historyIndex = -1;
    draftBeforeHistory = '';
  };

  const submit = (): void => {
    if (isSubmitting) return;
    const raw = input.value.trim();
    if (!raw) {
      statusReadout.textContent =
        currentMode === 'ai' ? 'AI에게 전달할 지시를 입력하세요.' : '실행할 명령을 입력하세요.';
      statusReadout.dataset.tone = 'error';
      return;
    }

    const result = callbacks.onSubmitCommand(raw, currentMode);
    if (result instanceof Promise) {
      setPendingState(true);
      void result
        .then((ok) => {
          pushHistory(raw);
          if (ok) {
            input.value = '';
          }
        })
        .catch(() => {
          statusReadout.textContent = '명령 실행 중 오류가 발생했습니다.';
          statusReadout.dataset.tone = 'error';
        })
        .finally(() => {
          setPendingState(false);
          if (!keyPop?.matches(':popover-open')) {
            input.focus();
          }
        });
      return;
    }

    pushHistory(raw);
    if (result) {
      input.value = '';
    }
  };

  runBtn.addEventListener('click', submit);

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      submit();
      return;
    }

    if (event.key === 'ArrowUp' && !event.isComposing) {
      if (cmdHistory.length === 0) return;
      event.preventDefault();
      if (historyIndex === -1) {
        draftBeforeHistory = input.value;
        historyIndex = cmdHistory.length - 1;
      } else if (historyIndex > 0) {
        historyIndex -= 1;
      }
      input.value = cmdHistory[historyIndex] ?? '';
      return;
    }

    if (event.key === 'ArrowDown' && !event.isComposing) {
      if (historyIndex === -1) return;
      event.preventDefault();
      if (historyIndex < cmdHistory.length - 1) {
        historyIndex += 1;
        input.value = cmdHistory[historyIndex] ?? '';
      } else {
        historyIndex = -1;
        input.value = draftBeforeHistory;
      }
      return;
    }

    if (event.key === 'Escape' && !event.isComposing) {
      input.blur();
    }
  });

  return {
    setStatus: (message, tone = 'normal') => {
      statusReadout.textContent = message;
      statusReadout.dataset.tone = tone;
    },
    setCursorText: (text) => {
      cursorReadout.textContent = text;
    },
    focusInput: () => {
      input.focus();
    },
    openKeyDialog: () => {
      if (!keyPop || typeof keyPop.showPopover !== 'function') return;
      try {
        (keyPop as HTMLDivElement & { showPopover: (opts?: { source?: Element }) => void }).showPopover(
          keyBtn ? { source: keyBtn } : undefined,
        );
      } catch {
        keyPop.showPopover();
      }
      const keyInputEl = keyPop.querySelector<HTMLInputElement>('#ai-key-input');
      keyInputEl?.focus();
    },
  };
}
