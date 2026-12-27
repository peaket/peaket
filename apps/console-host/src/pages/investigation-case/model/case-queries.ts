// SCR-071 사건 작업대의 질의(LCH-310, docs/frontend.md §3.1.1). 계정·연결 자료라 모두 decision이다. IP 원문은 캐시에 들어가지 않는다(화면 상태에만 둔다).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readInvestigations } from '@/shared/api/ops-read';
import { mapCaseDetail, mapGraph, type CaseAppeal } from './investigation-case';

type Raw = Record<string, unknown>;

export const fraudCaseQuery = (caseId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/fraud-cases/{caseId}', { params: { caseId } }),
    queryFn: ({ signal }) => readInvestigations((api) => api.getOpsFraudCase(caseId, { signal })),
    select: (raw) => mapCaseDetail(raw as unknown as Raw),
    ...FRESHNESS.decision,
  });

export const fraudCaseGraphQuery = (caseId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/fraud-cases/{caseId}/graph', { params: { caseId } }),
    queryFn: ({ signal }) => readInvestigations((api) => api.getOpsFraudCaseGraph(caseId, { signal })),
    select: (raw) => mapGraph(raw as unknown as Raw),
    ...FRESHNESS.decision,
  });

/** 소명·이의·진술의 글. 읽을 때마다 접속기록이 남는다 */
export const fraudCaseAppealsQuery = (caseId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/fraud-cases/{caseId}/appeals', { params: { caseId } }),
    queryFn: ({ signal }) => readInvestigations((api) => api.listOpsFraudCaseAppeals(caseId, { signal })),
    select: (page): readonly CaseAppeal[] => page.items,
    ...FRESHNESS.decision,
  });

/** 회차의 증거 묶음. 이 사건의 것은 화면이 고른다 */
export const evidenceBundlesQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/evidence-bundles', { query: { eventId, limit: 100 } }),
    queryFn: ({ signal }) => readInvestigations((api) => api.listOpsEvidenceBundles({ eventId, limit: 100 }, { signal })),
    select: (page) => (page.items ?? []) as unknown as Raw[],
    ...FRESHNESS.decision,
  });

/** 사건을 고쳤거나 소명·조치·증거를 요청했다 */
export async function fraudCaseChanged(client: QueryClient, caseId: string, eventId: string | undefined): Promise<void> {
  await Promise.all([
    client.invalidateQueries({ queryKey: fraudCaseQuery(caseId).queryKey }),
    client.invalidateQueries({ queryKey: fraudCaseGraphQuery(caseId).queryKey }),
    client.invalidateQueries({ queryKey: fraudCaseAppealsQuery(caseId).queryKey }),
    eventId ? client.invalidateQueries({ queryKey: evidenceBundlesQuery(eventId).queryKey }) : undefined,
  ]);
}
