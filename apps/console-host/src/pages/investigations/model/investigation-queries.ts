// SCR-070 부정 거래 조사의 질의(LCH-310, docs/frontend.md §3.1.1). 계정과 게시물 자료라 모두 decision이다.
// 조회마다 접속기록이 남으므로 저절로 다시 묻지 않는다. 지금 상태는 [새로 고침]과 쓰기 뒤에만 다시 읽는다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { ExternalPost, ExternalPostPage, FraudCasePage, FraudClusterPage } from '@peaket/api-client/model';
import { infiniteQueryOptions, queryOptions, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { cursorParam, failureOf, nextCursorOf, readInvestigations } from '@/shared/api/ops-read';
import { appendRows, mapCase, mapCluster, mapOverview, type CaseFilter, type CaseRow, type ClusterRow, type ClusterSort } from './investigations';

type Raw = Record<string, unknown>;
const PAGE = 50;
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
export function fraudClustersQuery(eventId: string, sort: ClusterSort) {
  const query = { eventId, sort, limit: PAGE };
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

const postRows: (data: InfiniteData<ExternalPostPage | null>) => ExternalPost[] | null = ({ pages, pageParams }) => {
  const kept = pages.filter((page) => page !== null);
  return kept.length === 0 ? null : rowsOf((raw) => raw as ExternalPost, (p) => p.postId ?? '')({ pages: kept, pageParams });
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

/** 쓰기마다 바뀌는 자리가 달라 나눠 다시 읽는다 */
export type Changed = 'overview' | 'clusters' | 'cases' | 'posts';
const isPathOf: Readonly<Record<Changed, (path: unknown) => boolean>> = {
  // 회차가 경로에 들어 있어 끝을 본다
  overview: (path) => typeof path === 'string' && path.endsWith('/fraud-overview'),
  clusters: (path) => path === CLUSTERS,
  cases: (path) => path === CASES,
  posts: (path) => path === POSTS,
};

export const investigationsChanged = (client: QueryClient, ...changed: readonly Changed[]): Promise<void> =>
  client.invalidateQueries({ predicate: ({ queryKey: [path] }) => changed.some((c) => isPathOf[c](path)) });
/** 후보 판이 바뀌어 커서를 쓸 수 없다. 이어 받은 쪽을 버리고 첫 쪽부터 다시 읽는다 */
export const clustersRestarted = (client: QueryClient): Promise<void> => client.resetQueries({ predicate: ({ queryKey: [path] }) => path === CLUSTERS });
