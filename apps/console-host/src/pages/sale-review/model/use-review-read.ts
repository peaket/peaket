// SCR-048 고른 공연의 읽기: 확인 자료와 회차별 수요 예측(ADR-0078).
import { useQueries, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { saleReviewDetailProblem, type DemandForecastSummary, type ForecastRead, type SaleReviewEvent } from './sale-review';
import { demandForecastQuery, saleReviewQuery } from './sale-review-queries';

const NO_EVENTS: readonly SaleReviewEvent[] = [];

/** 서버는 승인 전의 추가 회차를 수요 예측 대상으로 보지 않아(404) 묻지 않는다 */
function forecastReadOf(event: SaleReviewEvent, read: UseQueryResult<DemandForecastSummary | null> | undefined): ForecastRead {
  if (event.added) return { status: 'unpublished' };
  if (read?.data) return { status: 'ready', forecast: read.data };
  return { status: read?.isPending ? 'loading' : 'failed' };
}

export function useReviewRead({ productionId, canAsk, canSeeForecast }: { productionId: string; canAsk: boolean; /** 수요 예측은 관제 역할만 읽는다 */ canSeeForecast: boolean }) {
  const detailRead = useQuery({ ...saleReviewQuery(productionId), enabled: canAsk && productionId !== '' });
  const detail = detailRead.data ?? null;
  const detailError = detailRead.isLoadingError ? saleReviewDetailProblem(detailRead.error) : null;
  const events = detail?.events ?? NO_EVENTS;
  const forecasts = useQueries({
    queries: events.map(({ eventId, added }) => ({ ...demandForecastQuery(eventId), enabled: canSeeForecast && !added })),
    combine: (reads) => Object.fromEntries(events.map((e, i) => [e.eventId, forecastReadOf(e, reads[i])])),
  });
  return {
    detail,
    detailError,
    isLoading: detailRead.isLoading,
    /** 이 판을 읽은 때. 같은 값이 다시 와도 바뀐다 */
    readAt: detailRead.dataUpdatedAt,
    /** 다시 읽지 못한 공연은 지금 상태를 모르므로 승인도 반려도 하지 않는다 */
    staleIssue: detailRead.isRefetchError ? '이 공연의 지금 상태를 다시 읽지 못했습니다. 새로 고친 뒤 정해 주세요' : null,
    eventIds: events.map(({ eventId }) => eventId),
    forecasts,
  };
}
