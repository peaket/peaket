'use client';
// SCR-026 실시간 판매 현황의 실제 API 경로. UUID 공연이고 ?state=가 없을 때만 이 화면을 쓴다(page가 고른다).
// GET /v1/partner/productions/{productionId}로 회차·판매 상태를 받고, 고른 회차의
// GET /v1/partner/events/{eventId}/live-snapshot을 다음 집계 시각마다(1분) 묻는다(d5 §6.9, docs/frontend.md §4.4.3).
// 이 파일은 공연을 읽고 회차를 고르기만 한다. 고른 회차의 집계는 RoundSalesPanel이 읽는다.
import Link from 'next/link';
import { Skeleton, SkeletonGroup } from '@peaket/ds/Skeleton';
import { useQuery } from '@tanstack/react-query';
import { isNotFound, problemMessage } from '@/shared/api/problem';
import { productionQuery } from '@/shared/api/queries/productions';
import { routes } from '@/shared/config/routes';
import { SALE_REVIEW_BADGE, SALE_REVIEW_LABEL, type SaleReview } from '@/shared/lib/sale-review';
import { useNowMs } from '@/shared/lib/use-now-ms';
import { asyncReadOf } from '@/shared/ui/Async';
import { EventTabs } from '@/widgets/event-context';
import { reviewOfDetail, roundsOf } from '../model/live';
import { saleOpenPoll } from '../model/live-poll';
import { RoundSalesPanel } from './RoundSalesPanel';

/** 열어 둔 화면이 오픈 시각을 지난 것을 알아채는 간격 */
const OPEN_CHECK_MS = 5_000;

export interface LiveSalesPageProps {
  productionId: string;
  /** 주소의 ?round= */
  round: string | null;
  keep?: string;
}

export function LiveSalesPage({ productionId, round, keep }: LiveSalesPageProps) {
  const production = asyncReadOf(useQuery({ ...productionQuery(productionId), refetchInterval: saleOpenPoll() }));
  const nowMs = useNowMs(OPEN_CHECK_MS);

  if (production.status === 'loading') {
    return (
      <div className="col gap-4">
        <SkeletonGroup label="공연 정보를 불러오는 중">
          <div className="col gap-2">
            <Skeleton height={16} width="22%" />
            <Skeleton variant="title" width="48%" />
            <Skeleton height={28} width="100%" />
          </div>
        </SkeletonGroup>
        <Skeleton height={92} />
        <Skeleton height={184} />
      </div>
    );
  }

  if (production.status === 'error') {
    const notFound = isNotFound(production.error);
    return (
      <section className="card state" role="alert">
        <h1 className="t-lg">{notFound ? '공연을 찾을 수 없습니다' : '공연 정보를 불러오지 못했습니다'}</h1>
        <p className="t-sm muted">{notFound ? '없는 공연이거나 다른 파트너의 공연입니다.' : problemMessage(production.error, '공연 정보를 불러오지 못했습니다.')}</p>
        {notFound ? (
          <Link className="btn btn-outline" href={routes.events()}>
            공연 관리로 돌아가기
          </Link>
        ) : (
          <button className="btn btn-outline" type="button" onClick={production.reload}>
            다시 시도
          </button>
        )}
      </section>
    );
  }

  const rounds = roundsOf(production.data, nowMs);
  const selected = rounds.find((r) => r.eventId === round) ?? rounds[0];
  if (!selected) {
    return (
      <section className="card state">
        <h1 className="t-lg">회차가 없습니다</h1>
        <p className="t-sm muted">실시간 판매 현황은 회차별로 집계합니다. 회차를 등록한 뒤 다시 열어 주세요.</p>
      </section>
    );
  }

  return (
    <>
      <LiveHeader productionId={productionId} title={production.data.title} review={reviewOfDetail(production.data)} keep={keep} />
      <RoundSalesPanel productionId={productionId} rounds={rounds} selected={selected} keep={keep} />
    </>
  );
}

function LiveHeader({ productionId, title, review, keep }: { productionId: string; title: string; review: SaleReview; keep?: string }) {
  const home = routes.events();
  return (
    <>
      <div className="col" style={{ gap: 8 }}>
        <nav className="breadcrumb max-lg:hidden" aria-label="위치">
          <Link href={home}>공연 관리</Link>
          <i className="ic ic-chevron-right" aria-hidden="true" />
          <span>{title}</span>
        </nav>
        <Link className="link-more lg:hidden" href={home} style={{ alignSelf: 'flex-start' }}>
          <i className="ic ic-chevron-left ic-16" aria-hidden="true" />
          공연 관리
        </Link>
        <div className="page-head max-md:gap-2">
          <h1>{title}</h1>
          <div className="row wrap" style={{ gap: 6 }}>
            <span className={SALE_REVIEW_BADGE[review]}>{SALE_REVIEW_LABEL[review]}</span>
          </div>
        </div>
      </div>
      <EventTabs eventId={productionId} current="live" keep={keep || undefined} />
    </>
  );
}
