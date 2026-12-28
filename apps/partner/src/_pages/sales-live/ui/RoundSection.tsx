'use client';
// SCR-026 고른 회차의 자리: 제목, 회차 고르기, 곁의 갱신 표시. 판매를 시작한 회차와 시작하지 않은 회차가 같은 자리를 쓴다.
import Link from 'next/link';
import type { ReactNode } from 'react';
import { routes } from '@/shared/config/routes';
import type { SaleRound } from '../model/live';

export interface RoundSectionProps {
  productionId: string;
  rounds: readonly SaleRound[];
  selected: SaleRound;
  keep?: string;
  /** 제목 줄 오른쪽(갱신 표시와 [새로고침]) */
  actions?: ReactNode;
  children: ReactNode;
}

export function RoundSection({ productionId, rounds, selected, keep, actions, children }: RoundSectionProps) {
  return (
    <section className="col" style={{ gap: 16 }} aria-labelledby="live-h">
      <div className="flex flex-col gap-2.5 md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-3">
        <div className="flex flex-col gap-2.5 md:flex-row md:flex-wrap md:items-center md:gap-x-4">
          <h2 className="t-lg" id="live-h">
            실시간 판매 현황
          </h2>
          <nav className="row wrap" style={{ gap: 6 }} aria-label="회차 고르기">
            {rounds.map((r) => (
              <Link
                key={r.eventId}
                className={r.eventId === selected.eventId ? 'chip chip-sm is-selected' : 'chip chip-sm'}
                href={roundHref(productionId, keep, r.eventId)}
                aria-current={r.eventId === selected.eventId ? 'page' : undefined}
                scroll={false}
              >
                {r.startsAtText}
              </Link>
            ))}
          </nav>
        </div>
        {actions ? (
          <div className="row wrap" style={{ gap: '6px 10px' }}>
            {actions}
          </div>
        ) : null}
      </div>
      {children}
    </section>
  );
}

function roundHref(productionId: string, keep: string | undefined, eventId: string): string {
  const q = new URLSearchParams(keep ?? '');
  q.set('round', eventId);
  return `${routes.eventTab(productionId, 'live')}?${q.toString()}`;
}
