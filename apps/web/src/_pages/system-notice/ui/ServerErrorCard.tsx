// SCR-059의 '500' 카드와 카드 여섯이 함께 쓰는 모양. 묶음별 error.tsx는 모든 경로의 첫 JS에 실리므로 이 파일만 가져온다(docs/frontend.md §5.8).
import type { ReactNode } from 'react';
import { RetryButton } from './RetryButton';

export const CARD =
  'card state mx-auto w-full gap-3 px-5 py-7 md:w-[480px] md:max-w-full md:gap-3.5 md:px-8 md:py-10 lg:w-[520px] lg:px-10 lg:py-11';
export const ICON = 'h-14 w-14 md:h-16 md:w-16';
export const H1 = 't-lg md:text-[24px] md:leading-8 md:tracking-[-0.005em]';
export const P = 't-sm muted md:text-base md:leading-[22px]';

export function ServerErrorCard({ onRetry }: { onRetry?: (() => void) | undefined }) {
  return (
    <div className={CARD} role="alert">
      <span className={`state-icon is-danger ${ICON}`}>
        <i className="ic ic-alert-circle" aria-hidden="true" />
      </span>
      <h1 className={H1}>일시적인 오류입니다</h1>
      <p className={P}>잠시 후 다시 시도해 주세요</p>
      <RetryButton onRetry={onRetry} />
    </div>
  );
}

/** 셸 본문(main) — 카드를 가운데에 둔다(보드 main: justify-content center, 휴대폰 20/16 · 태블릿 48/24 · 데스크톱 56/32) */
export function SystemNoticeMain({ children }: { children: ReactNode }) {
  return (
    <main className="page-main justify-center px-4 py-5 md:items-center md:px-6 md:py-12 lg:px-8 lg:py-14" id="main" tabIndex={-1}>
      {children}
    </main>
  );
}
