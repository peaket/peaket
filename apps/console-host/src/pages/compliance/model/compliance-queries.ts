// SCR-032 법정 조치의 질의(docs/frontend.md §3.1.1). 대상자와 접속기록이 들어 있어(응답은 no-store) 모두 decision이다:
// 화면을 떠나면 바로 버리고, 사람이 열거나 처리한 때에만 묻는다(조회마다 기록이 남는다).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';

export type ListSort = 'DUE_ASC' | 'LATEST';

const NOTICES = '/v1/ops/compliance/notices';
const DATA_REQUESTS = '/v1/ops/compliance/data-requests';
const INCIDENTS = '/v1/ops/compliance/incidents';
const ACCESS_REVIEWS = '/v1/ops/compliance/access-reviews';
const LISTS: readonly string[] = [NOTICES, DATA_REQUESTS, INCIDENTS, ACCESS_REVIEWS];
const EVIDENCE = '/v1/ops/compliance/access-findings/';

/** 상태를 비우면 모든 상태다 */
const listParams = (status: readonly string[], sort: ListSort) => ({ ...(status.length > 0 ? { status: [...status] } : {}), sort, limit: 100 });

export function noticesQuery(status: readonly string[], sort: ListSort) {
  const query = listParams(status, sort);
  return queryOptions({ queryKey: apiKey(NOTICES, { query }), queryFn: ({ signal }) => readOps((ops) => ops.listOpsComplianceNotices(query as never, { signal })), ...FRESHNESS.decision });
}

export function dataRequestsQuery(status: readonly string[], sort: ListSort) {
  const query = listParams(status, sort);
  return queryOptions({ queryKey: apiKey(DATA_REQUESTS, { query }), queryFn: ({ signal }) => readOps((ops) => ops.listOpsComplianceDataRequests(query as never, { signal })), ...FRESHNESS.decision });
}

export function incidentsQuery(status: string, sort: ListSort) {
  const query = listParams(status ? [status] : [], sort);
  return queryOptions({ queryKey: apiKey(INCIDENTS, { query }), queryFn: ({ signal }) => readOps((ops) => ops.listOpsComplianceIncidents(query as never, { signal })), ...FRESHNESS.decision });
}

export const accessReviewsQuery = queryOptions({
  queryKey: apiKey(ACCESS_REVIEWS, { query: { limit: 100 } }),
  queryFn: ({ signal }) => readOps((ops) => ops.listOpsComplianceAccessReviews({ limit: 100 }, { signal })),
  ...FRESHNESS.decision,
});

export const noticeQuery = (noticeId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/compliance/notices/{noticeId}', { params: { noticeId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsComplianceNotice(noticeId, { signal })),
    ...FRESHNESS.decision,
  });

export const dataRequestQuery = (requestId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/compliance/data-requests/{requestId}', { params: { requestId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsComplianceDataRequest(requestId, { signal })),
    ...FRESHNESS.decision,
  });

export const incidentQuery = (incidentId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/compliance/incidents/{incidentId}', { params: { incidentId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsComplianceIncident(incidentId, { signal })),
    ...FRESHNESS.decision,
  });

/** 점검 보고 요약(F-03-9, C-T60). 서버가 센 값이다 */
export const accessReviewSummaryQuery = (reviewId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/compliance/access-reviews/{reviewId}/summary', { params: { reviewId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsComplianceAccessReviewSummary(reviewId, { signal })),
    ...FRESHNESS.decision,
  });

/** 이상 건의 근거(OPS-275, ADR-0405 결정 3) */
export const findingEvidenceQuery = (findingId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/compliance/access-findings/{findingId}/evidence', { params: { findingId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsComplianceAccessFindingEvidence(findingId, { signal })),
    ...FRESHNESS.decision,
  });

const isList = (path: unknown): boolean => typeof path === 'string' && LISTS.includes(path);
const isDetail = (path: unknown): boolean => typeof path === 'string' && path.startsWith('/v1/ops/compliance/') && !LISTS.includes(path) && !path.startsWith(EVIDENCE);

export const complianceListsChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ predicate: ({ queryKey: [path] }) => isList(path) });
/** 고른 건의 상세와 점검 보고 요약. 펼쳐 둔 근거는 다시 읽지 않는다(읽을 때마다 기록이 남는다) */
export const complianceDetailChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ predicate: ({ queryKey: [path] }) => isDetail(path) });
