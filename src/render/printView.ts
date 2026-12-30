/**
 * A4 세로 인쇄 전용 시스템(4마디 1줄) 분할 렌더러.
 * - beforeprint 시 선택/활성/커서 색상이 제거된 흑백 선명 SVG를 생성하고
 *   4마디 1줄 단위로 viewBox 슬라이싱해 break-inside: avoid 컨테이너에 배치한다.
 * - afterprint 시 임시 인쇄 레이어를 제거한다.
 */

import type { Score } from '../core/schema';
import { renderScoreSvg } from './scoreRenderer';

export function buildPrintSystems(
  container: HTMLElement,
  score: Score,
  showLyrics: boolean,
): void {
  container.innerHTML = '';

  const scratch = document.createElement('div');
  const layout = renderScoreSvg(scratch, score, {
    selectedEventId: null,
    slurPendingStartId: null,
    activeMeasureIndex: null,
    dimmedEventId: null,
    showLyrics,
    measuresPerLine: 4,
  });

  const sourceSvg = scratch.querySelector('svg');
  if (!sourceSvg || layout.measures.length === 0) return;

  // 행별 상단·하단 경계 산출
  const rowBounds = new Map<number, { minTop: number; maxBottom: number }>();
  for (const m of layout.measures) {
    const repOffset = 18;
    const chordTop = (m.chordY ?? m.topLineY - 26) - 18;
    const secTop = m.sectionBox ? m.sectionBox.top - 6 : m.topLineY - 40 - repOffset;
    const mTop = Math.min(secTop, chordTop, m.topLineY - 44);
    const mBottom = Math.max(
      m.topLineY + m.lineSpacing * 4 + 34,
      m.lyricY !== undefined ? m.lyricY + 14 : 0,
    );

    const existing = rowBounds.get(m.rowIndex);
    if (!existing) {
      rowBounds.set(m.rowIndex, { minTop: mTop, maxBottom: mBottom });
    } else {
      existing.minTop = Math.min(existing.minTop, mTop);
      existing.maxBottom = Math.max(existing.maxBottom, mBottom);
    }
  }

  const rowIndices = Array.from(rowBounds.keys()).sort((a, b) => a - b);

  for (let i = 0; i < rowIndices.length; i++) {
    const rIdx = rowIndices[i]!;
    const cur = rowBounds.get(rIdx)!;

    let yStart = i === 0 ? 0 : Math.floor((rowBounds.get(rowIndices[i - 1]!)!.maxBottom + cur.minTop) / 2);
    let yEnd =
      i === rowIndices.length - 1
        ? layout.height
        : Math.ceil((cur.maxBottom + rowBounds.get(rowIndices[i + 1]!)!.minTop) / 2);

    yStart = Math.max(0, yStart);
    yEnd = Math.min(layout.height, Math.max(yStart + 40, yEnd));
    const sliceHeight = yEnd - yStart;

    const wrapper = document.createElement('div');
    wrapper.className = 'print-system';

    const clonedSvg = sourceSvg.cloneNode(true) as SVGSVGElement;
    clonedSvg.setAttribute('viewBox', `0 ${yStart} ${layout.width} ${sliceHeight}`);
    clonedSvg.setAttribute('width', '100%');
    clonedSvg.removeAttribute('height');
    clonedSvg.style.display = 'block';
    clonedSvg.style.width = '100%';
    clonedSvg.style.height = 'auto';

    wrapper.appendChild(clonedSvg);
    container.appendChild(wrapper);
  }
}

export function clearPrintSystems(container: HTMLElement): void {
  container.innerHTML = '';
}
