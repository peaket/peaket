// 고정 띠의 실제 높이를 문서 스크롤 여백으로 넘긴다(WCAG 2.4.11, docs/frontend.md §5.11 '초점이 가려지지 않게').
// 소비자 웹 apps/web/src/shared/lib/sticky-inset.ts(useStickyInset)와 같은 방식이다: 띠에 콜백 ref를 달면 지금 그려진 높이(px, 올림)를
// html의 scroll-padding-top·bottom에 CSSOM으로 넣고, 줄바꿈·글자 확대로 띠가 높아지면 ResizeObserver가 다시 잰다.
// 같은 쪽에 띠가 여럿이면 가장 높은 것을 쓰고, 띠가 모두 빠지면 여백을 지운다. CSSOM으로 넣으므로 CSP(style-src)에 걸리지 않는다.
// 뿌리 요소의 :has() 스타일에 기대지 않는다(Firefox가 뒤늦게 그린 띠에 대해 다시 계산하지 않은 일, CIFIX-web-2026-12-07 C).
// 이 파일을 가져오는 부품은 모두 'use client'다.
import { useCallback } from 'react';

export type StickyEdge = 'top' | 'bottom';

const bars: Record<StickyEdge, Map<Element, number>> = { top: new Map(), bottom: new Map() };

function publish(edge: StickyEdge): void {
  const root = document.documentElement.style;
  const name = `scroll-padding-${edge}`;
  if (bars[edge].size === 0) root.removeProperty(name);
  else root.setProperty(name, `${Math.max(0, ...bars[edge].values())}px`);
}

/** 그 쪽(edge)에 붙는 고정 띠 요소에 다는 ref. 그려진 높이를 문서 스크롤 여백으로 넘긴다 */
export function useStickyInset(edge: StickyEdge): (el: HTMLElement | null) => (() => void) | undefined {
  return useCallback(
    (el: HTMLElement | null) => {
      if (!el) return undefined;
      const measure = () => {
        // 띠가 화면 끝에서 띄워져 있으면(bottom-3 등) 그만큼도 여백에 더한다. 안 더하면 띠의 위쪽 12px에 글자가 걸린다
        const offset = Number.parseFloat(edge === 'bottom' ? getComputedStyle(el).bottom : getComputedStyle(el).top);
        const height = el.getBoundingClientRect().height + (Number.isFinite(offset) ? Math.max(0, offset) : 0);
        bars[edge].set(el, Math.ceil(height));
        publish(edge);
      };
      measure();
      const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
      ro?.observe(el, { box: 'border-box' });
      return () => {
        ro?.disconnect();
        bars[edge].delete(el);
        publish(edge);
      };
    },
    [edge],
  );
}
