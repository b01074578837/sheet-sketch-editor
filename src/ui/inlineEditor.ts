/**
 * 코드 심볼 / 섹션 라벨 / 가사용 경량 인라인 플로팅 입력기.
 * 사이드바 없이 클릭한 위치 바로 위/아래에 나타나 Enter로 저장, Esc로 취소, Tab으로 다음 가사 음표 이동.
 */

export interface InlineEditorRequest {
  xSvg: number;
  ySvg: number;
  viewBoxWidth: number;
  viewBoxHeight: number;
  initialValue: string;
  placeholder: string;
  ariaLabel: string;
  widthPx?: number;
  onCommit: (value: string, moveNext?: boolean) => void;
  onCancel?: () => void;
}

export class InlineFloatingEditor {
  private readonly host: HTMLElement;
  private input: HTMLInputElement | null = null;
  private activeCancel: (() => void) | null = null;

  constructor(host: HTMLElement) {
    this.host = host;
  }

  get isOpen(): boolean {
    return this.input !== null;
  }

  close(): void {
    if (!this.input) return;
    const node = this.input;
    this.input = null;
    this.activeCancel = null;
    node.remove();
  }

  open(req: InlineEditorRequest): void {
    this.close();
    let closed = false;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'inline-floating-input';
    input.value = req.initialValue;
    input.placeholder = req.placeholder;
    input.setAttribute('aria-label', req.ariaLabel);
    input.autocomplete = 'off';
    input.spellcheck = false;

    const leftPct = Math.max(2, Math.min(92, (req.xSvg / req.viewBoxWidth) * 100));
    const topPct = Math.max(2, Math.min(96, (req.ySvg / req.viewBoxHeight) * 100));
    input.style.left = `${leftPct}%`;
    input.style.top = `${topPct}%`;
    input.style.inlineSize = `${req.widthPx ?? 88}px`;

    const finishCommit = (moveNext: boolean): void => {
      if (closed) return;
      closed = true;
      const val = input.value;
      this.close();
      req.onCommit(val, moveNext);
    };

    const finishCancel = (): void => {
      if (closed) return;
      closed = true;
      this.close();
      req.onCancel?.();
    };

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        finishCommit(false);
      } else if (event.key === 'Tab' && !event.isComposing) {
        event.preventDefault();
        finishCommit(!event.shiftKey);
      } else if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault();
        finishCancel();
      }
    });

    let ready = false;
    window.setTimeout(() => {
      ready = true;
    }, 0);

    input.addEventListener('blur', () => {
      if (!ready || closed) return;
      finishCommit(false);
    });

    // 클릭 이벤트가 오선으로 전파되지 않도록 차단
    input.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
    });

    this.activeCancel = finishCancel;
    this.input = input;
    this.host.appendChild(input);
    input.focus();
    input.select();
  }

  cancel(): void {
    this.activeCancel?.();
  }
}
