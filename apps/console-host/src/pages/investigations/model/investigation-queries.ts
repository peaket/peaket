// SCR-070 부정 거래 조사의 질의(LCH-310, docs/frontend.md §3.1.1). 계정과 게시물 자료라 모두 decision이다: 화면을 떠나면 바로 버리고 저절로 다시 묻지 않는다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { ExternalPostPage, FraudCasePage, FraudClusterPage } from '@peaket/api-client/model';
import { infiniteQueryOptions, queryOptions, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { cursorParam, failureOf, nextCursorOf, readInvestigations } from '@/shared/api/ops-read';
import { appendRows, mapCase, mapCluster, mapOverview, type CaseFilter, type CaseRow, type ClusterRow } from './investigations';

type Raw = Record<string, unknown>;
const PAGE = 100;
const CLUSTERS = '/v1/ops/fraud-clusters';
const CASES = '/v1/ops/fraud-cases';
const POSTS = '/v1/ops/external-posts';

/** 이어 받은 쪽들을 한 목록으로. 쪽 사이에 밀려 두 번 온 행은 한 번만 보인다 */
const rowsOf =
  <T>(map: (raw: Raw) => T, idOf: (row: T) => string) =>
  ({ pages }: InfiniteData<{ items?: unknown }>): T[] =>
    pages.reduce<T[]>((rows, page) => appendRows(rows, ((page.items ?? []) as Raw[]).map(map), idOf), []);

export const fraudOverviewQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/events/{eventId}/fraud-overview', { params: { eventId } }),
    queryFn: ({ signal }) => readInvestigations((api) => api.getOpsEventFraudOverview(eventId, { signal })),
    select: (raw) => mapOverview(raw as unknown as Raw, eventId),
    ...FRESHNESS.decision,
  });

const clusterRows: (data: InfiniteData<FraudClusterPage>) => ClusterRow[] = rowsOf(mapCluster, (c) => c.clusterId);
export function fraudClustersQuery(eventId: string) {
  const query = { eventId, limit: PAGE };
  return infiniteQueryOptions({
    queryKey: [...apiKey(CLUSTERS, { query }), 'pages'],
    queryFn: ({ pageParam, signal }) => readInvestigations((api) => api.listOpsFraudClusters({ ...query, ...cursorParam(pageParam) }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    select: clusterRows,
    ...FRESHNESS.decision,
  });
}

const caseRows: (data: InfiniteData<FraudCasePage>) => CaseRow[] = rowsOf(mapCase, (c) => c.caseId);
/** 상태 거르기는 서버가 한다. 받은 쪽 안에서만 거르면 뒤쪽 사건이 없는 것처럼 보인다 */
export function fraudCasesQuery(eventId: string, filter: CaseFilter) {
  const query = { eventId, limit: PAGE, ...(filter === 'ALL' ? {} : { status: [filter] }) };
  return infiniteQueryOptions({
    queryKey: [...apiKey(CASES, { query }), 'pages'],
    queryFn: ({ pageParam, signal }) => readInvestigations((api) => api.listOpsFraudCases({ ...query, ...cursorParam(pageParam) }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    select: caseRows,
    ...FRESHNESS.decision,
  });
}

export const postIdOf = (p: Raw): string => String(p.postId);
const postRows: (data: InfiniteData<ExternalPostPage | null>) => Raw[] | null = ({ pages, pageParams }) => {
  const kept = pages.filter((page) => page !== null);
  return kept.length === 0 ? null : rowsOf((raw) => raw, postIdOf)({ pages: kept, pageParams });
};
/** 외부 게시물 저장소가 이 환경에 없으면(증거 버킷 미설정이면 그 경로가 404다) 값이 null이다 */
export function externalPostsQuery(eventId: string) {
  const query = { eventId, limit: PAGE };
  return infiniteQueryOptions({
    queryKey: [...apiKey(POSTS, { query }), 'pages'],
    queryFn: async ({ pageParam, signal }): Promise<ExternalPostPage | null> => {
      try {
        return await readInvestigations((api) => api.listOpsExternalPosts({ ...query, ...cursorParam(pageParam) }, { signal }));
      } catch (e) {
        if (pageParam === null && failureOf(e).status === 404) return null;
        throw e;
      }
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last, pages, sent) => (last ? nextCursorOf(last, pages, sent) : null),
    select: postRows,
    ...FRESHNESS.decision,
  });
}

const PATHS: readonly unknown[] = [CLUSTERS, CASES, POSTS];
const isInvestigation = (path: unknown): boolean => PATHS.includes(path) || (typeof path === 'string' && path.endsWith('/fraud-overview'));

/** 사건·게시물이 늘었거나 후보 찾기를 다시 돌렸다. 보고 있는 것만 다시 읽는다 */
export const investigationsChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ predicate: ({ queryKey: [path] }) => isInvestigation(path) });
/** 후보 판이 바뀌어 커서를 쓸 수 없다. 이어 받은 쪽을 버리고 첫 쪽부터 다시 읽는다 */
export const investigationsRestarted = (client: QueryClient): Promise<void> => client.resetQueries({ predicate: ({ queryKey: [path] }) => isInvestigation(path) });
