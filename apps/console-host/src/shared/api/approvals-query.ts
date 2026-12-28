// 승인 업무(GET /v1/ops/approval-requests). 셸의 내 승인 수, 정산 지급, CS 승인 화면이 같은 자료를 본다(docs/frontend.md §3.1.1).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { ApprovalRequest, ListOpsApprovalRequestsParams } from '@peaket/api-client/model';
import { infiniteQueryOptions, queryOptions, type QueryClient } from '@tanstack/react-query';
import { cursorParam, nextCursorOf, readOps } from './ops-read';

const APPROVALS = '/v1/ops/approval-requests';
const DETAIL = '/v1/ops/approval-requests/';

/** 승인은 지금 상태로 정하므로 열 때마다 새로 묻는다 */
export const approvalsQuery = (params: ListOpsApprovalRequestsParams) =>
  queryOptions({
    queryKey: apiKey(APPROVALS, { query: { ...params } }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsApprovalRequests(params, { signal })),
    ...FRESHNESS.decision,
  });

/** 이어 받는 승인 업무 목록(승인 업무 화면). 승인·반려·철회 뒤에는 approvalsChanged가 받은 쪽까지 다시 읽는다 */
export function approvalPagesQuery(params: Omit<ListOpsApprovalRequestsParams, 'cursor'>) {
  return infiniteQueryOptions({
    queryKey: [...apiKey(APPROVALS, { query: { ...params } }), 'pages'],
    queryFn: ({ pageParam, signal }) => readOps((ops) => ops.listOpsApprovalRequests({ ...params, ...cursorParam(pageParam) }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    ...FRESHNESS.decision,
  });
}

export const approvalQuery = (approvalId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/approval-requests/{approvalId}', { params: { approvalId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsApprovalRequest(approvalId, { signal })),
    ...FRESHNESS.decision,
  });

/**
 * 승인·반려에 실을 판. 공용 클라이언트는 If-Match 없는 승인·반려를 보내지 않고 막는다.
 * 지급 묶음·계약 변경의 답에는 판이 없고 서버도 그 둘의 판을 보지 않으므로(ApprovalRouter), 없으면 첫 판 1을 싣는다
 */
export const approvalIfMatch = (version: unknown): { 'If-Match': string } => ({ 'If-Match': `"${typeof version === 'number' && Number.isInteger(version) && version > 0 ? version : 1}"` });

/** 승인 업무를 만들거나 승인·반려·철회했다. 셸의 승인 수까지 다시 읽는다 */
export const approvalsChanged = (client: QueryClient): Promise<void> =>
  client.invalidateQueries({ predicate: ({ queryKey: [path] }) => path === APPROVALS || (typeof path === 'string' && path.startsWith(DETAIL)) });

/** 승인·철회의 답이 새 상세를 준다(반려는 본문이 없다). 상세를 다시 묻지 않고 목록과 셸의 승인 수만 다시 읽는다 */
export function approvalAnswered(client: QueryClient, approvalId: string, answer: ApprovalRequest): void {
  client.setQueryData(approvalQuery(approvalId).queryKey, answer);
  void client.invalidateQueries({ queryKey: apiKey(APPROVALS) });
}
