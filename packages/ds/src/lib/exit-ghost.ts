'use client';
// 겹침 창이 닫힐 때 나가는 움직임. 창은 바로 사라지고(초점·스크롤·낭독은 그 순간 끝난다), 모양만 베낀 빈 껍데기가 200ms 동안 빠져나간다.
// 그래서 닫힘을 기다리는 상태가 부품에 생기지 않는다. 껍데기는 낭독·초점·클릭 대상이 아니다.
import { useLayoutEffect, type RefObject } from 'react';

const EXIT_MS = 200;

function playExit(node: HTMLElement, parent: Node) {
  if (!parent.isConnected || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const ghost = node.cloneNode(true) as HTMLElement;
  ghost.classList.add('is-leaving');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  for (const el of [ghost, ...ghost.querySelectorAll<HTMLElement>('[id],[role],[aria-live]')]) {
    el.removeAttribute('id');
    el.removeAttribute('role');
    el.removeAttribute('aria-modal');
    el.removeAttribute('aria-live');
  }
  // 안에 든 프레임·영상은 다시 싣지 않는다
  ghost.querySelectorAll('iframe,video,script').forEach((el) => el.remove());
  parent.appendChild(ghost);
  setTimeout(() => ghost.remove(), EXIT_MS);
}

/** open이 참에서 거짓이 되거나 부품이 사라질 때 ref 요소(바탕 막)의 나가는 움직임을 보인다 */
export function useExitGhost(ref: RefObject<HTMLElement | null>, open: boolean) {
  useLayoutEffect(() => {
    const node = ref.current;
    const parent = node?.parentNode;
    if (!open || !node || !parent) return;
    return () => playExit(node, parent);
  }, [ref, open]);
}
