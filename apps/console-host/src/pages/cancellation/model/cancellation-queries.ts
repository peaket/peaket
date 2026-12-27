// SCR-047 회차 취소 요청의 질의(docs/frontend.md §3.1.1). 돈이 움직이는 판정·확정의 근거라 열 때마다 새로 묻는다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { EventCancellationRequest } from '@peaket/api-client/model';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';
import { detailView } from './live';

const LIST = '/v1/ops/event-cancellations';
const ACTIVE = ['REQUESTED', 'JUDGED', 'PENDING_APPROVAL', 'RUNNING', 'PAUSED'] as const;

/** 끝나지 않은 요청들 */
export const activeCancellationsQuery = queryOptions({
  queryKey: apiKey(LIST, { query: { status: ACTIVE, limit: 50 } }),
  queryFn: ({ signal }) => readOps((ops) => ops.listOpsEventCancellations({ status: [...ACTIVE], limit: 50 }, { signal })),
  ...FRESHNESS.decision,
});

const detailKey = (requestId: string) => apiKey('/v1/ops/event-cancellations/{requestId}', { params: { requestId } });

export const cancellationQuery = (requestId: string) =>
  queryOptions({
    queryKey: detailKey(requestId),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsEventCancellation(requestId, { signal })),
    select: detailView,
    ...FRESHNESS.decision,
  });

/** 지금 보고 있지 않은 요청이 바뀌었다. 다음에 열 때 새로 묻는다 */
export const cancellationChanged = (client: QueryClient, requestId: string): Promise<void> => client.invalidateQueries({ queryKey: detailKey(requestId) });

/** 판정·일시정지·재개의 답이 새 상세를 준다 */
export const cancellationAnswered = (client: QueryClient, requestId: string, answer: EventCancellationRequest): void => void client.setQueryData(detailKey(requestId), answer);
