/**
 * 오선악보 스케치 에디터 — Phase 3 최종 진입점.
 * 범위:
 *  - Phase 1: 192틱 JSON 스키마(4분=48틱), 검증기, VexFlow SVG, 좌표 역변환, 제목, 붙임/이음줄, 자유 박자표, 32분, 특수기호, 중간 변박·전조, 못갖춘마디, 복사·붙여넣기, Undo/Redo
 *  - Phase 2: 로컬 명령 파서 + 하단 프롬프트 바, 코드/섹션/가사 편집·렌더링, Web Audio lookahead 재생/메트로놈
 *  - Phase 3: 태블릿/S펜 터치 튜닝 & 줌(75%~150%) 단일 좌표 변환, localStorage 자동 저장 & JSON 입출력, A4 세로 인쇄 CSS, LLM 어댑터 스텁 및 JSON Patch 검증기
 */

import './styles.css';
import { Capacitor } from '@capacitor/core';
import { type PlaybackCursor, ScoreAudioPlayer } from './audio/player';
import { createClientBYOKController } from './core/clientByok';
import { applyCommandsToScore, createLocalCommandParser } from './core/commandParser';
import {
  type MappedPointTarget,
  type ScoreLayout,
  clientToSvgPointFromElement,
  findMeasureAtPoint,
  mapPointToTarget,
  tickToX,
  xToTick,
  yToPitch,
} from './core/coordMap';
import { HistoryStack } from './core/history';
import { getDesktopBridge, wrapElectronBridgeAsController } from './core/desktopBridge';
import {
  createClientBYOKLLMAdapter,
  createDesktopBYOKLLMAdapter,
  validateAndApplyLLMPatch,
} from './core/llmAdapter';
import {
  type AccidentalType,
  type InputDuration,
  type KeySignature,
  type MeasureBarlineEnd,
  type MeasureBarlineStart,
  type RepetitionMark,
  type Score,
  type ScoreEvent,
  type VoltaEndingType,
  clampDiatonicIndex,
  createEmptyScore,
  diatonicIndex,
  durationToTicks,
  formatDurationLabel,
  formatPitchLabel,
  formatTimeSignature,
  fromDiatonicIndex,
  getBeatTicks,
  getEffectiveKeySignature,
  getEffectiveTimeSignature,
  getMeasureExpectedTicks,
  isSameTimeSignature,
  parseTimeSignatureInput,
} from './core/schema';
import {
  loadScoreFromStorage,
  makeSafeFilename,
  parseAndValidateScoreJson,
  saveScoreToStorage,
  serializeScore,
} from './core/storage';
import {
  type MeasureClipboard,
  addSystemRow,
  changeBpm,
  changeKeySignature,
  changeTimeSignature,
  changeTitle,
  clearMeasureEvents,
  copyMeasureEvents,
  deleteEventById,
  isTieContinuation,
  locateEventById,
  moveNotePitch,
  pasteMeasureEvents,
  placeEventAtTick,
  removeLastSystemRow,
  setChordAtTick,
  setEventLyric,
  setMeasureBarline,
  setMeasureKeySignature,
  setMeasureRepetition,
  setMeasureSection,
  setMeasureTimeSignature,
  setMeasureVolta,
  setNoteAccidental,
  setPickupTicks,
  toggleNoteTie,
  toggleSlurSpan,
  validateScore,
} from './core/validator';
import { renderOverlay } from './render/overlay';
import { buildPrintSystems, clearPrintSystems } from './render/printView';
import {
  SCORE_COMPACT_PAGE_WIDTH,
  SCORE_PAGE_WIDTH,
  renderScoreSvg,
} from './render/scoreRenderer';
import { type CommandMode, createCommandBar } from './ui/commandBar';
import { createFilePopover } from './ui/filePopover';
import { InlineFloatingEditor } from './ui/inlineEditor';
import { createMeasurePopover } from './ui/measurePopover';
import { FILE_TRIGGER_ID, MEASURE_TRIGGER_ID, createToolbar } from './ui/toolbar';

const LONG_PRESS_MS = 550;
const DRAG_THRESHOLD_PX = 6;
const MIN_ZOOM = 0.75;
const MAX_ZOOM = 1.5;
const AUTOSAVE_DEBOUNCE_MS = 400;
const UI_PREFS_KEY = 'sheet-sketch-editor:ui-prefs:v1';

function loadInitialMeasuresPerLine(): 2 | 4 {
  try {
    const raw = window.localStorage.getItem(UI_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { measuresPerLine?: unknown };
      if (parsed.measuresPerLine === 2 || parsed.measuresPerLine === 4) {
        return parsed.measuresPerLine;
      }
    }
  } catch {
    // 저장소 접근 불가 시 화면 폭 기준 기본값 사용
  }
  return typeof window !== 'undefined' && window.innerWidth <= 640 ? 2 : 4;
}

function saveMeasuresPerLinePref(value: 2 | 4): void {
  try {
    window.localStorage.setItem(UI_PREFS_KEY, JSON.stringify({ measuresPerLine: value }));
  } catch {
    // 무시
  }
}

interface ToolState {
  duration: InputDuration;
  dots: 0 | 1;
  isRest: boolean;
  accidental: AccidentalType | undefined;
}

interface SelectionState {
  measureIndex: number;
  eventId: string;
}

interface DragState {
  pointerId: number;
  eventId: string;
  measureIndex: number;
  startClientX: number;
  startClientY: number;
  originDiatonic: number;
  currentDiatonic: number;
  currentY: number;
  x: number;
  moved: boolean;
  accidental: AccidentalType | undefined;
  longPressTimer: number | null;
  longPressTriggered: boolean;
}

interface TapPreviewKey {
  measureIndex: number;
  tick: number;
  diatonicIndex: number;
}

function mustGetEl<T extends HTMLElement | SVGElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`필수 DOM 요소를 찾을 수 없습니다: #${id}`);
  }
  return node as T;
}

function getMeasureLabel(score: Score, index: number): string {
  if (score.pickupTicks && score.pickupTicks > 0) {
    return index === 0 ? '못' : `M${index}`;
  }
  return `M${index + 1}`;
}

function getHitPaddingForPointer(pointerType: string): number {
  if (pointerType === 'touch') return 14;
  if (pointerType === 'pen') return 11;
  return 9;
}

function collectLyricEligibleNotes(
  score: Score,
): Array<{ measureIndex: number; eventIndex: number; eventId: string }> {
  const list: Array<{ measureIndex: number; eventIndex: number; eventId: string }> = [];
  for (let m = 0; m < score.measures.length; m++) {
    const measure = score.measures[m]!;
    for (let e = 0; e < measure.events.length; e++) {
      const ev = measure.events[e]!;
      if (ev.kind !== 'note') continue;
      if (isTieContinuation(score, m, e)) continue;
      list.push({ measureIndex: m, eventIndex: e, eventId: ev.id });
    }
  }
  return list;
}

function init(): void {
  const toolbarMount = mustGetEl<HTMLDivElement>('toolbar-mount');
  const bottomBarMount = mustGetEl<HTMLElement>('bottom-bar');
  const saveStatusEl = mustGetEl<HTMLSpanElement>('save-status');
  const sheetPaper = mustGetEl<HTMLElement>('sheet-paper');
  const sheetTitleInput = mustGetEl<HTMLInputElement>('sheet-title-input');
  const sheetSubtitle = mustGetEl<HTMLParagraphElement>('sheet-subtitle');
  const scoreStage = mustGetEl<HTMLDivElement>('score-stage');
  const vexflowLayer = mustGetEl<HTMLDivElement>('vexflow-layer');
  const overlaySvg = mustGetEl<SVGSVGElement>('score-overlay');
  const printSystemsLayer = mustGetEl<HTMLDivElement>('print-systems-layer');
  const validationBanner = mustGetEl<HTMLDivElement>('validation-banner');

  const desktopBridge = getDesktopBridge();
  const aiKeyController = desktopBridge
    ? wrapElectronBridgeAsController(desktopBridge)
    : createClientBYOKController();
  const localParser = createLocalCommandParser();
  const llmAdapter = desktopBridge
    ? createDesktopBYOKLLMAdapter(desktopBridge)
    : createClientBYOKLLMAdapter(aiKeyController);

  // 초기 localStorage 로드 (손상 데이터는 덮어쓰지 않고 콘솔 경고 + 화면 알림 + 빈 악보 폴백)
  const initialLoad = loadScoreFromStorage();
  let suppressAutosave = false;
  let startupNotice: { message: string; tone: 'normal' | 'error' } | null = null;

  let initialScore: Score;
  if (initialLoad.status === 'ok') {
    initialScore = initialLoad.score;
    startupNotice = { message: '저장된 악보를 불러왔습니다.', tone: 'normal' };
  } else if (initialLoad.status === 'corrupted') {
    console.warn(
      '[오선악보 스케치] localStorage 데이터가 손상되었거나 검증에 실패했습니다. 기존 원본 데이터를 덮어쓰지 않고 보존합니다.',
      initialLoad.error,
      initialLoad.rawPreview,
    );
    suppressAutosave = true;
    initialScore = createEmptyScore();
    startupNotice = {
      message: `저장 데이터 손상 감지: ${initialLoad.error} (기존 데이터 보호를 위해 자동 저장을 잠시 보류했습니다. 편집하거나 초기화하면 새로 저장됩니다.)`,
      tone: 'error',
    };
  } else if (initialLoad.status === 'unavailable') {
    initialScore = createEmptyScore();
    startupNotice = { message: initialLoad.error, tone: 'error' };
  } else {
    initialScore = createEmptyScore();
  }

  const history = new HistoryStack<Score>(initialScore);
  const inlineEditor = new InlineFloatingEditor(scoreStage);

  let currentLayout: ScoreLayout | null = null;
  let selection: SelectionState | null = null;
  let activeMeasureIndex = 0;
  let measureClipboard: MeasureClipboard | null = null;
  let slurPendingStartId: string | null = null;
  let chordMode = false;
  let showLyrics = false;
  let tapToPlace = false;
  let tapPreviewKey: TapPreviewKey | null = null;
  let hoverTarget: MappedPointTarget | null = null;
  let dragState: DragState | null = null;
  let playingCursor: PlaybackCursor | null = null;
  let zoom = 1;
  let measuresPerLine: 2 | 4 = loadInitialMeasuresPerLine();
  let autosaveTimer: number | null = null;

  const tool: ToolState = {
    duration: 'q',
    dots: 0,
    isRest: false,
    accidental: undefined,
  };

  const setSaveBadge = (text: string, state: 'saved' | 'saving' | 'error'): void => {
    saveStatusEl.textContent = text;
    saveStatusEl.dataset.state = state;
  };

  if (initialLoad.status === 'corrupted' || initialLoad.status === 'unavailable') {
    setSaveBadge('저장 실패', 'error');
  } else {
    setSaveBadge('저장됨', 'saved');
  }

  const scheduleAutosave = (immediate = false): void => {
    if (suppressAutosave) return;
    if (autosaveTimer !== null) {
      window.clearTimeout(autosaveTimer);
      autosaveTimer = null;
    }

    const doSave = (): void => {
      autosaveTimer = null;
      const result = saveScoreToStorage(history.current);
      if (result.ok) {
        setSaveBadge('저장됨', 'saved');
      } else {
        setSaveBadge('저장 실패', 'error');
        setStatus(result.error, 'error');
      }
    };

    if (immediate) {
      doSave();
      return;
    }
    setSaveBadge('저장 중…', 'saving');
    autosaveTimer = window.setTimeout(doSave, AUTOSAVE_DEBOUNCE_MS);
  };

  const commandBar = createCommandBar(bottomBarMount, {
    onSubmitCommand: async (raw: string, mode: CommandMode) => {
      if (mode === 'ai') {
        setStatus('AI(Gemini) 변환 요청 중…');
        const patch = await llmAdapter.generatePatch(raw, history.current);
        const applied = validateAndApplyLLMPatch(history.current, patch);
        if (!applied.ok) {
          setStatus(applied.message, 'error');
          if (applied.message.includes('등록되지 않았습니다')) {
            commandBar.openKeyDialog();
          }
          return false;
        }
        player.notifyScoreChanged();
        suppressAutosave = false;
        history.push(applied.score);
        hoverTarget = null;
        tapPreviewKey = null;
        selection = null;
        slurPendingStartId = null;
        setStatus(`AI 적용 완료: ${applied.message} (Ctrl+Z로 복구 가능)`);
        scheduleAutosave();
        renderAll();
        return true;
      }

      const score = history.current;
      const parsed = localParser.parse(raw, score);
      if (!parsed.ok) {
        setStatus(parsed.error ?? '명령을 이해하지 못했습니다.', 'error');
        return false;
      }
      const applied = applyCommandsToScore(score, parsed.commands);
      if (!applied.ok) {
        setStatus(applied.message, 'error');
        return false;
      }
      player.notifyScoreChanged();
      suppressAutosave = false;
      history.push(applied.score);
      hoverTarget = null;
      tapPreviewKey = null;
      selection = null;
      slurPendingStartId = null;
      setStatus(applied.message);
      scheduleAutosave();
      renderAll();
      return true;
    },
  }, { aiKeyController });

  const setStatus = (message: string, tone: 'normal' | 'error' = 'normal'): void => {
    commandBar.setStatus(message, tone);
  };

  const player = new ScoreAudioPlayer({
    getScore: () => history.current,
    getBpm: () => history.current.bpm,
    onStateChange: (isPlaying) => {
      toolbar.update(getToolbarState());
      if (isPlaying) {
        setStatus('재생 중… (Space 또는 ■ 정지, 악보 수정 시 자동 정지)');
      }
      syncOverlay();
    },
    onCursorChange: (cursor) => {
      playingCursor = cursor;
      syncOverlay();
    },
  });

  const findSelectedEvent = (score: Score): ScoreEvent | null => {
    if (!selection) return null;
    const measure = score.measures[selection.measureIndex];
    if (!measure) return null;
    return measure.events.find((ev) => ev.id === selection!.eventId && ev.kind === 'note') ?? null;
  };

  const getCurrentDurationTicks = (): number => durationToTicks(tool.duration, tool.dots);

  const syncOverlay = (): void => {
    renderOverlay(overlaySvg, {
      layout: currentLayout,
      selectedEventId: selection?.eventId ?? null,
      slurPendingStartId,
      activeMeasureIndex,
      playingCursor: playingCursor
        ? { measureIndex: playingCursor.measureIndex, eventId: playingCursor.eventId }
        : null,
      chordMode,
      hoverTarget,
      dragging:
        dragState && dragState.moved
          ? {
              eventId: dragState.eventId,
              measureIndex: dragState.measureIndex,
              x: dragState.x,
              y: dragState.currentY,
              diatonicIndex: dragState.currentDiatonic,
              label: formatPitchLabel({
                ...fromDiatonicIndex(dragState.currentDiatonic),
                ...(dragState.accidental ? { accidental: dragState.accidental } : {}),
              }),
            }
          : null,
      tool: {
        kind: tool.isRest ? 'rest' : 'note',
        duration: tool.duration,
        dots: tool.dots,
        accidental: tool.accidental,
      },
    });
  };

  const syncCursorReadout = (): void => {
    const score = history.current;

    if (dragState && dragState.moved) {
      const pitch = fromDiatonicIndex(dragState.currentDiatonic);
      commandBar.setCursorText(
        `${getMeasureLabel(score, dragState.measureIndex)} · 이동 → ${formatPitchLabel({
          ...pitch,
          ...(dragState.accidental ? { accidental: dragState.accidental } : {}),
        })}`,
      );
      scoreStage.dataset.cursor = 'dragging';
      return;
    }

    if (slurPendingStartId) {
      scoreStage.dataset.cursor = 'slur-pick';
      if (hoverTarget?.type === 'note') {
        const noteTarget = hoverTarget;
        const measure = score.measures[noteTarget.measureIndex];
        const ev = measure?.events.find((item) => item.id === noteTarget.hit.eventId);
        const label = ev?.pitch ? formatPitchLabel(ev.pitch) : '';
        commandBar.setCursorText(`이음줄 끝 선택 → ${getMeasureLabel(score, noteTarget.measureIndex)} ${label}`);
      } else {
        commandBar.setCursorText('이음줄 끝 음표 클릭 (Esc 취소)');
      }
      return;
    }

    if (chordMode && hoverTarget?.type === 'insert') {
      const effTs = getEffectiveTimeSignature(score, hoverTarget.measureIndex);
      const beatTicks = getBeatTicks(effTs);
      const beatNum = Math.floor(hoverTarget.tick / beatTicks) + 1;
      commandBar.setCursorText(`코드 입력: ${getMeasureLabel(score, hoverTarget.measureIndex)} · ${beatNum}박`);
      scoreStage.dataset.cursor = 'chord';
      return;
    }

    if (!hoverTarget || hoverTarget.type === 'outside') {
      const selEv = findSelectedEvent(score);
      if (selEv && selEv.pitch && selection) {
        const mTicks = getMeasureExpectedTicks(score, selection.measureIndex);
        commandBar.setCursorText(
          `선택: ${getMeasureLabel(score, selection.measureIndex)} · ${formatPitchLabel(selEv.pitch)} (${selEv.startTick}/${mTicks}틱)`,
        );
      } else {
        const mTicks = getMeasureExpectedTicks(score, activeMeasureIndex);
        const mTs = formatTimeSignature(getEffectiveTimeSignature(score, activeMeasureIndex));
        const mKey = getEffectiveKeySignature(score, activeMeasureIndex);
        commandBar.setCursorText(
          `활성: ${getMeasureLabel(score, activeMeasureIndex)} (${mKey} · ${mTs} · ${mTicks}틱)`,
        );
      }
      scoreStage.dataset.cursor = 'default';
      return;
    }

    const effTs = getEffectiveTimeSignature(score, hoverTarget.measureIndex);
    const measureTicks = getMeasureExpectedTicks(score, hoverTarget.measureIndex);
    const beatTicks = getBeatTicks(effTs);

    if (hoverTarget.type === 'note') {
      const noteTarget = hoverTarget;
      const measure = score.measures[noteTarget.measureIndex];
      const ev = measure?.events.find((item) => item.id === noteTarget.hit.eventId);
      const label = ev?.pitch ? formatPitchLabel(ev.pitch) : '';
      commandBar.setCursorText(
        `${getMeasureLabel(score, noteTarget.measureIndex)} · ${label} (${noteTarget.hit.startTick}/${measureTicks}틱)`,
      );
      scoreStage.dataset.cursor = 'note';
      return;
    }

    const beatNumber = Math.floor(hoverTarget.tick / beatTicks) + 1;
    const pitchText = tool.isRest
      ? '쉼표'
      : formatPitchLabel({
          step: hoverTarget.pitch.step,
          octave: hoverTarget.pitch.octave,
          ...(tool.accidental ? { accidental: tool.accidental } : {}),
        });
    commandBar.setCursorText(
      `${getMeasureLabel(score, hoverTarget.measureIndex)} · ${beatNumber}박 (${hoverTarget.tick}/${measureTicks}틱) · ${pitchText}`,
    );
    scoreStage.dataset.cursor =
      hoverTarget.overflows || hoverTarget.overlapsNote ? 'blocked' : 'default';
  };

  const applyZoom = (nextZoom: number): void => {
    zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(nextZoom * 100) / 100));
    const baseWidth = measuresPerLine === 2 ? SCORE_COMPACT_PAGE_WIDTH : SCORE_PAGE_WIDTH;
    sheetPaper.style.inlineSize = `${Math.round(baseWidth * zoom)}px`;
    toolbar.update(getToolbarState());
    syncOverlay();
  };

  const handleToggleMeasuresPerLine = (): void => {
    measuresPerLine = measuresPerLine === 4 ? 2 : 4;
    saveMeasuresPerLinePref(measuresPerLine);
    setStatus(
      measuresPerLine === 2
        ? '1줄 2마디 보기로 전환했습니다 (스마트폰 권장 · A4 인쇄는 4마디 유지).'
        : '1줄 4마디 보기로 전환했습니다 (태블릿/PC 기본).',
    );
    renderAll();
    applyZoom(zoom);
  };

  const getToolbarState = () => {
    const score = history.current;
    const selectedEv = findSelectedEvent(score);
    return {
      duration: tool.duration,
      dots: tool.dots,
      isRest: tool.isRest,
      accidental: tool.accidental,
      selectedNoteAccidental: selectedEv?.pitch?.accidental,
      selectedNoteTied: Boolean(selectedEv?.tieToNext),
      slurPending: Boolean(slurPendingStartId),
      hasSelectedNote: Boolean(selectedEv),
      chordMode,
      showLyrics,
      tapToPlace,
      isPlaying: player.isPlaying,
      metronomeEnabled: player.isMetronomeEnabled,
      activeMeasureLabel: getMeasureLabel(score, activeMeasureIndex),
      keySignature: score.keySignature,
      timeSignature: score.timeSignature,
      bpm: score.bpm,
      canUndo: history.canUndo,
      canRedo: history.canRedo,
      zoom,
      measuresPerLine,
      measureCount: score.measures.length,
    };
  };

  const renderAll = (): void => {
    const score = history.current;
    if (activeMeasureIndex >= score.measures.length) {
      activeMeasureIndex = Math.max(0, score.measures.length - 1);
    }
    const selectedEv = findSelectedEvent(score);
    if (!selectedEv) {
      selection = null;
    }
    if (slurPendingStartId && !locateEventById(score.measures, slurPendingStartId)) {
      slurPendingStartId = null;
    }

    if (document.activeElement !== sheetTitleInput) {
      sheetTitleInput.value = score.title;
    }
    document.title = `${score.title} | 오선악보 스케치 에디터`;
    const pickupNote = score.pickupTicks ? ` · 못갖춘마디(${score.pickupTicks}틱)` : '';
    sheetSubtitle.textContent = `${score.keySignature} · ${formatTimeSignature(score.timeSignature)} · ♩ = ${score.bpm}${pickupNote}`;

    const validation = validateScore(score);
    if (!validation.valid) {
      validationBanner.hidden = false;
      validationBanner.textContent = `검증 오류: ${validation.errors[0]?.message ?? '알 수 없는 오류'}`;
    } else if (validation.warnings.length > 0) {
      validationBanner.hidden = false;
      validationBanner.textContent = `경고: ${validation.warnings[0]?.message ?? ''}`;
    } else {
      validationBanner.hidden = true;
      validationBanner.textContent = '';
    }

    currentLayout = renderScoreSvg(vexflowLayer, score, {
      selectedEventId: selection?.eventId ?? null,
      slurPendingStartId,
      activeMeasureIndex,
      showLyrics,
      measuresPerLine,
      dimmedEventId: dragState && dragState.moved ? dragState.eventId : null,
    });

    toolbar.update(getToolbarState());
    measurePopover.update({
      measureIndex: activeMeasureIndex,
      measureCount: score.measures.length,
      measure: score.measures[activeMeasureIndex]!,
      effectiveKey: getEffectiveKeySignature(score, activeMeasureIndex),
      effectiveTime: getEffectiveTimeSignature(score, activeMeasureIndex),
      pickupTicks: score.pickupTicks,
      firstMeasureTime: getEffectiveTimeSignature(score, 0),
      hasClipboard: Boolean(measureClipboard),
      clipboardSourceIndex: measureClipboard?.sourceMeasureIndex ?? null,
    });
    syncOverlay();
    syncCursorReadout();
  };

  const commitScoreResult = (
    res: {
      ok: boolean;
      score: Score;
      message: string;
      selectedEventId?: string | null;
    },
    measureIndexForSelection?: number,
    options?: { keepPlaying?: boolean; immediateSave?: boolean },
  ): void => {
    if (!res.ok) {
      setStatus(res.message, 'error');
      return;
    }
    if (!options?.keepPlaying) {
      player.notifyScoreChanged();
    }
    suppressAutosave = false;
    history.push(res.score);
    hoverTarget = null;
    tapPreviewKey = null;
    if (res.selectedEventId && measureIndexForSelection !== undefined) {
      selection = { measureIndex: measureIndexForSelection, eventId: res.selectedEventId };
      activeMeasureIndex = measureIndexForSelection;
    } else if (res.selectedEventId === null) {
      selection = null;
    }
    setStatus(res.message);
    scheduleAutosave(options?.immediateSave);
    renderAll();
  };

  const openChordEditorAt = (measureIndex: number, tick: number): void => {
    if (!currentLayout) return;
    const mLayout = currentLayout.measures[measureIndex];
    const measure = history.current.measures[measureIndex];
    if (!mLayout || !measure) return;

    const existing = measure.chords.find((c) => c.tick === tick);
    const isEmptyWholeRestMeasure =
      measure.events.length === 1 && measure.events[0]?.kind === 'rest';
    const alignedHit = isEmptyWholeRestMeasure
      ? undefined
      : mLayout.notes.find((h) => h.startTick === tick);
    const xSvg = alignedHit ? alignedHit.x : tickToX(tick, mLayout);
    const ySvg = (mLayout.chordY ?? mLayout.topLineY - 26) - 4;

    inlineEditor.open({
      xSvg,
      ySvg,
      viewBoxWidth: currentLayout.width,
      viewBoxHeight: currentLayout.height,
      initialValue: existing?.symbol ?? '',
      placeholder: '코드 (예: Cmaj7)',
      ariaLabel: `${measureIndex + 1}마디 코드 심볼`,
      widthPx: 92,
      onCommit: (value) => {
        if (value.trim() === (existing?.symbol ?? '')) return;
        const res = setChordAtTick(history.current, measureIndex, tick, value);
        commitScoreResult(res);
      },
    });
  };

  const openSectionEditorAt = (measureIndex: number): void => {
    if (!currentLayout) return;
    const mLayout = currentLayout.measures[measureIndex];
    const measure = history.current.measures[measureIndex];
    if (!mLayout || !measure) return;

    const box = mLayout.sectionBox;
    const xSvg = box ? (box.left + box.right) / 2 : mLayout.staveX + 46;
    const ySvg = box ? (box.top + box.bottom) / 2 : mLayout.topLineY - 40;

    inlineEditor.open({
      xSvg,
      ySvg,
      viewBoxWidth: currentLayout.width,
      viewBoxHeight: currentLayout.height,
      initialValue: measure.section ?? '',
      placeholder: 'Verse / Chorus',
      ariaLabel: `${measureIndex + 1}마디 섹션 라벨`,
      widthPx: 112,
      onCommit: (value) => {
        if (value.trim() === (measure.section ?? '')) return;
        const res = setMeasureSection(history.current, measureIndex, value.trim() || null);
        commitScoreResult(res);
      },
    });
  };

  const openLyricEditorFor = (measureIndex: number, eventId: string): void => {
    if (!currentLayout) return;
    const score = history.current;
    const mLayout = currentLayout.measures[measureIndex];
    const measure = score.measures[measureIndex];
    if (!mLayout || !measure || mLayout.lyricY === undefined) return;

    const eIdx = measure.events.findIndex((ev) => ev.id === eventId);
    const ev = measure.events[eIdx];
    const hit = mLayout.notes[eIdx];
    if (!ev || !hit || ev.kind !== 'note') return;
    if (isTieContinuation(score, measureIndex, eIdx)) {
      setStatus('붙임줄 뒷음에는 가사를 입력할 수 없습니다.', 'error');
      return;
    }

    inlineEditor.open({
      xSvg: hit.x,
      ySvg: mLayout.lyricY - 3,
      viewBoxWidth: currentLayout.width,
      viewBoxHeight: currentLayout.height,
      initialValue: ev.lyric ?? '',
      placeholder: '가사',
      ariaLabel: `${measureIndex + 1}마디 음표 가사`,
      widthPx: 76,
      onCommit: (value, moveNext) => {
        const changed = value.trim() !== (ev.lyric ?? '');
        let ok = true;
        if (changed) {
          const res = setEventLyric(history.current, measureIndex, eventId, value);
          ok = res.ok;
          commitScoreResult(res, measureIndex);
        }
        if (moveNext && ok) {
          const eligible = collectLyricEligibleNotes(history.current);
          const idx = eligible.findIndex((item) => item.eventId === eventId);
          const next = idx !== -1 ? eligible[idx + 1] : undefined;
          if (next) {
            openLyricEditorFor(next.measureIndex, next.eventId);
          }
        }
      },
    });
  };

  const clearLongPressTimer = (): void => {
    if (dragState?.longPressTimer !== null && dragState?.longPressTimer !== undefined) {
      window.clearTimeout(dragState.longPressTimer);
      dragState.longPressTimer = null;
    }
  };

  const commitTitleEdit = (): void => {
    const score = history.current;
    const raw = sheetTitleInput.value;
    if (raw.trim() === score.title) {
      sheetTitleInput.value = score.title;
      return;
    }
    const res = changeTitle(score, raw);
    if (!res.ok) {
      setStatus(res.message, 'error');
      sheetTitleInput.value = score.title;
      return;
    }
    commitScoreResult(res);
  };

  sheetTitleInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      commitTitleEdit();
      sheetTitleInput.blur();
    } else if (event.key === 'Escape' && !event.isComposing) {
      sheetTitleInput.value = history.current.title;
      sheetTitleInput.blur();
    }
  });
  sheetTitleInput.addEventListener('change', commitTitleEdit);

  const handleSelectDuration = (nextDuration: InputDuration): void => {
    tool.duration = nextDuration;
    chordMode = false;
    setStatus(
      `${formatDurationLabel(tool.duration, tool.dots, tool.isRest ? 'rest' : 'note')}(${getCurrentDurationTicks()}틱) 선택`,
    );
    toolbar.update(getToolbarState());
    syncOverlay();
    syncCursorReadout();
  };

  const handleToggleDot = (): void => {
    tool.dots = tool.dots === 1 ? 0 : 1;
    setStatus(
      `${formatDurationLabel(tool.duration, tool.dots, tool.isRest ? 'rest' : 'note')}(${getCurrentDurationTicks()}틱) 선택`,
    );
    toolbar.update(getToolbarState());
    syncOverlay();
    syncCursorReadout();
  };

  const handleToggleRest = (): void => {
    tool.isRest = !tool.isRest;
    chordMode = false;
    setStatus(
      tool.isRest
        ? `쉼표 입력 활성 (${formatDurationLabel(tool.duration, tool.dots, 'rest')})`
        : `음표 입력 활성 (${formatDurationLabel(tool.duration, tool.dots, 'note')})`,
    );
    toolbar.update(getToolbarState());
    syncOverlay();
    syncCursorReadout();
  };

  const handleToggleChordMode = (): void => {
    chordMode = !chordMode;
    slurPendingStartId = null;
    tapPreviewKey = null;
    setStatus(
      chordMode
        ? '코드 입력 활성 — 마디를 클릭해 코드를 추가/수정/삭제하세요 (Esc 해제).'
        : '코드 입력을 종료했습니다.',
    );
    toolbar.update(getToolbarState());
    syncOverlay();
    syncCursorReadout();
  };

  const handleToggleLyrics = (): void => {
    showLyrics = !showLyrics;
    inlineEditor.close();
    setStatus(
      showLyrics
        ? '가사 표시 ON — 음표 아래 가사 영역을 클릭해 입력하세요 (Tab으로 다음 음표 이동).'
        : '가사 표시 OFF — 줄 간격을 절약했습니다.',
    );
    renderAll();
  };

  const handleToggleTapToPlace = (): void => {
    tapToPlace = !tapToPlace;
    tapPreviewKey = null;
    setStatus(
      tapToPlace
        ? '바로찍기 ON — 태블릿/S펜 첫 탭으로 즉시 입력됩니다.'
        : '바로찍기 OFF — 호버 없는 환경은 첫 탭 미리보기 후 재탭으로 입력합니다.',
    );
    toolbar.update(getToolbarState());
  };

  const handleTogglePlay = (): void => {
    if (player.isPlaying) {
      player.stop();
      setStatus('재생을 정지했습니다.');
      return;
    }
    inlineEditor.close();
    void player.play().catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : '오디오 재생을 시작할 수 없습니다.';
      setStatus(msg, 'error');
    });
  };

  const handleToggleMetronome = (): void => {
    const next = !player.isMetronomeEnabled;
    player.setMetronomeEnabled(next);
    setStatus(next ? '메트로놈 ON (강박/약박 구분)' : '메트로놈 OFF');
    toolbar.update(getToolbarState());
  };

  const handleToggleAccidental = (acc: AccidentalType): void => {
    const score = history.current;
    const selectedEv = findSelectedEvent(score);
    if (selectedEv && selection) {
      const nextAcc = selectedEv.pitch?.accidental === acc ? undefined : acc;
      const res = setNoteAccidental(score, selection.measureIndex, selectedEv.id, nextAcc);
      commitScoreResult(res, selection.measureIndex);
      return;
    }

    tool.accidental = tool.accidental === acc ? undefined : acc;
    const label = acc === 'n' ? '제자리표' : acc === '#' ? '샵(#)' : '플랫(b)';
    setStatus(tool.accidental ? `다음 입력 임시표: ${label}` : '다음 입력 임시표 해제');
    toolbar.update(getToolbarState());
    syncOverlay();
    syncCursorReadout();
  };

  const handleToggleTie = (): void => {
    const score = history.current;
    const selectedEv = findSelectedEvent(score);
    if (!selectedEv || !selection) {
      setStatus('붙임줄을 연결할 음표를 먼저 선택하세요.', 'error');
      return;
    }
    const res = toggleNoteTie(score, selection.measureIndex, selectedEv.id);
    commitScoreResult(res, selection.measureIndex);
  };

  const handleToggleSlurMode = (): void => {
    if (slurPendingStartId) {
      slurPendingStartId = null;
      setStatus('이음줄 연결을 취소했습니다.');
      renderAll();
      return;
    }

    const score = history.current;
    const selectedEv = findSelectedEvent(score);
    if (!selectedEv || !selection) {
      setStatus('이음줄의 시작 음표를 먼저 선택하세요.', 'error');
      return;
    }

    chordMode = false;
    slurPendingStartId = selectedEv.id;
    const startLabel = selectedEv.pitch ? formatPitchLabel(selectedEv.pitch) : '';
    setStatus(
      `이음줄 시작: ${getMeasureLabel(score, selection.measureIndex)} ${startLabel} — 연결할 끝 음표를 클릭하세요 (Esc 취소).`,
    );
    renderAll();
  };

  const handleCopyMeasure = (): void => {
    const score = history.current;
    const clip = copyMeasureEvents(score, activeMeasureIndex);
    if (!clip) return;
    measureClipboard = clip;
    setStatus(`${getMeasureLabel(score, activeMeasureIndex)} 내용을 복사했습니다. 대상 마디에서 Ctrl+V 또는 붙여넣기를 누르세요.`);
    renderAll();
  };

  const handlePasteMeasure = (): void => {
    if (!measureClipboard) {
      setStatus('먼저 마디를 복사하세요 (Ctrl+C).', 'error');
      return;
    }
    const res = pasteMeasureEvents(history.current, activeMeasureIndex, measureClipboard);
    commitScoreResult(res);
  };

  const handleUndo = (): void => {
    const prev = history.undo();
    if (!prev) return;
    player.notifyScoreChanged();
    inlineEditor.close();
    slurPendingStartId = null;
    tapPreviewKey = null;
    setStatus('실행 취소했습니다.');
    scheduleAutosave();
    renderAll();
  };

  const handleRedo = (): void => {
    const next = history.redo();
    if (!next) return;
    player.notifyScoreChanged();
    inlineEditor.close();
    slurPendingStartId = null;
    tapPreviewKey = null;
    setStatus('다시 실행했습니다.');
    scheduleAutosave();
    renderAll();
  };

  const handleDeleteSelected = (): void => {
    if (!selection) return;
    const res = deleteEventById(history.current, selection.measureIndex, selection.eventId);
    commitScoreResult(res);
  };

  const toolbar = createToolbar(toolbarMount, {
    onSelectDuration: handleSelectDuration,
    onToggleDot: handleToggleDot,
    onToggleRest: handleToggleRest,
    onToggleAccidental: handleToggleAccidental,
    onToggleTie: handleToggleTie,
    onToggleSlurMode: handleToggleSlurMode,
    onToggleChordMode: handleToggleChordMode,
    onToggleLyrics: handleToggleLyrics,
    onToggleTapToPlace: handleToggleTapToPlace,
    onTogglePlay: handleTogglePlay,
    onToggleMetronome: handleToggleMetronome,
    onChangeKey: (key: KeySignature) => {
      const res = changeKeySignature(history.current, key);
      commitScoreResult(res);
    },
    onChangeTimeInput: (rawValue: string) => {
      const parsed = parseTimeSignatureInput(rawValue);
      if (!parsed.ok) {
        setStatus(parsed.message, 'error');
        toolbar.update(getToolbarState());
        return;
      }
      const cur = history.current.timeSignature;
      if (isSameTimeSignature(cur, parsed.value)) {
        toolbar.update(getToolbarState());
        return;
      }
      const res = changeTimeSignature(history.current, parsed.value);
      commitScoreResult(res);
      if (!res.ok) {
        toolbar.update(getToolbarState());
      }
    },
    onChangeBpm: (rawValue: string) => {
      const parsed = Number(rawValue);
      const res = changeBpm(history.current, parsed);
      if (!res.ok) {
        setStatus(res.message, 'error');
        toolbar.update(getToolbarState());
        return;
      }
      commitScoreResult(res, undefined, { keepPlaying: true });
    },
    onUndo: handleUndo,
    onRedo: handleRedo,
    onDeleteSelected: handleDeleteSelected,
    onZoomChange: (delta: number) => applyZoom(zoom + delta),
    onZoomReset: () => applyZoom(1),
    onToggleMeasuresPerLine: handleToggleMeasuresPerLine,
  });

  // 파일 팝오버 (새 악보 / JSON 내보내기 / JSON 불러오기 / A4 인쇄)
  createFilePopover(document.body, FILE_TRIGGER_ID, {
    onNewScore: () => {
      player.notifyScoreChanged();
      inlineEditor.close();
      slurPendingStartId = null;
      chordMode = false;
      activeMeasureIndex = 0;
      const fresh = createEmptyScore();
      commitScoreResult(
        {
          ok: true,
          score: fresh,
          selectedEventId: null,
          message: '새 악보로 초기화했습니다. (Ctrl+Z 한 번으로 이전 악보를 복구할 수 있습니다.)',
        },
        undefined,
        { immediateSave: true },
      );
    },
    onExportJson: () => {
      const score = history.current;
      const json = serializeScore(score);
      const filename = makeSafeFilename(score.title);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus(`"${filename}" 파일을 내보냈습니다.`);
    },
    onImportJsonFile: (file: File) => {
      void file
        .text()
        .then((text) => {
          const parsed = parseAndValidateScoreJson(text);
          if (!parsed.ok) {
            // 실패 시 현재 악보, Undo 스택, 자동 저장 모두 그대로 보존
            setStatus(`JSON 불러오기 실패: ${parsed.error}`, 'error');
            return;
          }
          player.notifyScoreChanged();
          inlineEditor.close();
          slurPendingStartId = null;
          chordMode = false;
          activeMeasureIndex = 0;
          commitScoreResult(
            {
              ok: true,
              score: parsed.score,
              selectedEventId: null,
              message: `"${file.name}" 불러오기 완료 (Ctrl+Z 한 번으로 이전 악보로 복구 가능).`,
            },
            undefined,
            { immediateSave: true },
          );
        })
        .catch(() => {
          setStatus(`파일을 읽는 데 실패했습니다: ${file.name}`, 'error');
        });
    },
  });

  const measurePopover = createMeasurePopover(document.body, MEASURE_TRIGGER_ID, {
    onSelectMeasure: (index: number) => {
      activeMeasureIndex = index;
      renderAll();
    },
    onCopyMeasure: handleCopyMeasure,
    onPasteMeasure: handlePasteMeasure,
    onClearMeasure: () => {
      const res = clearMeasureEvents(history.current, activeMeasureIndex);
      commitScoreResult(res);
    },
    onAddRow: () => {
      const res = addSystemRow(history.current);
      commitScoreResult(res);
    },
    onRemoveRow: () => {
      const res = removeLastSystemRow(history.current);
      commitScoreResult(res);
    },
    onSetKeyOverride: (key: KeySignature | undefined) => {
      const res = setMeasureKeySignature(history.current, activeMeasureIndex, key);
      commitScoreResult(res);
    },
    onSetTimeOverride: (rawValue: string | undefined) => {
      if (!rawValue) {
        const res = setMeasureTimeSignature(history.current, activeMeasureIndex, undefined);
        commitScoreResult(res);
        return;
      }
      const parsed = parseTimeSignatureInput(rawValue);
      if (!parsed.ok) {
        setStatus(parsed.message, 'error');
        return;
      }
      const res = setMeasureTimeSignature(history.current, activeMeasureIndex, parsed.value);
      commitScoreResult(res);
    },
    onSetPickupTicks: (ticks: number | undefined) => {
      const res = setPickupTicks(history.current, ticks);
      commitScoreResult(res);
    },
    onSetSection: (label: string | null) => {
      const res = setMeasureSection(history.current, activeMeasureIndex, label);
      commitScoreResult(res);
    },
    onSetFirstBeatChord: (symbol: string) => {
      const res = setChordAtTick(history.current, activeMeasureIndex, 0, symbol);
      commitScoreResult(res);
    },
    onSetBarlineStart: (value: MeasureBarlineStart) => {
      const res = setMeasureBarline(history.current, activeMeasureIndex, 'start', value);
      commitScoreResult(res);
    },
    onSetBarlineEnd: (value: MeasureBarlineEnd) => {
      const res = setMeasureBarline(history.current, activeMeasureIndex, 'end', value);
      commitScoreResult(res);
    },
    onSetRepetition: (mark: RepetitionMark) => {
      const res = setMeasureRepetition(history.current, activeMeasureIndex, mark);
      commitScoreResult(res);
    },
    onSetVolta: (type: VoltaEndingType, label: string) => {
      const res = setMeasureVolta(
        history.current,
        activeMeasureIndex,
        type === 'none' ? undefined : { type, label },
      );
      commitScoreResult(res);
    },
  });

  /**
   * 줌 배율·DPR 무관 단일 좌표 변환 진입점:
   * 실제 렌더링된 overlay SVG의 getBoundingClientRect() + viewBox 기준 정규화.
   */
  const getSvgPoint = (event: PointerEvent): { x: number; y: number } | null => {
    if (!currentLayout) return null;
    return clientToSvgPointFromElement(event.clientX, event.clientY, overlaySvg, {
      width: currentLayout.width,
      height: currentLayout.height,
    });
  };

  scoreStage.addEventListener('contextmenu', (event) => {
    event.preventDefault();
  });

  scoreStage.addEventListener('pointermove', (event) => {
    if (!currentLayout) return;

    if (dragState && dragState.pointerId === event.pointerId) {
      const dx = event.clientX - dragState.startClientX;
      const dy = event.clientY - dragState.startClientY;
      const dist = Math.hypot(dx, dy);

      if (dist > DRAG_THRESHOLD_PX) {
        clearLongPressTimer();
        if (!dragState.moved) {
          dragState.moved = true;
          renderAll();
        }
      }

      if (dragState.moved) {
        // 터치/S펜 드래그 중 페이지 스크롤 충돌 방지
        event.preventDefault();
        const svgPt = getSvgPoint(event);
        const measure = currentLayout.measures[dragState.measureIndex];
        if (svgPt && measure) {
          const mapped = yToPitch(svgPt.y, measure.topLineY, measure.lineSpacing);
          dragState.currentDiatonic = mapped.diatonicIndex;
          dragState.currentY = mapped.y;
        }
      }

      syncOverlay();
      syncCursorReadout();
      return;
    }

    // 호버 가능한 포인터(mouse 등)에서만 라이브 호버 미리보기 갱신
    if (event.pointerType === 'touch') return;
    const svgPt = getSvgPoint(event);
    if (!svgPt) return;
    hoverTarget = mapPointToTarget(svgPt.x, svgPt.y, currentLayout, {
      durationTicks: getCurrentDurationTicks(),
      hitPaddingPx: getHitPaddingForPointer(event.pointerType),
    });
    syncOverlay();
    syncCursorReadout();
  });

  scoreStage.addEventListener('pointerleave', (event) => {
    if (dragState || event.pointerType === 'touch') return;
    hoverTarget = null;
    syncOverlay();
    syncCursorReadout();
  });

  scoreStage.addEventListener('pointerdown', (event) => {
    if (!currentLayout) return;
    const svgPt = getSvgPoint(event);
    if (!svgPt) return;

    const pointerType = event.pointerType || 'mouse';
    const hitPaddingPx = getHitPaddingForPointer(pointerType);
    const isNonHoverPointer = pointerType === 'touch' || pointerType === 'pen';

    // 1) 섹션 라벨 클릭 편집
    if (event.button === 0) {
      for (const m of currentLayout.measures) {
        const box = m.sectionBox;
        if (
          box &&
          svgPt.x >= box.left &&
          svgPt.x <= box.right &&
          svgPt.y >= box.top &&
          svgPt.y <= box.bottom
        ) {
          event.preventDefault();
          activeMeasureIndex = m.measureIndex;
          openSectionEditorAt(m.measureIndex);
          return;
        }
      }
    }

    // 2) 가사 영역 클릭 편집 (가사 표시 ON일 때)
    if (event.button === 0 && showLyrics) {
      const score = history.current;
      for (const m of currentLayout.measures) {
        if (m.lyricY === undefined) continue;
        if (Math.abs(svgPt.y - (m.lyricY - 3)) <= 14) {
          for (let eIdx = 0; eIdx < m.notes.length; eIdx++) {
            const hit = m.notes[eIdx]!;
            if (hit.kind !== 'note') continue;
            if (Math.abs(svgPt.x - hit.x) <= 18) {
              event.preventDefault();
              if (isTieContinuation(score, m.measureIndex, eIdx)) {
                setStatus('붙임줄 뒷음에는 가사를 입력할 수 없습니다.', 'error');
                return;
              }
              activeMeasureIndex = m.measureIndex;
              openLyricEditorFor(m.measureIndex, hit.eventId);
              return;
            }
          }
        }
      }
    }

    // 3) 기존 코드 심볼 클릭 또는 코드 입력 토글 ON
    if (event.button === 0) {
      if (!chordMode) {
        for (const m of currentLayout.measures) {
          const hitChord = m.chordBoxes?.find(
            (b) => svgPt.x >= b.left && svgPt.x <= b.right && svgPt.y >= b.top && svgPt.y <= b.bottom,
          );
          if (hitChord) {
            event.preventDefault();
            activeMeasureIndex = m.measureIndex;
            openChordEditorAt(m.measureIndex, hitChord.tick);
            return;
          }
        }
      } else {
        const bandMeasure = findMeasureAtPoint(svgPt.x, svgPt.y, currentLayout, 64);
        if (bandMeasure) {
          event.preventDefault();
          activeMeasureIndex = bandMeasure.measureIndex;
          const effTs = getEffectiveTimeSignature(history.current, bandMeasure.measureIndex);
          const beatTicks = getBeatTicks(effTs);
          const tick = xToTick(svgPt.x, bandMeasure, beatTicks, beatTicks);
          openChordEditorAt(bandMeasure.measureIndex, tick);
          return;
        }
      }
    }

    const target = mapPointToTarget(svgPt.x, svgPt.y, currentLayout, {
      durationTicks: getCurrentDurationTicks(),
      hitPaddingPx,
    });

    if (target.type !== 'outside') {
      activeMeasureIndex = target.measureIndex;
    }

    if (event.button === 2) {
      if (slurPendingStartId) {
        slurPendingStartId = null;
        setStatus('이음줄 연결을 취소했습니다.');
        renderAll();
        return;
      }
      if (target.type === 'note') {
        const res = deleteEventById(history.current, target.measureIndex, target.hit.eventId);
        commitScoreResult(res);
      }
      return;
    }

    if (event.button !== 0) return;

    if (slurPendingStartId) {
      if (target.type === 'note') {
        const startId = slurPendingStartId;
        slurPendingStartId = null;
        const res = toggleSlurSpan(history.current, startId, target.hit.eventId);
        if (!res.ok) {
          setStatus(res.message, 'error');
          renderAll();
          return;
        }
        commitScoreResult(res, target.measureIndex);
        return;
      }
      slurPendingStartId = null;
      setStatus('이음줄 연결을 취소했습니다.');
      renderAll();
      return;
    }

    if (target.type === 'note') {
      tapPreviewKey = null;
      const score = history.current;
      const measure = score.measures[target.measureIndex];
      const existing = measure?.events.find((ev) => ev.id === target.hit.eventId);
      if (!existing || !existing.pitch) return;

      selection = { measureIndex: target.measureIndex, eventId: target.hit.eventId };
      const originDiatonic = diatonicIndex(existing.pitch.step, existing.pitch.octave);

      const timer = window.setTimeout(() => {
        if (!dragState || dragState.moved) return;
        dragState.longPressTriggered = true;
        const delRes = deleteEventById(history.current, dragState.measureIndex, dragState.eventId);
        dragState = null;
        commitScoreResult(delRes);
      }, LONG_PRESS_MS);

      dragState = {
        pointerId: event.pointerId,
        eventId: target.hit.eventId,
        measureIndex: target.measureIndex,
        startClientX: event.clientX,
        startClientY: event.clientY,
        originDiatonic,
        currentDiatonic: originDiatonic,
        currentY: target.hit.y,
        x: target.hit.x,
        moved: false,
        accidental: existing.pitch.accidental,
        longPressTimer: timer,
        longPressTriggered: false,
      };

      scoreStage.setPointerCapture(event.pointerId);
      renderAll();
      setStatus(
        `${getMeasureLabel(score, target.measureIndex)} ${formatPitchLabel(existing.pitch)} 선택 — 드래그로 이동, 길게 누르기/Del 삭제`,
      );
      return;
    }

    if (target.type === 'insert') {
      // 호버 없는 터치/S펜에서 바로찍기 OFF일 때: 첫 탭 미리보기 → 같은 위치 재탭으로 확정
      if (isNonHoverPointer && !tapToPlace) {
        const sameAsPreview =
          tapPreviewKey &&
          tapPreviewKey.measureIndex === target.measureIndex &&
          tapPreviewKey.tick === target.tick &&
          tapPreviewKey.diatonicIndex === target.pitch.diatonicIndex;

        if (!sameAsPreview) {
          tapPreviewKey = {
            measureIndex: target.measureIndex,
            tick: target.tick,
            diatonicIndex: target.pitch.diatonicIndex,
          };
          hoverTarget = target;
          syncOverlay();
          syncCursorReadout();
          const label = tool.isRest
            ? '쉼표'
            : formatPitchLabel({ step: target.pitch.step, octave: target.pitch.octave });
          setStatus(`미리보기: ${getMeasureLabel(history.current, target.measureIndex)} ${label} — 한 번 더 탭하면 입력됩니다 (또는 상단 "바로찍기" ON).`);
          return;
        }
      }

      const draft = tool.isRest
        ? {
            kind: 'rest' as const,
            duration: tool.duration,
            dots: tool.dots,
          }
        : {
            kind: 'note' as const,
            duration: tool.duration,
            dots: tool.dots,
            pitch: {
              step: target.pitch.step,
              octave: target.pitch.octave,
              ...(tool.accidental ? { accidental: tool.accidental } : {}),
            },
          };

      const res = placeEventAtTick(history.current, target.measureIndex, target.tick, draft);
      commitScoreResult(res, target.measureIndex);
      return;
    }

    tapPreviewKey = null;
    if (selection) {
      selection = null;
      renderAll();
    }
  });

  const finishDrag = (event: PointerEvent, cancelled: boolean): void => {
    if (!dragState || dragState.pointerId !== event.pointerId) return;
    clearLongPressTimer();
    const active = dragState;
    dragState = null;

    if (scoreStage.hasPointerCapture(event.pointerId)) {
      scoreStage.releasePointerCapture(event.pointerId);
    }

    if (active.longPressTriggered) return;

    if (!cancelled && active.moved && active.currentDiatonic !== active.originDiatonic) {
      const nextPitch = fromDiatonicIndex(active.currentDiatonic);
      const res = moveNotePitch(history.current, active.measureIndex, active.eventId, nextPitch);
      commitScoreResult(res, active.measureIndex);
    } else {
      renderAll();
    }
  };

  scoreStage.addEventListener('pointerup', (event) => finishDrag(event, false));
  scoreStage.addEventListener('pointercancel', (event) => finishDrag(event, true));

  // A4 세로 인쇄: 4마디 1줄 분할 레이어 구성 및 해제
  window.addEventListener('beforeprint', () => {
    player.notifyScoreChanged();
    inlineEditor.close();
    buildPrintSystems(printSystemsLayer, history.current, showLyrics);
    sheetPaper.classList.add('has-print-systems');
  });

  window.addEventListener('afterprint', () => {
    sheetPaper.classList.remove('has-print-systems');
    clearPrintSystems(printSystemsLayer);
  });

  window.addEventListener('keydown', (event) => {
    const activeEl = document.activeElement as HTMLElement | null;
    const isTextControl =
      activeEl?.tagName === 'INPUT' ||
      activeEl?.tagName === 'TEXTAREA' ||
      activeEl?.tagName === 'SELECT' ||
      activeEl?.isContentEditable;
    if (isTextControl) return;

    if (event.code === 'Space' || event.key === ' ') {
      event.preventDefault();
      handleTogglePlay();
      return;
    }

    const isMod = event.ctrlKey || event.metaKey;
    if (isMod) {
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        handleUndo();
      } else if ((key === 'z' && event.shiftKey) || key === 'y') {
        event.preventDefault();
        handleRedo();
      } else if (key === 'c') {
        event.preventDefault();
        handleCopyMeasure();
      } else if (key === 'v') {
        event.preventDefault();
        handlePasteMeasure();
      }
      return;
    }

    const inToolbar = Boolean(activeEl?.closest('[role="toolbar"]'));

    switch (event.key) {
      case '1':
        handleSelectDuration('w');
        break;
      case '2':
        handleSelectDuration('h');
        break;
      case '3':
        handleSelectDuration('q');
        break;
      case '4':
        handleSelectDuration('8');
        break;
      case '5':
        handleSelectDuration('16');
        break;
      case '6':
        handleSelectDuration('32');
        break;
      case '.':
        handleToggleDot();
        break;
      case 'r':
      case 'R':
        handleToggleRest();
        break;
      case '#':
        handleToggleAccidental('#');
        break;
      case 'b':
      case 'B':
        handleToggleAccidental('b');
        break;
      case 'n':
      case 'N':
        handleToggleAccidental('n');
        break;
      case 't':
      case 'T':
        handleToggleTie();
        break;
      case 's':
      case 'S':
        handleToggleSlurMode();
        break;
      case 'Delete':
      case 'Backspace':
        if (selection) {
          event.preventDefault();
          handleDeleteSelected();
        }
        break;
      case 'ArrowUp':
      case 'ArrowDown': {
        if (inToolbar || !selection) return;
        const selectedEv = findSelectedEvent(history.current);
        if (!selectedEv?.pitch) return;
        event.preventDefault();
        const delta = event.key === 'ArrowUp' ? 1 : -1;
        const nextIdx = clampDiatonicIndex(
          diatonicIndex(selectedEv.pitch.step, selectedEv.pitch.octave) + delta,
        );
        const res = moveNotePitch(
          history.current,
          selection.measureIndex,
          selection.eventId,
          fromDiatonicIndex(nextIdx),
        );
        commitScoreResult(res, selection.measureIndex);
        break;
      }
      case 'Escape':
        inlineEditor.cancel();
        slurPendingStartId = null;
        chordMode = false;
        tapPreviewKey = null;
        selection = null;
        tool.accidental = undefined;
        setStatus('선택 및 대기 상태를 해제했습니다.');
        renderAll();
        break;
      default:
        break;
    }
  });

  renderAll();
  applyZoom(zoom);
  if (startupNotice) {
    setStatus(startupNotice.message, startupNotice.tone);
  }

  // PWA Service Worker 등록 (웹/iPad/iPhone HTTPS 환경 전용; Electron/Capacitor 제외)
  let isNativeApp = false;
  try {
    isNativeApp = Capacitor.isNativePlatform();
  } catch {
    isNativeApp = false;
  }
  if (
    !desktopBridge &&
    !isNativeApp &&
    'serviceWorker' in navigator &&
    (location.protocol === 'https:' ||
      location.hostname === 'localhost' ||
      location.hostname === '127.0.0.1')
  ) {
    window.addEventListener('load', () => {
      void navigator.serviceWorker.register('./sw.js').catch(() => {
        // 오프라인 캐시 등록 실패는 편집 기능을 중단시키지 않는다.
      });
    });
  }
}

init();
