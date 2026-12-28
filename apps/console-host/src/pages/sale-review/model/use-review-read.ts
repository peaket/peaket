// SCR-048 고른 공연의 읽기: 확인 자료와 회차별 수요 예측(ADR-0078).
import { useQueries, useQuery } from '@tanstack/react-query';
import { saleReviewDetailProblem, type DemandForecastSummary, type SaleReviewEvent } from './sale-review';
import { demandForecastQuery, saleReviewQuery } from './sale-review-queries';

const NO_EVENTS: readonly SaleReviewEvent[] = [];

export function useReviewRead({ productionId, canAsk, canSeeForecast }: { productionId: string; canAsk: boolean; /** 수요 예측은 관제 역할만 읽는다 */ canSeeForecast: boolean }) {
  const detailRead = useQuery({ ...saleReviewQuery(productionId), enabled: canAsk && productionId !== '' });
  const detail = detailRead.data ?? null;
  const detailError = detailRead.isLoadingError ? saleReviewDetailProblem(detailRead.error) : null;
  const events = detail?.events ?? NO_EVENTS;
  const forecasts = useQueries({
    queries: events.map(({ eventId }) => ({ ...demandForecastQuery(eventId), enabled: canSeeForecast })),
    combine: (reads) => Object.fromEntries(events.map(({ eventId }, i) => [eventId, reads[i]?.data ?? null])) as Record<string, DemandForecastSummary | null>,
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
    /** 읽지 못한 회차는 null이다 */
    forecasts,
  };
}
