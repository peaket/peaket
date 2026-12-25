// SCR-067 봇 판정 표본과 검토 진행의 질의(FR-049, docs/frontend.md §3.1.1). 여러 검토자가 함께 기록하므로 열 때마다 새로 묻는다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { OpsBotReviewSamplePage } from '@peaket/api-client/model';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';
import { mapReview, mapSamples, type ReviewKind } from './review';

export const botReviewQuery = (eventId: string, reviewKind: ReviewKind) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/events/{eventId}/bot-review', { params: { eventId }, query: { reviewKind } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsEventBotReview(eventId, { reviewKind }, { signal })),
    select: (raw) => mapReview(raw, reviewKind),
    ...FRESHNESS.decision,
  });

/** 아직 기록하지 않은 표본. 서버가 섞은 순서를 그대로 둔다 */
export function pendingSamplesQuery(eventId: string, reviewKind: ReviewKind) {
  const query = { reviewKind, status: 'PENDING', limit: 100 } as const;
  return queryOptions({
    queryKey: apiKey('/v1/ops/events/{eventId}/bot-review-samples', { params: { eventId }, query }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsEventBotReviewSamples(eventId, query, { signal })),
    select: mapSamples,
    ...FRESHNESS.decision,
  });
}

/** 진행과 표본을 다시 읽는다 */
export async function botReviewChanged(client: QueryClient, eventId: string, reviewKind: ReviewKind): Promise<void> {
  await Promise.all([
    client.invalidateQueries({ queryKey: botReviewQuery(eventId, reviewKind).queryKey }),
    client.invalidateQueries({ queryKey: pendingSamplesQuery(eventId, reviewKind).queryKey }),
  ]);
}

/** 표본 하나를 기록했다. 다시 읽기가 늦거나 실패해도 기록한 표본을 또 보이지 않게 먼저 뺀다 */
export async function sampleJudged(client: QueryClient, eventId: string, reviewKind: ReviewKind, sampleId: string): Promise<void> {
  client.setQueryData<OpsBotReviewSamplePage>(pendingSamplesQuery(eventId, reviewKind).queryKey, (old) => old && { ...old, items: old.items?.filter((s) => s.sampleId !== sampleId) });
  await botReviewChanged(client, eventId, reviewKind);
}
