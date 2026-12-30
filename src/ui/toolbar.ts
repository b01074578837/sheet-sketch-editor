/**
 * 상단 1줄 컴팩트 툴바 (ARIA toolbar + focusgroup + 미지원 브라우저 roving-tabindex 폴백).
 */

import {
  type AccidentalType,
  type InputDuration,
  type KeySignature,
  type TimeSignature,
  MAX_BPM,
  MIN_BPM,
  SUPPORTED_KEY_SIGNATURES,
  TIME_SIGNATURE_PRESETS,
  formatTimeSignature,
} from '../core/schema';

export interface ToolbarState {
  duration: InputDuration;
  dots: 0 | 1;
  isRest: boolean;
  accidental: AccidentalType | undefined;
  selectedNoteAccidental: AccidentalType | undefined;
  selectedNoteTied: boolean;
  slurPending: boolean;
  hasSelectedNote: boolean;
  chordMode: boolean;
  showLyrics: boolean;
  tapToPlace: boolean;
  isPlaying: boolean;
  metronomeEnabled: boolean;
  activeMeasureLabel: string;
  keySignature: KeySignature;
  timeSignature: TimeSignature;
  bpm: number;
  canUndo: boolean;
  canRedo: boolean;
  zoom: number;
  measuresPerLine: 2 | 4;
  measureCount: number;
}

export interface ToolbarCallbacks {
  onSelectDuration: (duration: InputDuration) => void;
  onToggleDot: () => void;
  onToggleRest: () => void;
  onToggleAccidental: (acc: AccidentalType) => void;
  onToggleTie: () => void;
  onToggleSlurMode: () => void;
  onToggleChordMode: () => void;
  onToggleLyrics: () => void;
  onToggleTapToPlace: () => void;
  onTogglePlay: () => void;
  onToggleMetronome: () => void;
  onChangeKey: (key: KeySignature) => void;
  onChangeTimeInput: (rawValue: string) => void;
  onChangeBpm: (rawValue: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onDeleteSelected: () => void;
  onZoomChange: (delta: number) => void;
  onZoomReset: () => void;
  onToggleMeasuresPerLine: () => void;
}

export const MEASURE_TRIGGER_ID = 'measure-menu-trigger';
export const FILE_TRIGGER_ID = 'file-menu-trigger';

export interface ToolbarHandle {
  update: (state: ToolbarState) => void;
  element: HTMLDivElement;
}

const NOTE_ICONS: Record<InputDuration, string> = {
  w: `<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18"><ellipse cx="12" cy="13" rx="6.2" ry="4.4" fill="none" stroke="currentColor" stroke-width="2" transform="rotate(-14 12 13)"/></svg>`,
  h: `<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18"><ellipse cx="10" cy="16" rx="5" ry="3.7" fill="none" stroke="currentColor" stroke-width="2" transform="rotate(-18 10 16)"/><line x1="14.5" y1="15.2" x2="14.5" y2="4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
  q: `<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18"><ellipse cx="10" cy="16" rx="5" ry="3.7" fill="currentColor" transform="rotate(-18 10 16)"/><line x1="14.5" y1="15.2" x2="14.5" y2="4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
  '8': `<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18"><ellipse cx="9" cy="16.5" rx="4.7" ry="3.5" fill="currentColor" transform="rotate(-18 9 16.5)"/><line x1="13.2" y1="15.7" x2="13.2" y2="4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M13.2 4.5 Q19.5 7 18.2 13.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
  '16': `<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18"><ellipse cx="8.5" cy="17" rx="4.4" ry="3.3" fill="currentColor" transform="rotate(-18 8.5 17)"/><line x1="12.5" y1="16.2" x2="12.5" y2="3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M12.5 4 Q19 6.3 17.5 11.5 M12.5 8.2 Q19 10.5 17.5 15.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
  '32': `<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18"><ellipse cx="8" cy="17.5" rx="4.2" ry="3.1" fill="currentColor" transform="rotate(-18 8 17.5)"/><line x1="11.8" y1="16.7" x2="11.8" y2="2.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M11.8 3 Q18.5 5 17.2 9.2 M11.8 6.8 Q18.5 8.8 17.2 13 M11.8 10.6 Q18.5 12.6 17.2 16.8" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"/></svg>`,
};

const DURATION_ITEMS: Array<{ duration: InputDuration; label: string; key: string }> = [
  { duration: 'w', label: '온음표 (1)', key: '1' },
  { duration: 'h', label: '2분음표 (2)', key: '2' },
  { duration: 'q', label: '4분음표 (3)', key: '3' },
  { duration: '8', label: '8분음표 (4)', key: '4' },
  { duration: '16', label: '16분음표 (5)', key: '5' },
  { duration: '32', label: '32분음표 (6)', key: '6' },
];

function createSeparator(): HTMLSpanElement {
  const sep = document.createElement('span');
  sep.setAttribute('role', 'separator');
  sep.setAttribute('aria-orientation', 'vertical');
  sep.className = 'tb-sep';
  return sep;
}

function createGroup(label: string): HTMLDivElement {
  const group = document.createElement('div');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  group.className = 'tb-group';
  return group;
}

function installFocusgroupFallback(bar: HTMLElement): void {
  if ('focusGroup' in HTMLElement.prototype) return;

  const getControls = (): HTMLElement[] =>
    Array.from(bar.querySelectorAll<HTMLElement>('button, select, input'));

  const items = getControls();
  items.forEach((el, idx) => {
    el.tabIndex = idx === 0 ? 0 : -1;
  });

  bar.addEventListener('focusin', (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    const currentItems = getControls();
    if (!currentItems.includes(target)) return;
    currentItems.forEach((el) => {
      el.tabIndex = el === target ? 0 : -1;
    });
  });

  bar.addEventListener('keydown', (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.tagName === 'INPUT' || target.tagName === 'SELECT') return;

    const currentItems = getControls();
    const index = currentItems.indexOf(target);
    if (index === -1) return;

    const rtl = getComputedStyle(bar).direction === 'rtl';
    let nextIndex: number | null = null;

    if (event.key === 'ArrowRight') {
      nextIndex = (index + (rtl ? -1 : 1) + currentItems.length) % currentItems.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index + (rtl ? 1 : -1) + currentItems.length) % currentItems.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = currentItems.length - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      currentItems[nextIndex]?.focus();
    }
  });
}

export function createToolbar(mount: HTMLElement, callbacks: ToolbarCallbacks): ToolbarHandle {
  const bar = document.createElement('div');
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('focusgroup', 'toolbar wrap');
  bar.setAttribute('aria-label', '악보 편집 도구');
  bar.setAttribute('aria-controls', 'score-stage');
  bar.className = 'toolbar';

  // 1. 음표 길이 그룹 (온 ~ 32분)
  const durationGroup = createGroup('음표 길이');
  const durationButtons = new Map<InputDuration, HTMLButtonElement>();
  for (const item of DURATION_ITEMS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tb-btn tb-icon-btn';
    btn.setAttribute('aria-label', item.label);
    btn.setAttribute('aria-pressed', 'false');
    btn.title = item.label;
    btn.innerHTML = `${NOTE_ICONS[item.duration]}<span class="tb-key" aria-hidden="true">${item.key}</span>`;
    btn.addEventListener('click', () => callbacks.onSelectDuration(item.duration));
    durationButtons.set(item.duration, btn);
    durationGroup.appendChild(btn);
  }
  bar.appendChild(durationGroup);
  bar.appendChild(createSeparator());

  // 2. 점음표 / 쉼표 / 임시표 / 붙임줄 / 이음줄
  const modifierGroup = createGroup('기호 및 임시표');

  const dotBtn = document.createElement('button');
  dotBtn.type = 'button';
  dotBtn.className = 'tb-btn';
  dotBtn.setAttribute('aria-label', '점음표 (.)');
  dotBtn.setAttribute('aria-pressed', 'false');
  dotBtn.title = '점음표 (.)';
  dotBtn.textContent = '점·';
  dotBtn.addEventListener('click', () => callbacks.onToggleDot());
  modifierGroup.appendChild(dotBtn);

  const restBtn = document.createElement('button');
  restBtn.type = 'button';
  restBtn.className = 'tb-btn';
  restBtn.setAttribute('aria-label', '쉼표 입력 (R)');
  restBtn.setAttribute('aria-pressed', 'false');
  restBtn.title = '쉼표 입력 (R)';
  restBtn.textContent = '쉼표';
  restBtn.addEventListener('click', () => callbacks.onToggleRest());
  modifierGroup.appendChild(restBtn);

  const accDefs: Array<{ acc: AccidentalType; symbol: string; label: string }> = [
    { acc: '#', symbol: '♯', label: '샵 (#)' },
    { acc: 'b', symbol: '♭', label: '플랫 (B)' },
    { acc: 'n', symbol: '♮', label: '제자리표 (N)' },
  ];
  const accButtons = new Map<AccidentalType, HTMLButtonElement>();
  for (const def of accDefs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tb-btn tb-symbol-btn';
    btn.setAttribute('aria-label', def.label);
    btn.setAttribute('aria-pressed', 'false');
    btn.title = def.label;
    btn.textContent = def.symbol;
    btn.addEventListener('click', () => callbacks.onToggleAccidental(def.acc));
    accButtons.set(def.acc, btn);
    modifierGroup.appendChild(btn);
  }

  const tieBtn = document.createElement('button');
  tieBtn.type = 'button';
  tieBtn.className = 'tb-btn';
  tieBtn.setAttribute('aria-label', '붙임줄 (T)');
  tieBtn.setAttribute('aria-pressed', 'false');
  tieBtn.title = '붙임줄 연결/해제 (T): 동일 음높이 인접 음표';
  tieBtn.textContent = '붙임';
  tieBtn.addEventListener('click', () => {
    if (tieBtn.getAttribute('aria-disabled') === 'true') return;
    callbacks.onToggleTie();
  });
  modifierGroup.appendChild(tieBtn);

  const slurBtn = document.createElement('button');
  slurBtn.type = 'button';
  slurBtn.className = 'tb-btn tb-slur-btn';
  slurBtn.setAttribute('aria-label', '이음줄 (S)');
  slurBtn.setAttribute('aria-pressed', 'false');
  slurBtn.title = '이음줄 연결/해제 (S): 시작 음표 선택 후 끝 음표 클릭';
  slurBtn.textContent = '이음';
  slurBtn.addEventListener('click', () => {
    if (slurBtn.getAttribute('aria-disabled') === 'true') return;
    callbacks.onToggleSlurMode();
  });
  modifierGroup.appendChild(slurBtn);

  bar.appendChild(modifierGroup);
  bar.appendChild(createSeparator());

  // 2.5 코드 입력 / 가사 표시 토글
  const leadGroup = createGroup('코드 및 가사');

  const chordBtn = document.createElement('button');
  chordBtn.type = 'button';
  chordBtn.className = 'tb-btn tb-chord-btn';
  chordBtn.setAttribute('aria-label', '코드 입력 토글');
  chordBtn.setAttribute('aria-pressed', 'false');
  chordBtn.title = '코드 입력 토글 (켜고 마디 상단 클릭으로 코드 추가/수정/삭제)';
  chordBtn.textContent = '코드';
  chordBtn.addEventListener('click', () => callbacks.onToggleChordMode());
  leadGroup.appendChild(chordBtn);

  const lyricBtn = document.createElement('button');
  lyricBtn.type = 'button';
  lyricBtn.className = 'tb-btn';
  lyricBtn.setAttribute('aria-label', '가사 표시 및 편집 토글');
  lyricBtn.setAttribute('aria-pressed', 'false');
  lyricBtn.title = '가사 표시 ON/OFF (켜면 음표 하단 클릭으로 가사 입력)';
  lyricBtn.textContent = '가사';
  lyricBtn.addEventListener('click', () => callbacks.onToggleLyrics());
  leadGroup.appendChild(lyricBtn);

  const tapBtn = document.createElement('button');
  tapBtn.type = 'button';
  tapBtn.className = 'tb-btn tb-tap-btn';
  tapBtn.setAttribute('aria-label', '탭해서 바로 찍기');
  tapBtn.setAttribute('aria-pressed', 'false');
  tapBtn.title = '호버 없는 태블릿/S펜용: 켜면 첫 탭으로 즉시 입력, 끄면 첫 탭 미리보기 후 두 번째 탭 입력';
  tapBtn.textContent = '바로찍기';
  tapBtn.addEventListener('click', () => callbacks.onToggleTapToPlace());
  leadGroup.appendChild(tapBtn);

  bar.appendChild(leadGroup);
  bar.appendChild(createSeparator());

  // 3. 조표 / 자유 박자표 입력 / BPM
  const metaGroup = createGroup('조표 박자표 BPM');

  const keySelect = document.createElement('select');
  keySelect.className = 'tb-select';
  keySelect.setAttribute('aria-label', '조표');
  keySelect.title = '조표 선택';
  for (const key of SUPPORTED_KEY_SIGNATURES) {
    const opt = document.createElement('option');
    opt.value = key;
    opt.textContent = key;
    keySelect.appendChild(opt);
  }
  keySelect.addEventListener('change', () => {
    callbacks.onChangeKey(keySelect.value as KeySignature);
  });
  metaGroup.appendChild(keySelect);

  const timeList = document.createElement('datalist');
  timeList.id = 'time-signature-presets';
  for (const ts of TIME_SIGNATURE_PRESETS) {
    const opt = document.createElement('option');
    opt.value = formatTimeSignature(ts);
    timeList.appendChild(opt);
  }
  metaGroup.appendChild(timeList);

  const timeInput = document.createElement('input');
  timeInput.type = 'text';
  timeInput.className = 'tb-time-input';
  timeInput.setAttribute('list', timeList.id);
  timeInput.setAttribute('aria-label', '박자표 직접 입력');
  timeInput.setAttribute('inputmode', 'text');
  timeInput.title = '박자표 직접 입력 (분자 1~32 / 분모 1·2·4·8·16·32, 예: 7/4, 12/8, 15/16, 7/32)';
  timeInput.placeholder = '4/4';
  timeInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      callbacks.onChangeTimeInput(timeInput.value);
      timeInput.blur();
    }
  });
  timeInput.addEventListener('change', () => {
    callbacks.onChangeTimeInput(timeInput.value);
  });
  metaGroup.appendChild(timeInput);

  const bpmLabel = document.createElement('label');
  bpmLabel.className = 'tb-bpm-wrap';
  const bpmTag = document.createElement('span');
  bpmTag.textContent = '♩=';
  bpmTag.setAttribute('aria-hidden', 'true');
  const bpmInput = document.createElement('input');
  bpmInput.type = 'number';
  bpmInput.className = 'tb-bpm-input';
  bpmInput.min = String(MIN_BPM);
  bpmInput.max = String(MAX_BPM);
  bpmInput.step = '1';
  bpmInput.setAttribute('aria-label', 'BPM');
  bpmInput.title = `BPM (${MIN_BPM}~${MAX_BPM})`;
  bpmInput.addEventListener('change', () => callbacks.onChangeBpm(bpmInput.value));
  bpmLabel.appendChild(bpmTag);
  bpmLabel.appendChild(bpmInput);
  metaGroup.appendChild(bpmLabel);

  bar.appendChild(metaGroup);
  bar.appendChild(createSeparator());

  // 4. 편집 (Undo / Redo / Delete / +4마디)
  const editGroup = createGroup('편집');

  const undoBtn = document.createElement('button');
  undoBtn.type = 'button';
  undoBtn.className = 'tb-btn';
  undoBtn.setAttribute('aria-label', '실행 취소 (Ctrl+Z)');
  undoBtn.title = '실행 취소 (Ctrl+Z)';
  undoBtn.textContent = '↶';
  undoBtn.addEventListener('click', () => {
    if (undoBtn.getAttribute('aria-disabled') === 'true') return;
    callbacks.onUndo();
  });
  editGroup.appendChild(undoBtn);

  const redoBtn = document.createElement('button');
  redoBtn.type = 'button';
  redoBtn.className = 'tb-btn';
  redoBtn.setAttribute('aria-label', '다시 실행 (Ctrl+Shift+Z)');
  redoBtn.title = '다시 실행 (Ctrl+Shift+Z)';
  redoBtn.textContent = '↷';
  redoBtn.addEventListener('click', () => {
    if (redoBtn.getAttribute('aria-disabled') === 'true') return;
    callbacks.onRedo();
  });
  editGroup.appendChild(redoBtn);

  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'tb-btn tb-danger-btn';
  deleteBtn.setAttribute('aria-label', '선택 음표 삭제 (Delete)');
  deleteBtn.title = '선택 음표 삭제 (Delete)';
  deleteBtn.textContent = '삭제';
  deleteBtn.addEventListener('click', () => {
    if (deleteBtn.getAttribute('aria-disabled') === 'true') return;
    callbacks.onDeleteSelected();
  });
  editGroup.appendChild(deleteBtn);

  const measureMenuBtn = document.createElement('button');
  measureMenuBtn.id = MEASURE_TRIGGER_ID;
  measureMenuBtn.type = 'button';
  measureMenuBtn.className = 'tb-btn tb-measure-btn';
  measureMenuBtn.setAttribute('aria-label', '마디 설정 및 특수기호 메뉴');
  measureMenuBtn.setAttribute('aria-haspopup', 'dialog');
  measureMenuBtn.setAttribute('aria-expanded', 'false');
  measureMenuBtn.setAttribute('popovertarget', 'measure-popover');
  measureMenuBtn.title = '마디 설정 (도돌이표/코다/볼타/중간 변박·전조/못갖춘마디/복사·붙여넣기)';
  measureMenuBtn.textContent = 'M1 ▾';
  editGroup.appendChild(measureMenuBtn);

  const fileMenuBtn = document.createElement('button');
  fileMenuBtn.id = FILE_TRIGGER_ID;
  fileMenuBtn.type = 'button';
  fileMenuBtn.className = 'tb-btn tb-file-btn';
  fileMenuBtn.setAttribute('aria-label', '파일 메뉴 (새 악보, JSON 내보내기/불러오기, 인쇄)');
  fileMenuBtn.setAttribute('aria-haspopup', 'dialog');
  fileMenuBtn.setAttribute('aria-expanded', 'false');
  fileMenuBtn.setAttribute('popovertarget', 'file-popover');
  fileMenuBtn.title = '파일 (새 악보 / JSON 입출력 / A4 인쇄)';
  fileMenuBtn.textContent = '파일 ▾';
  editGroup.appendChild(fileMenuBtn);

  bar.appendChild(editGroup);
  bar.appendChild(createSeparator());

  // 4.5 재생 / 메트로놈
  const playGroup = createGroup('재생 및 메트로놈');

  const playBtn = document.createElement('button');
  playBtn.type = 'button';
  playBtn.className = 'tb-btn tb-play-btn';
  playBtn.setAttribute('aria-label', '재생 (Space)');
  playBtn.setAttribute('aria-pressed', 'false');
  playBtn.title = '재생 / 정지 (Space)';
  playBtn.textContent = '▶';
  playBtn.addEventListener('click', () => callbacks.onTogglePlay());
  playGroup.appendChild(playBtn);

  const metroBtn = document.createElement('button');
  metroBtn.type = 'button';
  metroBtn.className = 'tb-btn';
  metroBtn.setAttribute('aria-label', '메트로놈 켜기/끄기');
  metroBtn.setAttribute('aria-pressed', 'true');
  metroBtn.title = '메트로놈 ON/OFF (강박/약박)';
  metroBtn.textContent = '메트';
  metroBtn.addEventListener('click', () => callbacks.onToggleMetronome());
  playGroup.appendChild(metroBtn);

  bar.appendChild(playGroup);
  bar.appendChild(createSeparator());

  // 5. 줌 버튼
  const zoomGroup = createGroup('화면 확대 축소');

  const zoomOutBtn = document.createElement('button');
  zoomOutBtn.type = 'button';
  zoomOutBtn.className = 'tb-btn';
  zoomOutBtn.setAttribute('aria-label', '축소');
  zoomOutBtn.title = '축소';
  zoomOutBtn.textContent = '−';
  zoomOutBtn.addEventListener('click', () => callbacks.onZoomChange(-0.25));
  zoomGroup.appendChild(zoomOutBtn);

  const zoomResetBtn = document.createElement('button');
  zoomResetBtn.type = 'button';
  zoomResetBtn.className = 'tb-btn tb-zoom-readout';
  zoomResetBtn.setAttribute('aria-label', '배율 초기화');
  zoomResetBtn.title = '100%로 초기화';
  zoomResetBtn.textContent = '100%';
  zoomResetBtn.addEventListener('click', () => callbacks.onZoomReset());
  zoomGroup.appendChild(zoomResetBtn);

  const zoomInBtn = document.createElement('button');
  zoomInBtn.type = 'button';
  zoomInBtn.className = 'tb-btn';
  zoomInBtn.setAttribute('aria-label', '확대');
  zoomInBtn.title = '확대';
  zoomInBtn.textContent = '+';
  zoomInBtn.addEventListener('click', () => callbacks.onZoomChange(0.25));
  zoomGroup.appendChild(zoomInBtn);

  const perLineBtn = document.createElement('button');
  perLineBtn.type = 'button';
  perLineBtn.className = 'tb-btn tb-perline-btn';
  perLineBtn.setAttribute('aria-label', '한 줄 마디 수 전환 (2마디/4마디)');
  perLineBtn.setAttribute('aria-pressed', 'false');
  perLineBtn.title = '화면 표시용 한 줄 마디 수 전환 (스마트폰: 2마디, 태블릿/PC: 4마디 · A4 인쇄는 항상 4마디)';
  perLineBtn.textContent = '4마디';
  perLineBtn.addEventListener('click', () => callbacks.onToggleMeasuresPerLine());
  zoomGroup.appendChild(perLineBtn);

  bar.appendChild(zoomGroup);

  mount.innerHTML = '';
  mount.appendChild(bar);
  installFocusgroupFallback(bar);

  const update = (state: ToolbarState): void => {
    for (const [dur, btn] of durationButtons) {
      btn.setAttribute('aria-pressed', String(state.duration === dur));
    }

    dotBtn.setAttribute('aria-pressed', String(state.dots === 1));
    restBtn.setAttribute('aria-pressed', String(state.isRest));

    const displayedAcc = state.hasSelectedNote
      ? state.selectedNoteAccidental
      : state.accidental;
    for (const [acc, btn] of accButtons) {
      btn.setAttribute('aria-pressed', String(displayedAcc === acc));
    }

    tieBtn.setAttribute('aria-pressed', String(state.hasSelectedNote && state.selectedNoteTied));
    tieBtn.setAttribute('aria-disabled', String(!state.hasSelectedNote));

    slurBtn.setAttribute('aria-pressed', String(state.slurPending));
    slurBtn.setAttribute('aria-disabled', String(!state.slurPending && !state.hasSelectedNote));

    chordBtn.setAttribute('aria-pressed', String(state.chordMode));
    lyricBtn.setAttribute('aria-pressed', String(state.showLyrics));
    tapBtn.setAttribute('aria-pressed', String(state.tapToPlace));

    playBtn.setAttribute('aria-pressed', String(state.isPlaying));
    playBtn.setAttribute('aria-label', state.isPlaying ? '정지 (Space)' : '재생 (Space)');
    playBtn.textContent = state.isPlaying ? '■' : '▶';
    metroBtn.setAttribute('aria-pressed', String(state.metronomeEnabled));

    keySelect.value = state.keySignature;
    if (document.activeElement !== timeInput) {
      timeInput.value = formatTimeSignature(state.timeSignature);
    }
    if (document.activeElement !== bpmInput) {
      bpmInput.value = String(state.bpm);
    }

    undoBtn.setAttribute('aria-disabled', String(!state.canUndo));
    redoBtn.setAttribute('aria-disabled', String(!state.canRedo));
    deleteBtn.setAttribute('aria-disabled', String(!state.hasSelectedNote));
    measureMenuBtn.textContent = `${state.activeMeasureLabel} ▾`;

    zoomResetBtn.textContent = `${Math.round(state.zoom * 100)}%`;
    perLineBtn.textContent = `${state.measuresPerLine}마디`;
    perLineBtn.setAttribute('aria-pressed', String(state.measuresPerLine === 2));
  };

  return { update, element: bar };
}
