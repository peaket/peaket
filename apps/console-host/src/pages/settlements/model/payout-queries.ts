// SCR-049 정산 지급의 질의(docs/frontend.md §3.1.1). 모두 돈이라 열 때마다 새로 묻고 화면을 떠나면 버린다(decision).
// 승인 업무는 다른 화면과 나눠 쓴다(shared/api/approvals-query.ts).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { ListOpsReceivables200, ListOpsSettlementsParams } from '@peaket/api-client/model';
import { infiniteQueryOptions, queryOptions, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { approvalsChanged, approvalsQuery } from '@/shared/api/approvals-query';
import { cursorParam, nextCursorOf, readOps } from '@/shared/api/ops-read';
import { isAwaitingApproval } from './batch-state';
import { payoutDaysOf } from './payout-days';
import { appendReceivablePage, mapApproval, mapBatch, mapBatchDetail, mapReceivable, mapStatement, type ReceivableRow } from './settlement-payout';

type Raw = Record<string, unknown>;
const rawItems = (page: { items?: unknown }): Raw[] => (page.items ?? []) as Raw[];

export const payoutBatchesQuery = (payoutDate: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/payout-batches', { query: { payoutDate, limit: 100 } }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsPayoutBatches({ payoutDate, limit: 100 }, { signal })),
    select: (page) => rawItems(page).map(mapBatch),
    ...FRESHNESS.decision,
  });

/** 지급이 있는 날을 알려고 읽는 최근 묶음(지급일이 늦은 것부터 100개까지) */
export const payoutDaysQuery = queryOptions({
  queryKey: apiKey('/v1/ops/payout-batches', { query: { limit: 100 } }),
  queryFn: ({ signal }) => readOps((ops) => ops.listOpsPayoutBatches({ limit: 100 }, { signal })),
  select: (page) => payoutDaysOf(rawItems(page).map(mapBatch).map((b) => ({ payoutDate: b.payoutDate, isAwaiting: isAwaitingApproval(b) }))),
  ...FRESHNESS.decision,
});

export const payoutBatchQuery = (batchId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/payout-batches/{batchId}', { params: { batchId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsPayoutBatch(batchId, { signal })),
    select: (raw) => mapBatchDetail(raw as unknown as Raw),
    ...FRESHNESS.decision,
  });

/** 서버가 한 번에 주는 정산서 수의 상한. 이어 읽는 커서는 없다 */
export const STATEMENT_LIMIT = 100;

export function statementsQuery(params: ListOpsSettlementsParams) {
  const query = { ...params, limit: STATEMENT_LIMIT };
  return queryOptions({
    queryKey: apiKey('/v1/ops/settlements', { query }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsSettlements(query, { signal })),
    select: (page) => rawItems(page).map(mapStatement),
    ...FRESHNESS.decision,
  });
}

/** CS 처리함에 쌓인 정산 건의 종류별 수. 건이 있는 종류만 보인다 */
export const settlementCaseCountsQuery = queryOptions({
  queryKey: apiKey('/v1/ops/settlement-case-counts'),
  queryFn: ({ signal }) => readOps((ops) => ops.getOpsSettlementCaseCounts({ signal })),
  select: ({ items }) => items.filter((i) => i.openCount > 0),
  ...FRESHNESS.decision,
});

/** 끝난 승인까지 묻는다. 승인하자마자 '승인 업무 없음'으로 보이지 않게 한다 */
export const payoutApprovalsQuery = queryOptions({
  ...approvalsQuery({ status: ['PENDING_APPROVAL', 'APPROVED', 'EXECUTING', 'FAILED', 'DONE', 'REJECTED', 'EXPIRED'], limit: 100 }),
  select: (page) => rawItems(page).map(mapApproval),
});

export interface Receivables {
  rows: ReceivableRow[];
  /** 다음 쪽 커서. null이면 더 없다(끝은 nextCursor null로만 판정한다, guidelines §3) */
  nextCursor: string | null;
  /** 서버가 방금 보낸 커서를 되돌려 줬다. 더 읽지 못한다(guidelines §3) */
  repeated: boolean;
}

/** 이어 받은 쪽들을 한 목록으로. 같은 미수금은 한 번만 보인다 */
function receivablesOf({ pages, pageParams }: InfiniteData<ListOpsReceivables200, string | null>): Receivables {
  return pages.reduce<Receivables>(
    (all, page, i) => appendReceivablePage(all.rows, { items: rawItems(page).map(mapReceivable), nextCursor: page.nextCursor ?? null }, pageParams[i] ?? null),
    { rows: [], nextCursor: null, repeated: false },
  );
}

/** onlyPending은 '처리할 미수금'(OPEN·BILLED)만 */
export function receivablesQuery(onlyPending: boolean) {
  const query = { limit: 100, ...(onlyPending ? { status: ['OPEN', 'BILLED'] as ('OPEN' | 'BILLED')[] } : {}) };
  return infiniteQueryOptions({
    queryKey: [...apiKey('/v1/ops/receivables', { query }), 'pages'],
    queryFn: ({ pageParam, signal }) => readOps((ops) => ops.listOpsReceivables({ ...query, ...cursorParam(pageParam) }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    select: receivablesOf,
    ...FRESHNESS.decision,
  });
}

/** 미수금 동작의 답(남은 금액·상태)을 이어 받은 모든 쪽의 그 줄에 넣는다 */
export function receivableAnswered(client: QueryClient, { receivableId, remaining, status }: ReceivableRow): void {
  client.setQueriesData<InfiniteData<ListOpsReceivables200, string | null>>(
    { queryKey: apiKey('/v1/ops/receivables') },
    (old) =>
      old && {
        ...old,
        pages: old.pages.map((page) => ({ ...page, items: rawItems(page).map((r) => (r.receivableId === receivableId ? { ...r, remaining, status } : r)) as unknown as ListOpsReceivables200['items'] })),
      },
  );
}

const PAYOUT_PATHS = ['/v1/ops/payout-batches', '/v1/ops/settlements', '/v1/ops/receivables'];

/** 지급 묶음·정산서·미수금이 바뀌었거나 사람이 새로 고쳤다 */
export async function payoutsChanged(client: QueryClient): Promise<void> {
  const isPayout = (path: unknown): boolean => typeof path === 'string' && PAYOUT_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
  await Promise.all([client.invalidateQueries({ predicate: ({ queryKey: [path] }) => isPayout(path) }), approvalsChanged(client)]);
}
