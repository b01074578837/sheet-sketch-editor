/**
 * 상단 툴바 "파일 ▾" 팝오버 메뉴.
 * - 새 악보 (초기화)
 * - JSON 내보내기 (제목 기반 안전한 파일명 Blob 다운로드)
 * - JSON 불러오기 (<input type="file" accept=".json,application/json">)
 */

export interface FilePopoverCallbacks {
  onNewScore: () => void;
  onExportJson: () => void;
  onImportJsonFile: (file: File) => void;
}

export const FILE_POPOVER_ID = 'file-popover';

export function createFilePopover(
  mount: HTMLElement,
  anchorButtonId: string,
  callbacks: FilePopoverCallbacks,
): HTMLDivElement {
  const pop = document.createElement('div');
  pop.id = FILE_POPOVER_ID;
  pop.setAttribute('popover', 'auto');
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', '파일 및 저장 관리');
  pop.className = 'file-popover';

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.json,application/json';
  fileInput.hidden = true;
  fileInput.setAttribute('aria-label', 'JSON 악보 파일 선택');
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    callbacks.onImportJsonFile(file);
    try {
      pop.hidePopover();
    } catch {
      // ignore if unsupported
    }
  });

  const makeItem = (label: string, hint: string, onClick: () => void, danger = false): HTMLButtonElement => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = danger ? 'fp-item fp-danger' : 'fp-item';
    const text = document.createElement('span');
    text.textContent = label;
    const sub = document.createElement('span');
    sub.className = 'fp-hint';
    sub.textContent = hint;
    btn.append(text, sub);
    btn.addEventListener('click', () => {
      onClick();
    });
    return btn;
  };

  const newBtn = makeItem(
    '새 악보 (초기화)',
    'Ctrl+Z로 1회 복구 가능',
    () => {
      callbacks.onNewScore();
      try {
        pop.hidePopover();
      } catch {
        // ignore
      }
    },
    true,
  );

  const exportBtn = makeItem('JSON 내보내기', '현재 악보를 .json으로 저장', () => {
    callbacks.onExportJson();
    try {
      pop.hidePopover();
    } catch {
      // ignore
    }
  });

  const importBtn = makeItem('JSON 불러오기', '검증 통과 시 반영 (Ctrl+Z 복구 가능)', () => {
    fileInput.click();
  });

  const printBtn = makeItem('A4 인쇄 / PDF', '인쇄 미리보기 열기', () => {
    try {
      pop.hidePopover();
    } catch {
      // ignore
    }
    window.print();
  });

  pop.append(newBtn, exportBtn, importBtn, printBtn, fileInput);

  pop.addEventListener('toggle', (event) => {
    const toggleEv = event as ToggleEvent;
    const trigger = document.getElementById(anchorButtonId);
    if (trigger) {
      trigger.setAttribute('aria-expanded', String(toggleEv.newState === 'open'));
    }
    if (toggleEv.newState !== 'open' || CSS.supports('position-area', 'block-end')) return;
    if (!trigger) return;
    const t = trigger.getBoundingClientRect();
    const p = pop.getBoundingClientRect();
    pop.style.top = `${Math.max(8, t.bottom + 6)}px`;
    pop.style.left = `${Math.max(8, Math.min(t.right - p.width, window.innerWidth - p.width - 8))}px`;
  });

  mount.appendChild(pop);
  return pop;
}
