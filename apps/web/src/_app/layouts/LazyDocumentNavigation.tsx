'use client';
// 전체 이동 판정(DocumentNavigation.tsx)을 화면이 붙은 뒤 늦게 불러온다: 모든 화면의 첫 JS에 실으면 월렛·홈이 예산을 넘는다(docs/frontend.md §5.8, ADR-0455).
// 받기 전에 누른 링크는 브라우저에 맡긴다(Next.js Link까지 닿지 않게 한다). 문서를 새로 열므로 권한이 늘 맞고, 화면이 붙기 전에 누른 때와 같다.
// 받지 못하면 그 상태로 남는다: 이동은 되고, 새로 연 문서가 다시 받는다.
import { useEffect } from 'react';
import type { NavigationRule } from '@/shared/lib/document-navigation';
import { nextTask } from '@/shared/lib/next-task';

/** 문서마다 한 번만 시작한다(루트 레이아웃은 문서가 끝날 때까지 남는다) */
let started = false;
const leaveToBrowser = (e: MouseEvent) => {
  if (e.target instanceof Element && e.target.closest('a:not([data-self-navigate])')) e.stopImmediatePropagation();
};

export function LazyDocumentNavigation({ rules }: { rules: readonly NavigationRule[] }) {
  useEffect(() => {
    if (started) return;
    started = true;
    window.addEventListener('click', leaveToBrowser, true);
    nextTask()
      .then(() => import('./DocumentNavigation'))
      .then(
        (m) => {
          m.watchDocumentNavigation(rules);
          window.removeEventListener('click', leaveToBrowser, true);
        },
        () => undefined,
      );
  }, [rules]);
  return null;
}
