/**
 * 마디 설정 팝오버 (native HTML Popover API + Anchor Positioning + 폴백).
 * - 마디 복사 / 붙여넣기 / 비우기 / +4마디 / -4마디
 * - 악보 중간 조표 / 박자표 변경 (지정 마디부터 다음 변경 지점까지 유지)
 * - 1마디 못갖춘마디 (pickupTicks)
 * - 세로줄 / 도돌이표, 코다·세뇨·D.C.·D.S.·Fine·To Coda, 볼타 괄호(1./2.)
 */

import {
  type KeySignature,
  type Measure,
  type MeasureBarlineEnd,
  type MeasureBarlineStart,
  type RepetitionMark,
  type TimeSignature,
  type VoltaEndingType,
  BARLINE_END_OPTIONS,
  BARLINE_START_OPTIONS,
  MEASURES_PER_LINE,
  REPETITION_MARK_OPTIONS,
  SUPPORTED_KEY_SIGNATURES,
  TIME_SIGNATURE_PRESETS,
  VOLTA_TYPE_OPTIONS,
  formatTimeSignature,
  getPickupPresetOptions,
} from '../core/schema';

export interface MeasurePopoverState {
  measureIndex: number;
  measureCount: number;
  measure: Measure;
  effectiveKey: KeySignature;
  effectiveTime: TimeSignature;
  pickupTicks: number | undefined;
  firstMeasureTime: TimeSignature;
  hasClipboard: boolean;
  clipboardSourceIndex: number | null;
}

export interface MeasurePopoverCallbacks {
  onSelectMeasure: (index: number) => void;
  onCopyMeasure: () => void;
  onPasteMeasure: () => void;
  onClearMeasure: () => void;
  onAddRow: () => void;
  onRemoveRow: () => void;
  onSetKeyOverride: (key: KeySignature | undefined) => void;
  onSetTimeOverride: (rawValue: string | undefined) => void;
  onSetPickupTicks: (ticks: number | undefined) => void;
  onSetSection: (label: string | null) => void;
  onSetFirstBeatChord: (symbol: string) => void;
  onSetBarlineStart: (value: MeasureBarlineStart) => void;
  onSetBarlineEnd: (value: MeasureBarlineEnd) => void;
  onSetRepetition: (mark: RepetitionMark) => void;
  onSetVolta: (type: VoltaEndingType, label: string) => void;
}

export interface MeasurePopoverHandle {
  element: HTMLDivElement;
  update: (state: MeasurePopoverState) => void;
}

export const MEASURE_POPOVER_ID = 'measure-popover';

function makeRow(labelText: string, control: HTMLElement): HTMLDivElement {
  const row = document.createElement('div');
  row.className = 'mp-row';
  const label = document.createElement('span');
  label.className = 'mp-label';
  label.textContent = labelText;
  row.appendChild(label);
  row.appendChild(control);
  return row;
}

export function createMeasurePopover(
  mount: HTMLElement,
  anchorButtonId: string,
  callbacks: MeasurePopoverCallbacks,
): MeasurePopoverHandle {
  const pop = document.createElement('div');
  pop.id = MEASURE_POPOVER_ID;
  pop.setAttribute('popover', 'auto');
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', '마디 설정 및 특수기호');
  pop.className = 'measure-popover';

  // 헤더: 마디 선택 이전 / 다음
  const header = document.createElement('div');
  header.className = 'mp-header';

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'mp-nav-btn';
  prevBtn.setAttribute('aria-label', '이전 마디');
  prevBtn.textContent = '‹';

  const heading = document.createElement('strong');
  heading.className = 'mp-title';
  heading.textContent = '마디 1 설정';

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'mp-nav-btn';
  nextBtn.setAttribute('aria-label', '다음 마디');
  nextBtn.textContent = '›';

  header.append(prevBtn, heading, nextBtn);
  pop.appendChild(header);

  // 마디 편집 버튼 그룹 (복사/붙여넣기/비우기/+4/-4)
  const actionsGrid = document.createElement('div');
  actionsGrid.className = 'mp-actions';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'mp-btn';
  copyBtn.title = '현재 마디 복사 (Ctrl+C)';
  copyBtn.textContent = '복사';
  copyBtn.addEventListener('click', () => callbacks.onCopyMeasure());

  const pasteBtn = document.createElement('button');
  pasteBtn.type = 'button';
  pasteBtn.className = 'mp-btn';
  pasteBtn.title = '복사한 마디 붙여넣기 (Ctrl+V)';
  pasteBtn.textContent = '붙여넣기';
  pasteBtn.addEventListener('click', () => {
    if (pasteBtn.getAttribute('aria-disabled') === 'true') return;
    callbacks.onPasteMeasure();
  });

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'mp-btn mp-danger';
  clearBtn.title = '현재 마디 음표 비우기';
  clearBtn.textContent = '비우기';
  clearBtn.addEventListener('click', () => callbacks.onClearMeasure());

  const addRowBtn = document.createElement('button');
  addRowBtn.type = 'button';
  addRowBtn.className = 'mp-btn';
  addRowBtn.title = '끝에 1줄(4마디) 추가';
  addRowBtn.textContent = '+4마디';
  addRowBtn.addEventListener('click', () => callbacks.onAddRow());

  const removeRowBtn = document.createElement('button');
  removeRowBtn.type = 'button';
  removeRowBtn.className = 'mp-btn';
  removeRowBtn.title = '마지막 1줄(4마디) 삭제';
  removeRowBtn.textContent = '−4마디';
  removeRowBtn.addEventListener('click', () => {
    if (removeRowBtn.getAttribute('aria-disabled') === 'true') return;
    callbacks.onRemoveRow();
  });

  actionsGrid.append(copyBtn, pasteBtn, clearBtn, addRowBtn, removeRowBtn);
  pop.appendChild(actionsGrid);

  const divider1 = document.createElement('hr');
  divider1.className = 'mp-hr';
  pop.appendChild(divider1);

  // 중간 조표 변경
  const keySelect = document.createElement('select');
  keySelect.className = 'mp-control';
  keySelect.setAttribute('aria-label', '이 마디부터 조표');
  const keyInheritOpt = document.createElement('option');
  keyInheritOpt.value = '';
  keyInheritOpt.textContent = '유지 (변경 없음)';
  keySelect.appendChild(keyInheritOpt);
  for (const key of SUPPORTED_KEY_SIGNATURES) {
    const opt = document.createElement('option');
    opt.value = key;
    opt.textContent = key;
    keySelect.appendChild(opt);
  }
  keySelect.addEventListener('change', () => {
    callbacks.onSetKeyOverride(
      keySelect.value ? (keySelect.value as KeySignature) : undefined,
    );
  });
  pop.appendChild(makeRow('조표 (이후)', keySelect));

  // 중간 박자표 변경
  const timeWrap = document.createElement('div');
  timeWrap.className = 'mp-inline';

  const timeList = document.createElement('datalist');
  timeList.id = 'mp-time-presets';
  for (const ts of TIME_SIGNATURE_PRESETS) {
    const opt = document.createElement('option');
    opt.value = formatTimeSignature(ts);
    timeList.appendChild(opt);
  }

  const timeInput = document.createElement('input');
  timeInput.type = 'text';
  timeInput.className = 'mp-control mp-time-input';
  timeInput.setAttribute('list', timeList.id);
  timeInput.setAttribute('aria-label', '이 마디부터 박자표');
  timeInput.placeholder = '예: 3/4, 7/8';

  const timeApplyBtn = document.createElement('button');
  timeApplyBtn.type = 'button';
  timeApplyBtn.className = 'mp-btn mp-small-btn';
  timeApplyBtn.textContent = '적용';
  timeApplyBtn.addEventListener('click', () => {
    const val = timeInput.value.trim();
    callbacks.onSetTimeOverride(val || undefined);
  });

  const timeResetBtn = document.createElement('button');
  timeResetBtn.type = 'button';
  timeResetBtn.className = 'mp-btn mp-small-btn';
  timeResetBtn.textContent = '유지';
  timeResetBtn.addEventListener('click', () => callbacks.onSetTimeOverride(undefined));

  timeInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      const val = timeInput.value.trim();
      callbacks.onSetTimeOverride(val || undefined);
    }
  });

  timeWrap.append(timeInput, timeApplyBtn, timeResetBtn, timeList);
  pop.appendChild(makeRow('박자 (이후)', timeWrap));

  // 못갖춘마디 (1마디 전용)
  const pickupSelect = document.createElement('select');
  pickupSelect.className = 'mp-control';
  pickupSelect.setAttribute('aria-label', '못갖춘마디 길이');
  pickupSelect.addEventListener('change', () => {
    const val = Number(pickupSelect.value);
    callbacks.onSetPickupTicks(val > 0 ? val : undefined);
  });
  const pickupRow = makeRow('못갖춘마디', pickupSelect);
  pop.appendChild(pickupRow);

  // 섹션 라벨 (Intro / Verse / Chorus / Bridge 등)
  const sectionWrap = document.createElement('div');
  sectionWrap.className = 'mp-inline';

  const sectionList = document.createElement('datalist');
  sectionList.id = 'mp-section-presets';
  for (const label of ['Intro', 'Verse', 'Pre-Chorus', 'Chorus', 'Bridge', 'Solo', 'Outro']) {
    const opt = document.createElement('option');
    opt.value = label;
    sectionList.appendChild(opt);
  }

  const sectionInput = document.createElement('input');
  sectionInput.type = 'text';
  sectionInput.className = 'mp-control mp-time-input';
  sectionInput.setAttribute('list', sectionList.id);
  sectionInput.setAttribute('aria-label', '섹션 라벨');
  sectionInput.placeholder = 'Intro, Verse...';

  const sectionApplyBtn = document.createElement('button');
  sectionApplyBtn.type = 'button';
  sectionApplyBtn.className = 'mp-btn mp-small-btn';
  sectionApplyBtn.textContent = '적용';
  sectionApplyBtn.addEventListener('click', () => {
    callbacks.onSetSection(sectionInput.value.trim() || null);
  });

  const sectionClearBtn = document.createElement('button');
  sectionClearBtn.type = 'button';
  sectionClearBtn.className = 'mp-btn mp-small-btn';
  sectionClearBtn.textContent = '삭제';
  sectionClearBtn.addEventListener('click', () => {
    callbacks.onSetSection(null);
  });

  sectionInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      callbacks.onSetSection(sectionInput.value.trim() || null);
    }
  });
  sectionWrap.append(sectionInput, sectionApplyBtn, sectionClearBtn, sectionList);
  pop.appendChild(makeRow('섹션 라벨', sectionWrap));

  // 첫 박 코드 빠른 입력
  const chordWrap = document.createElement('div');
  chordWrap.className = 'mp-inline';

  const chordInput = document.createElement('input');
  chordInput.type = 'text';
  chordInput.className = 'mp-control mp-time-input';
  chordInput.setAttribute('aria-label', '첫 박 코드 심볼');
  chordInput.placeholder = 'Cmaj7, Dm7...';

  const chordApplyBtn = document.createElement('button');
  chordApplyBtn.type = 'button';
  chordApplyBtn.className = 'mp-btn mp-small-btn';
  chordApplyBtn.textContent = '적용';
  chordApplyBtn.addEventListener('click', () => {
    callbacks.onSetFirstBeatChord(chordInput.value.trim());
  });

  const chordClearBtn = document.createElement('button');
  chordClearBtn.type = 'button';
  chordClearBtn.className = 'mp-btn mp-small-btn';
  chordClearBtn.textContent = '삭제';
  chordClearBtn.addEventListener('click', () => {
    callbacks.onSetFirstBeatChord('');
  });

  chordInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      callbacks.onSetFirstBeatChord(chordInput.value.trim());
    }
  });
  chordWrap.append(chordInput, chordApplyBtn, chordClearBtn);
  pop.appendChild(makeRow('첫 박 코드', chordWrap));

  const divider2 = document.createElement('hr');
  divider2.className = 'mp-hr';
  pop.appendChild(divider2);

  // 시작/끝 세로줄 (도돌이표 포함)
  const barStartSelect = document.createElement('select');
  barStartSelect.className = 'mp-control';
  barStartSelect.setAttribute('aria-label', '시작 세로줄');
  for (const item of BARLINE_START_OPTIONS) {
    const opt = document.createElement('option');
    opt.value = item.value;
    opt.textContent = item.label;
    barStartSelect.appendChild(opt);
  }
  barStartSelect.addEventListener('change', () => {
    callbacks.onSetBarlineStart(barStartSelect.value as MeasureBarlineStart);
  });
  pop.appendChild(makeRow('시작 세로줄', barStartSelect));

  const barEndSelect = document.createElement('select');
  barEndSelect.className = 'mp-control';
  barEndSelect.setAttribute('aria-label', '끝 세로줄');
  for (const item of BARLINE_END_OPTIONS) {
    const opt = document.createElement('option');
    opt.value = item.value;
    opt.textContent = item.label;
    barEndSelect.appendChild(opt);
  }
  barEndSelect.addEventListener('change', () => {
    callbacks.onSetBarlineEnd(barEndSelect.value as MeasureBarlineEnd);
  });
  pop.appendChild(makeRow('끝 세로줄', barEndSelect));

  // 코다/세뇨/D.C./D.S./Fine/To Coda
  const repSelect = document.createElement('select');
  repSelect.className = 'mp-control';
  repSelect.setAttribute('aria-label', '반복 및 코다 기호');
  for (const item of REPETITION_MARK_OPTIONS) {
    const opt = document.createElement('option');
    opt.value = item.value;
    opt.textContent = item.label;
    repSelect.appendChild(opt);
  }
  repSelect.addEventListener('change', () => {
    callbacks.onSetRepetition(repSelect.value as RepetitionMark);
  });
  pop.appendChild(makeRow('반복 / 코다', repSelect));

  // 볼타 괄호 (1., 2. 등)
  const voltaWrap = document.createElement('div');
  voltaWrap.className = 'mp-inline';

  const voltaSelect = document.createElement('select');
  voltaSelect.className = 'mp-control';
  voltaSelect.setAttribute('aria-label', '볼타 괄호 타입');
  for (const item of VOLTA_TYPE_OPTIONS) {
    const opt = document.createElement('option');
    opt.value = item.value;
    opt.textContent = item.label;
    voltaSelect.appendChild(opt);
  }

  const voltaLabelInput = document.createElement('input');
  voltaLabelInput.type = 'text';
  voltaLabelInput.className = 'mp-control mp-volta-label';
  voltaLabelInput.maxLength = 12;
  voltaLabelInput.setAttribute('aria-label', '볼타 번호 라벨');
  voltaLabelInput.placeholder = '1.';

  const emitVolta = () => {
    const type = voltaSelect.value as VoltaEndingType;
    callbacks.onSetVolta(type, voltaLabelInput.value || '1.');
  };
  voltaSelect.addEventListener('change', emitVolta);
  voltaLabelInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      emitVolta();
    }
  });
  voltaLabelInput.addEventListener('change', () => {
    if (voltaSelect.value !== 'none') emitVolta();
  });

  voltaWrap.append(voltaSelect, voltaLabelInput);
  pop.appendChild(makeRow('볼타 괄호', voltaWrap));

  // Anchor positioning 미지원 브라우저용 위치 계산 폴백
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
    const below = t.bottom + p.height + 8 <= window.innerHeight;
    pop.style.top = `${Math.max(8, below ? t.bottom + 6 : t.top - p.height - 6)}px`;
    pop.style.left = `${Math.max(8, Math.min(t.right - p.width, window.innerWidth - p.width - 8))}px`;
  });

  let currentState: MeasurePopoverState | null = null;
  prevBtn.addEventListener('click', () => {
    if (!currentState || currentState.measureIndex <= 0) return;
    callbacks.onSelectMeasure(currentState.measureIndex - 1);
  });
  nextBtn.addEventListener('click', () => {
    if (!currentState || currentState.measureIndex >= currentState.measureCount - 1) return;
    callbacks.onSelectMeasure(currentState.measureIndex + 1);
  });

  mount.appendChild(pop);

  const update = (state: MeasurePopoverState): void => {
    currentState = state;
    const { measureIndex, measureCount, measure, pickupTicks, firstMeasureTime } = state;
    const hasPickup = Boolean(pickupTicks && pickupTicks > 0);
    const labelNum = hasPickup ? (measureIndex === 0 ? '못갖춘' : String(measureIndex)) : String(measureIndex + 1);

    heading.textContent = hasPickup && measureIndex === 0 ? '못갖춘마디 설정' : `마디 ${labelNum} 설정`;
    prevBtn.setAttribute('aria-disabled', String(measureIndex <= 0));
    nextBtn.setAttribute('aria-disabled', String(measureIndex >= measureCount - 1));

    pasteBtn.setAttribute('aria-disabled', String(!state.hasClipboard));
    pasteBtn.textContent =
      state.hasClipboard && state.clipboardSourceIndex !== null
        ? `붙여넣기(M${state.clipboardSourceIndex + 1})`
        : '붙여넣기';
    removeRowBtn.setAttribute('aria-disabled', String(measureCount <= MEASURES_PER_LINE));

    keyInheritOpt.textContent =
      measureIndex === 0 ? `기본 (${state.effectiveKey})` : `유지 (${state.effectiveKey})`;
    keySelect.value = measure.keySignature ?? '';

    if (document.activeElement !== timeInput) {
      timeInput.value = measure.timeSignature ? formatTimeSignature(measure.timeSignature) : '';
      timeInput.placeholder = `유지 (${formatTimeSignature(state.effectiveTime)})`;
    }
    timeResetBtn.setAttribute('aria-disabled', String(!measure.timeSignature || measureIndex === 0));

    if (document.activeElement !== sectionInput) {
      sectionInput.value = measure.section ?? '';
    }
    const firstChord = measure.chords.find((c) => c.tick === 0);
    if (document.activeElement !== chordInput) {
      chordInput.value = firstChord?.symbol ?? '';
    }

    // 못갖춘마디는 1마디 전용
    pickupRow.hidden = measureIndex !== 0;
    if (measureIndex === 0) {
      const presets = getPickupPresetOptions(firstMeasureTime);
      pickupSelect.innerHTML = '';
      const noneOpt = document.createElement('option');
      noneOpt.value = '0';
      noneOpt.textContent = '없음 (정박 마디)';
      pickupSelect.appendChild(noneOpt);
      for (const preset of presets) {
        const opt = document.createElement('option');
        opt.value = String(preset.ticks);
        opt.textContent = preset.label;
        pickupSelect.appendChild(opt);
      }
      pickupSelect.value = String(pickupTicks ?? 0);
    }

    barStartSelect.value = measure.barlineStart ?? 'single';
    barEndSelect.value = measure.barlineEnd ?? 'single';
    repSelect.value = measure.repetition ?? 'none';

    voltaSelect.value = measure.volta?.type ?? 'none';
    if (document.activeElement !== voltaLabelInput) {
      voltaLabelInput.value = measure.volta?.label ?? '1.';
    }
    voltaLabelInput.disabled = voltaSelect.value === 'none';
  };

  return { element: pop, update };
}
