// SCR-047 회차 취소 요청의 질의(docs/frontend.md §3.1.1). 돈이 움직이는 판정·확정의 근거라 열 때마다 새로 묻는다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { EventCancellationRequest, ListOpsEventCancellationsStatusItem } from '@peaket/api-client/model';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';
import { detailView, isJobFinished } from './live';

const LIST = '/v1/ops/event-cancellations';
/** 서버는 가장 새로운 요청부터 이만큼만 주고 다음 쪽을 두지 않는다 */
export const LIST_LIMIT = 50;

export type RequestTab = 'active' | 'window' | 'done';
export const REQUEST_TABS: readonly { tab: RequestTab; label: string; statuses: readonly ListOpsEventCancellationsStatusItem[] }[] = [
  { tab: 'active', label: '진행 중', statuses: ['REQUESTED', 'JUDGED', 'PENDING_APPROVAL', 'RUNNING', 'PAUSED'] },
  { tab: 'window', label: '환급 신청 중', statuses: ['REFUND_WINDOW'] },
  { tab: 'done', label: '끝남', statuses: ['COMPLETED', 'REJECTED'] },
];

export function cancellationsQuery(tab: RequestTab) {
  const status = [...(REQUEST_TABS.find((t) => t.tab === tab) ?? REQUEST_TABS[0]!).statuses];
  return queryOptions({
    queryKey: apiKey(LIST, { query: { status, limit: LIST_LIMIT } }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsEventCancellations({ status, limit: LIST_LIMIT }, { signal })),
    ...FRESHNESS.decision,
  });
}

const detailKey = (requestId: string) => apiKey('/v1/ops/event-cancellations/{requestId}', { params: { requestId } });

const PROGRESS_REFRESH_MS = 10_000;

export const cancellationQuery = (requestId: string) =>
  queryOptions({
    queryKey: detailKey(requestId),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsEventCancellation(requestId, { signal })),
    select: detailView,
    ...FRESHNESS.decision,
    // 환불이 도는 동안에만 진행률을 저절로 다시 읽는다. 쓰던 글은 사람이 새로 고칠 때만 다시 채운다
    refetchInterval: ({ state: { data } }) => (data?.status === 'RUNNING' && !isJobFinished(detailView(data)) ? PROGRESS_REFRESH_MS : false),
  });

/** 요청의 상태가 바뀌었다. 목록과, 지금 보고 있지 않은 요청의 상세를 다음에 볼 때 새로 묻는다 */
export const cancellationChanged = (client: QueryClient, requestId: string): Promise<void> => client.invalidateQueries({ queryKey: detailKey(requestId) });
export const cancellationListChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: apiKey(LIST) });

/** 판정·일시정지·재개의 답이 새 상세를 준다 */
export function cancellationAnswered(client: QueryClient, requestId: string, answer: EventCancellationRequest): void {
  client.setQueryData(detailKey(requestId), answer);
  void cancellationListChanged(client);
}
