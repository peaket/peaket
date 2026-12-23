'use client';
// 실제 공연 화면의 틀: 공연 이름·판매 승인 상태·문맥 탭 아래에 본문을 둔다(ADR-0520 결정 2, d5 §3.2·§6.3).
// 이름을 읽지 못해도 탭과 본문은 쓸 수 있다. 서버가 404로 답한 공연이면 없는 공연 안내만 보인다.
import type { ReactNode } from 'react';
import { Skeleton } from '@peaket/ds/Skeleton';
import { isNotFound } from '@/shared/api/problem';
import type { EventTab } from '@/shared/config/routes';
import { saleReviewOf } from '@/shared/lib/sale-review';
import { defaultReviewBadge, EventHead } from './EventContextHeader';
import { EventNotFound } from './EventNotFound';
import type { ProductionRead } from './use-production-detail';

export interface LiveEventFrameProps {
  productionId: string;
  production: ProductionRead;
  current: EventTab;
  /** 이름 아래 요약 줄 */
  meta?: ReactNode;
  /** 본문이 공연을 읽어야만 보이고 제 자리에 다시 읽기를 두면 false. 같은 버튼을 둘 두지 않는다 */
  hasRetry?: boolean;
  children: ReactNode;
}

export function LiveEventFrame({ productionId, production, current, meta, hasRetry = true, children }: LiveEventFrameProps) {
  if (production.status === 'error' && isNotFound(production.error)) return <EventNotFound />;
  return (
    <>
      <LiveHead productionId={productionId} production={production} current={current} meta={meta} hasRetry={hasRetry} />
      {children}
    </>
  );
}

type LiveHeadProps = Omit<LiveEventFrameProps, 'children'>;

function LiveHead({ productionId, production, current, meta, hasRetry }: LiveHeadProps) {
  if (production.status === 'loading') {
    return (
      <EventHead
        id={productionId}
        current={current}
        title={
          <>
            <span className="sr-only">공연 이름을 불러오는 중입니다</span>
            <Skeleton variant="title" width={220} />
          </>
        }
      />
    );
  }
  if (production.status === 'error') {
    return (
      <EventHead
        id={productionId}
        current={current}
        title={<span className="muted">공연</span>}
        meta={
          <span className="row wrap" role="alert" style={{ gap: 8 }}>
            공연 이름을 불러오지 못했습니다
            {hasRetry ? (
              <button className="btn btn-outline btn-sm" type="button" onClick={production.reload}>
                다시 시도
              </button>
            ) : null}
          </span>
        }
      />
    );
  }
  const { title } = production.data;
  return <EventHead id={productionId} current={current} crumb={title} title={title} badges={defaultReviewBadge({ review: saleReviewOf(production.data) })} meta={meta} />;
}
