/**
 * 인터랙티브 SVG 오버레이 렌더러.
 * 호버 반투명 미리보기 음표, 드래그 음높이 가이드, 선택 링, 이음줄 시작 표시를 갱신한다.
 */

import type { MappedPointTarget, MeasureLayout, NoteHitBox, ScoreLayout } from '../core/coordMap';
import {
  type AccidentalType,
  type EventDuration,
  TREBLE_TOP_LINE_DIATONIC,
  formatPitchLabel,
} from '../core/schema';

const SVG_NS = 'http://www.w3.org/2000/svg';

export interface OverlayState {
  layout: ScoreLayout | null;
  selectedEventId: string | null;
  slurPendingStartId: string | null;
  activeMeasureIndex: number | null;
  playingCursor: { measureIndex: number; eventId: string } | null;
  chordMode: boolean;
  hoverTarget: MappedPointTarget | null;
  dragging: {
    eventId: string;
    measureIndex: number;
    x: number;
    y: number;
    diatonicIndex: number;
    label: string;
  } | null;
  tool: {
    kind: 'note' | 'rest';
    duration: EventDuration;
    dots: 0 | 1;
    accidental?: AccidentalType;
  };
}

function el<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, val] of Object.entries(attrs)) {
    node.setAttribute(key, String(val));
  }
  return node;
}

function findNoteHit(layout: ScoreLayout, eventId: string): NoteHitBox | null {
  for (const measure of layout.measures) {
    const hit = measure.notes.find((n) => n.eventId === eventId && n.kind === 'note');
    if (hit) return hit;
  }
  return null;
}

function appendLedgerLines(
  svg: SVGSVGElement,
  x: number,
  diatonicIdx: number,
  measure: MeasureLayout,
  color: string,
  opacity: number,
): void {
  const halfSpace = measure.lineSpacing / 2;
  const topLine = TREBLE_TOP_LINE_DIATONIC; // F5 = 38
  const bottomLine = topLine - 8; // E4 = 30

  if (diatonicIdx > topLine + 1) {
    for (let idx = topLine + 2; idx <= diatonicIdx; idx += 2) {
      const ly = measure.topLineY - (idx - topLine) * halfSpace;
      svg.appendChild(
        el('line', {
          x1: x - 12,
          x2: x + 12,
          y1: ly,
          y2: ly,
          stroke: color,
          'stroke-width': 1.5,
          opacity,
        }),
      );
    }
  } else if (diatonicIdx < bottomLine - 1) {
    for (let idx = bottomLine - 2; idx >= diatonicIdx; idx -= 2) {
      const ly = measure.topLineY + (topLine - idx) * halfSpace;
      svg.appendChild(
        el('line', {
          x1: x - 12,
          x2: x + 12,
          y1: ly,
          y2: ly,
          stroke: color,
          'stroke-width': 1.5,
          opacity,
        }),
      );
    }
  }
}

function appendGhostNote(
  svg: SVGSVGElement,
  x: number,
  y: number,
  diatonicIdx: number,
  measure: MeasureLayout,
  tool: OverlayState['tool'],
  status: 'normal' | 'blocked' | 'drag',
  badgeText?: string,
): void {
  const color =
    status === 'blocked' ? '#dc2626' : status === 'drag' ? '#1d4ed8' : '#2563eb';
  const fillOpacity = status === 'drag' ? 0.85 : 0.45;
  const strokeOpacity = status === 'drag' ? 0.95 : 0.72;
  const isHollow = tool.duration === 'w' || tool.duration === 'h';
  const hasStem = tool.kind === 'note' && tool.duration !== 'w';
  const stemUp = diatonicIdx < TREBLE_TOP_LINE_DIATONIC - 4; // B4 아래면 기둥 위로

  // 수직 박자 가이드 선
  const bottomY = measure.topLineY + measure.lineSpacing * 4;
  svg.appendChild(
    el('line', {
      x1: x,
      x2: x,
      y1: measure.topLineY - 10,
      y2: bottomY + 10,
      stroke: color,
      'stroke-width': 1,
      'stroke-dasharray': status === 'blocked' ? '3 3' : '2 3',
      opacity: status === 'drag' ? 0.5 : 0.35,
    }),
  );

  if (tool.kind === 'rest' && status !== 'drag') {
    const restY = measure.topLineY + measure.lineSpacing * 2;
    svg.appendChild(
      el('rect', {
        x: x - 11,
        y: restY - 10,
        width: 22,
        height: 20,
        rx: 4,
        fill: color,
        'fill-opacity': 0.16,
        stroke: color,
        'stroke-width': 1.5,
        'stroke-dasharray': status === 'blocked' ? '3 2' : 'none',
      }),
    );
    const label = el('text', {
      x,
      y: restY + 4,
      'text-anchor': 'middle',
      fill: color,
      'font-size': 10.5,
      'font-weight': 700,
      'font-family': 'system-ui, sans-serif',
    });
    label.textContent =
      tool.duration === 'w'
        ? '온쉼'
        : tool.duration === 'h'
          ? '2쉼'
          : tool.duration === 'q'
            ? '4쉼'
            : tool.duration === '8'
              ? '8쉼'
              : tool.duration === '16'
                ? '16쉼'
                : '32쉼';
    svg.appendChild(label);
  } else {
    appendLedgerLines(svg, x, diatonicIdx, measure, color, strokeOpacity);

    // 임시표 미리보기
    if (status !== 'drag' && tool.accidental) {
      const accNode = el('text', {
        x: x - 14,
        y: y + 5,
        'text-anchor': 'middle',
        fill: color,
        'font-size': 15,
        'font-weight': 700,
        opacity: strokeOpacity,
        'font-family': 'system-ui, sans-serif',
      });
      accNode.textContent = tool.accidental === '#' ? '♯' : tool.accidental === 'b' ? '♭' : '♮';
      svg.appendChild(accNode);
    }

    // 음표 머리
    svg.appendChild(
      el('ellipse', {
        cx: x,
        cy: y,
        rx: 6.2,
        ry: 4.5,
        transform: `rotate(-18 ${x} ${y})`,
        fill: isHollow && status !== 'drag' ? '#ffffff' : color,
        'fill-opacity': isHollow && status !== 'drag' ? 0.85 : fillOpacity,
        stroke: color,
        'stroke-width': status === 'blocked' ? 2 : 1.7,
        'stroke-dasharray': status === 'blocked' ? '3 2' : 'none',
        'stroke-opacity': strokeOpacity,
      }),
    );

    // 기둥
    if (hasStem) {
      const stemX = stemUp ? x + 5.6 : x - 5.6;
      const stemY2 = stemUp ? y - 36 : y + 36;
      svg.appendChild(
        el('line', {
          x1: stemX,
          x2: stemX,
          y1: y,
          y2: stemY2,
          stroke: color,
          'stroke-width': 1.6,
          opacity: strokeOpacity,
        }),
      );

      // 8/16/32분음표 깃발 힌트
      const flagCount =
        tool.duration === '32' ? 3 : tool.duration === '16' ? 2 : tool.duration === '8' ? 1 : 0;
      for (let f = 0; f < flagCount; f++) {
        const fy = stemUp ? stemY2 + f * 5.2 : stemY2 - f * 5.2;
        const dir = stemUp ? 1 : -1;
        svg.appendChild(
          el('path', {
            d: `M ${stemX} ${fy} Q ${stemX + 10} ${fy + 4.5 * dir} ${stemX + 7} ${fy + 11.5 * dir}`,
            fill: 'none',
            stroke: color,
            'stroke-width': 1.7,
            opacity: strokeOpacity,
          }),
        );
      }
    }

    // 점음표 힌트
    if (tool.dots === 1 && status !== 'drag') {
      svg.appendChild(
        el('circle', {
          cx: x + 11,
          cy: y - 1,
          r: 2.3,
          fill: color,
          opacity: strokeOpacity,
        }),
      );
    }
  }

  // 상태/음높이 배지 (색상 외 텍스트 병행)
  if (badgeText) {
    const badgeY = Math.max(16, y - 18);
    const pillWidth = Math.max(36, badgeText.length * 8.2 + 12);
    svg.appendChild(
      el('rect', {
        x: x - pillWidth / 2,
        y: badgeY - 12,
        width: pillWidth,
        height: 17,
        rx: 5,
        fill: status === 'blocked' ? '#991b1b' : '#1e3a8a',
        opacity: 0.92,
      }),
    );
    const text = el('text', {
      x,
      y: badgeY,
      'text-anchor': 'middle',
      fill: '#ffffff',
      'font-size': 10.5,
      'font-weight': 700,
      'font-family': 'system-ui, sans-serif',
    });
    text.textContent = badgeText;
    svg.appendChild(text);
  }
}

export function renderOverlay(svg: SVGSVGElement, state: OverlayState): void {
  svg.innerHTML = '';
  const { layout } = state;
  if (!layout) return;

  svg.setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`);

  // 0-A) 재생 커서 하이라이트 (활성 마디 + 현재 발음 음표/쉼표 위치)
  if (state.playingCursor) {
    const playM = layout.measures[state.playingCursor.measureIndex];
    if (playM) {
      svg.appendChild(
        el('rect', {
          x: playM.staveX,
          y: playM.topLineY - 5,
          width: playM.staveWidth,
          height: playM.lineSpacing * 4 + 10,
          fill: 'rgba(16, 185, 129, 0.08)',
          stroke: '#059669',
          'stroke-width': 1.5,
          rx: 2,
        }),
      );
      const hit = playM.notes.find((n) => n.eventId === state.playingCursor!.eventId);
      if (hit) {
        svg.appendChild(
          el('line', {
            x1: hit.x,
            x2: hit.x,
            y1: playM.topLineY - 12,
            y2: playM.topLineY + playM.lineSpacing * 4 + 12,
            stroke: '#059669',
            'stroke-width': 2.2,
            opacity: 0.9,
          }),
        );
        if (hit.kind === 'note') {
          svg.appendChild(
            el('circle', {
              cx: hit.x,
              cy: hit.y,
              r: 12,
              fill: 'rgba(16, 185, 129, 0.18)',
              stroke: '#059669',
              'stroke-width': 2,
            }),
          );
        }
      }
    }
  }

  // 0-B) 활성 마디 상단 강조선 (마디 팝오버 편집 대상 표시)
  if (state.activeMeasureIndex !== null) {
    const activeM = layout.measures[state.activeMeasureIndex];
    if (activeM) {
      svg.appendChild(
        el('rect', {
          x: activeM.staveX,
          y: activeM.topLineY - 3,
          width: activeM.staveWidth,
          height: activeM.lineSpacing * 4 + 6,
          fill: 'rgba(37, 99, 235, 0.035)',
          stroke: 'rgba(29, 78, 216, 0.25)',
          'stroke-width': 1,
          rx: 2,
        }),
      );
    }
  }

  // 1) 선택된 음표 링
  if (state.selectedEventId) {
    const hit = findNoteHit(layout, state.selectedEventId);
    if (hit) {
      svg.appendChild(
        el('circle', {
          cx: hit.x,
          cy: hit.y,
          r: 12,
          fill: 'rgba(29, 78, 216, 0.1)',
          stroke: '#1d4ed8',
          'stroke-width': 2,
          'stroke-dasharray': '3 2',
        }),
      );
    }
  }

  // 2) 이음줄 시작 대기 표시 + 다른 음표 호버 시 미리보기 곡선
  if (state.slurPendingStartId) {
    const startHit = findNoteHit(layout, state.slurPendingStartId);
    if (startHit) {
      svg.appendChild(
        el('circle', {
          cx: startHit.x,
          cy: startHit.y,
          r: 14,
          fill: 'rgba(124, 58, 237, 0.14)',
          stroke: '#7c3aed',
          'stroke-width': 2,
          'stroke-dasharray': '4 2',
        }),
      );

      if (
        state.hoverTarget?.type === 'note' &&
        state.hoverTarget.hit.eventId !== state.slurPendingStartId
      ) {
        const endHit = state.hoverTarget.hit;
        const midX = (startHit.x + endHit.x) / 2;
        const midY = Math.min(startHit.y, endHit.y) - 24;
        svg.appendChild(
          el('path', {
            d: `M ${startHit.x} ${startHit.y} Q ${midX} ${midY} ${endHit.x} ${endHit.y}`,
            fill: 'none',
            stroke: '#7c3aed',
            'stroke-width': 2,
            'stroke-dasharray': '5 3',
            opacity: 0.85,
          }),
        );
      }
    }
  }

  // 3) 드래그 중인 음표 실시간 위치 미리보기
  if (state.dragging) {
    const measure = layout.measures[state.dragging.measureIndex];
    if (measure) {
      appendGhostNote(
        svg,
        state.dragging.x,
        state.dragging.y,
        state.dragging.diatonicIndex,
        measure,
        { kind: 'note', duration: 'q', dots: 0 },
        'drag',
        state.dragging.label,
      );
    }
    return;
  }

  // 4) 호버 상태
  const target = state.hoverTarget;
  if (!target || target.type === 'outside') return;

  if (target.type === 'note') {
    const color = state.slurPendingStartId ? '#7c3aed' : '#2563eb';
    svg.appendChild(
      el('circle', {
        cx: target.hit.x,
        cy: target.hit.y,
        r: 13,
        fill: state.slurPendingStartId ? 'rgba(124, 58, 237, 0.12)' : 'rgba(37, 99, 235, 0.08)',
        stroke: color,
        'stroke-width': 1.5,
      }),
    );
    return;
  }

  // 이음줄 대기 또는 코드 입력 토글 중에는 빈 오선 미리보기 음표를 숨겨 실수 입력을 방지한다.
  if (state.slurPendingStartId) return;
  if (state.chordMode) {
    svg.appendChild(
      el('line', {
        x1: target.x,
        x2: target.x,
        y1: target.measure.chordY ? target.measure.chordY - 14 : target.measure.topLineY - 36,
        y2: target.measure.topLineY,
        stroke: '#0f766e',
        'stroke-width': 1.5,
        'stroke-dasharray': '3 2',
      }),
    );
    const lbl = el('text', {
      x: target.x,
      y: (target.measure.chordY ?? target.measure.topLineY - 26) - 4,
      'text-anchor': 'middle',
      fill: '#0f766e',
      'font-size': 10,
      'font-weight': 700,
      'font-family': 'system-ui, sans-serif',
    });
    lbl.textContent = '+코드';
    svg.appendChild(lbl);
    return;
  }

  const blocked = target.overflows || target.overlapsNote;
  const pitchLabel =
    state.tool.kind === 'note'
      ? formatPitchLabel({
          step: target.pitch.step,
          octave: target.pitch.octave,
          ...(state.tool.accidental ? { accidental: state.tool.accidental } : {}),
        })
      : '쉼표';
  const badge = target.overflows
    ? '박자 초과'
    : target.overlapsNote
      ? '음표 겹침'
      : pitchLabel;

  appendGhostNote(
    svg,
    target.x,
    target.pitch.y,
    target.pitch.diatonicIndex,
    target.measure,
    state.tool,
    blocked ? 'blocked' : 'normal',
    badge,
  );
}
