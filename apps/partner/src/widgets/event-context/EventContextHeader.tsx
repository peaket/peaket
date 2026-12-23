// 공연 문맥 머리(d5 §3.2·§6.3, 보드 SCR-063·022·024·026·037): 위치(데스크톱은 빵부스러기, 휴대폰·태블릿은 ‹ 공연 관리) · h1 공연명 · 배지 · 요약 줄 · 문맥 탭.
// 공연 문맥 화면(/events/[id]/…)은 맨 위에 이것을 한 번 부른다. 배지는 화면·상태마다 달라 페이지가 넘긴다(없으면 판매 승인 상태로).
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Production } from '@/entities/production';
import { routes, type EventTab } from '@/shared/config/routes';
import { SALE_REVIEW_BADGE } from '@/shared/lib/sale-review';
import { EventTabs } from './EventTabs';

export interface EventContextHeaderProps {
  /** 시안 공연이나, 서버가 준 공연에서 옮긴 값 */
  production: Pick<Production, 'id' | 'name' | 'review'>;
  current: EventTab;
  /** h1 옆 배지(예: <span className="badge badge-success">판매 승인됨</span>) */
  badges?: ReactNode;
  /** h1 아래 요약 줄 */
  meta?: ReactNode;
  /** 탭 링크에 남길 검색 문자열(예: 'theme=dark') */
  keep?: string;
}

export function defaultReviewBadge(p: Pick<Production, 'review'>): ReactNode {
  const label =
    p.review === 'APPROVED' ? '판매 승인됨' : p.review === 'SUBMITTED' ? '판매 승인 대기' : p.review === 'DRAFT' ? '초안' : null;
  const text = label ?? (p.review === 'REJECTED' ? '반려' : p.review === 'CHANGE_REJECTED' ? '변경 반려' : p.review === 'RESUBMITTED' ? '재승인 대기' : '판매 중지');
  return <span className={SALE_REVIEW_BADGE[p.review]}>{text}</span>;
}

export function EventContextHeader({ production, current, badges, meta, keep }: EventContextHeaderProps) {
  return <EventHead id={production.id} current={current} crumb={production.name} title={production.name} badges={badges ?? defaultReviewBadge(production)} meta={meta} keep={keep} />;
}

export interface EventHeadProps {
  id: string;
  current: EventTab;
  /** 빵부스러기의 마지막 이름. 이름을 아직 모르면 비운다 */
  crumb?: string;
  title: ReactNode;
  badges?: ReactNode;
  meta?: ReactNode;
  keep?: string;
}

/** 머리의 모양. 실제 공연(LiveEventFrame)은 이름을 읽는 동안과 읽지 못한 때에도 같은 자리에 그린다 */
export function EventHead({ id, current, crumb, title, badges, meta, keep }: EventHeadProps) {
  const home = keep ? `${routes.events()}?${keep}` : routes.events();
  return (
    <>
      <div className="col" style={{ gap: 8 }}>
        <nav className="breadcrumb max-lg:hidden" aria-label="위치">
          <Link href={home}>공연 관리</Link>
          {crumb ? (
            <>
              <i className="ic ic-chevron-right" aria-hidden="true" />
              <span>{crumb}</span>
            </>
          ) : null}
        </nav>
        <Link className="link-more lg:hidden" href={home} style={{ alignSelf: 'flex-start' }}>
          <i className="ic ic-chevron-left ic-16" aria-hidden="true" />
          공연 관리
        </Link>
        <div className="page-head max-md:gap-2">
          <h1>{title}</h1>
          {badges ? (
            <div className="row wrap" style={{ gap: 6 }}>
              {badges}
            </div>
          ) : null}
        </div>
        {meta ? <p className="t-sm muted">{meta}</p> : null}
      </div>
      <EventTabs eventId={id} current={current} keep={keep} />
    </>
  );
}
