// SCR-071 사건 작업대의 질의(LCH-310, docs/frontend.md §3.1.1). 계정·연결 자료라 모두 decision이다. IP 원문은 캐시에 들어가지 않는다(화면 상태에만 둔다).
// 조회마다 접속기록이 남으므로 저절로 다시 묻지 않고, 쓰기 뒤에는 그 쓰기가 바꾼 것만 다시 읽는다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { EvidenceBundleSummary, ExternalPost } from '@peaket/api-client/model';
import { queryOptions } from '@tanstack/react-query';
import { failureOf, readInvestigations } from '@/shared/api/ops-read';
import { mapCaseDetail, mapGraph, type CaseAppeal } from './investigation-case';

type Raw = Record<string, unknown>;
/** 회차 하나의 증거 묶음·게시물을 한 번에 받는 수 */
const PAGE = 100;

/** 증거 저장소가 없는 환경에서는 그 경로가 404다. 사건이 없는 것과 섞이지 않게 null로 바꾼다 */
async function nullWithoutStore<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (e) {
    if (failureOf(e).status === 404) return null;
    throw e;
  }
}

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

/** 단계 시각표(⑨). 행동 요약은 들어 있지 않다 */
export const stepTimesQuery = (caseId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/fraud-cases/{caseId}/step-times', { params: { caseId } }),
    queryFn: ({ signal }) => readInvestigations((api) => api.getOpsFraudCaseStepTimes(caseId, { signal })),
    ...FRESHNESS.decision,
  });

/** 펼친 계정 하나의 여정. 펼칠 때마다 접속기록이 남는다 */
export const memberJourneysQuery = (caseId: string, accountId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/fraud-cases/{caseId}/journeys', { params: { caseId }, query: { accountId } }),
    queryFn: ({ signal }) => readInvestigations((api) => api.getOpsFraudCaseJourneys(caseId, { accountId }, { signal })),
    ...FRESHNESS.decision,
  });

/** 소명·이의·진술의 글 */
export const fraudCaseAppealsQuery = (caseId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/fraud-cases/{caseId}/appeals', { params: { caseId } }),
    queryFn: ({ signal }) => readInvestigations((api) => api.listOpsFraudCaseAppeals(caseId, { signal })),
    select: (page): readonly CaseAppeal[] => page.items,
    ...FRESHNESS.decision,
  });

/** 사건을 만든 후보 묶음(구매 대 한도·점수 범주·공유 속성) */
export const caseClusterQuery = (clusterId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/fraud-clusters/{clusterId}', { params: { clusterId } }),
    queryFn: ({ signal }) => readInvestigations((api) => api.getOpsFraudCluster(clusterId, { signal })),
    ...FRESHNESS.decision,
  });

/** 회차의 증거 묶음. 이 사건의 것은 화면이 고른다. 증거 저장소가 없으면 값이 null이다 */
export const evidenceBundlesQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/evidence-bundles', { query: { eventId, limit: PAGE } }),
    queryFn: ({ signal }) => nullWithoutStore(readInvestigations((api) => api.listOpsEvidenceBundles({ eventId, limit: PAGE }, { signal }))),
    select: (page): readonly EvidenceBundleSummary[] | null => page?.items ?? null,
    ...FRESHNESS.decision,
  });

/** 회차의 외부 게시물. 증거 저장소가 없으면 값이 null이다 */
export const casePostsQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/external-posts', { query: { eventId, limit: PAGE } }),
    queryFn: ({ signal }) => nullWithoutStore(readInvestigations((api) => api.listOpsExternalPosts({ eventId, limit: PAGE }, { signal }))),
    select: (page): readonly ExternalPost[] | null => page?.items ?? null,
    ...FRESHNESS.decision,
  });
