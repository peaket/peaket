// SCR-048 고른 공연의 확인 자료와 회차마다의 수요 예측의 질의(docs/frontend.md §3.1.1). 목록은 shared/api/sale-reviews-query.ts다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';
import { saleReviewListChanged } from '@/shared/api/sale-reviews-query';
import { mapDemandForecast, mapSaleReviewDetail } from './sale-review';

export const saleReviewQuery = (productionId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/sale-reviews/{productionId}', { params: { productionId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsSaleReview(productionId, { signal })),
    select: (raw) => mapSaleReviewDetail(raw as unknown as Record<string, unknown>),
    ...FRESHNESS.decision,
  });

/** 규모 올리기의 근거(ADR-0078) */
export const demandForecastQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/events/{eventId}/demand-forecast', { params: { eventId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsEventDemandForecast(eventId, { signal })),
    select: mapDemandForecast,
    ...FRESHNESS.account,
  });

/** 승인·반려·규모·판매 중지를 보냈거나 다른 사람이 먼저 바꾼 것을 알았다. 목록과 이 공연의 자료를 모두 다시 읽는다 */
export async function saleReviewChanged(client: QueryClient, productionId: string, eventIds: readonly string[]): Promise<void> {
  await Promise.all([
    saleReviewListChanged(client),
    client.invalidateQueries({ queryKey: saleReviewQuery(productionId).queryKey }),
    ...eventIds.map((eventId) => client.invalidateQueries({ queryKey: demandForecastQuery(eventId).queryKey })),
  ]);
}
