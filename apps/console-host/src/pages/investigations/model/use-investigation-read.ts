// SCR-070 회차 하나의 읽기: 요약과 목록 셋(후보 묶음·사건·외부 게시물)(LCH-310).
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { opsApiAvailable } from '@/shared/api';
import { externalPostsQuery, fraudCasesQuery, fraudClustersQuery, fraudOverviewQuery } from './investigation-queries';
import type { CaseFilter } from './investigations';

export function useInvestigationRead(eventId: string, filter: CaseFilter) {
  const canRead = eventId !== '' && opsApiAvailable();
  const overviewRead = useQuery({ ...fraudOverviewQuery(eventId), enabled: canRead });
  const lists = {
    clusters: useInfiniteQuery({ ...fraudClustersQuery(eventId), enabled: canRead }),
    cases: useInfiniteQuery({ ...fraudCasesQuery(eventId, filter), enabled: canRead }),
    posts: useInfiniteQuery({ ...externalPostsQuery(eventId), enabled: canRead }),
  };
  const reads = [overviewRead, lists.clusters, lists.cases, lists.posts];
  return {
    overview: overviewRead.data ?? null,
    lists,
    clusters: lists.clusters.data ?? [],
    cases: lists.cases.data ?? [],
    /** null이면 외부 게시물 저장소가 이 환경에 없다 */
    posts: lists.posts.data === undefined ? [] : lists.posts.data,
    loadError: reads.find((r) => r.isLoadingError)?.error ?? null,
    refetchError: reads.find((r) => r.isRefetchError)?.error ?? null,
    // 상태 거르기를 바꾸는 동안에는 사건 목록만 비고 나머지는 그대로 보인다
    isLoading: [overviewRead, lists.clusters, lists.posts].some((r) => r.isLoading),
  };
}

export type InvestigationLists = ReturnType<typeof useInvestigationRead>['lists'];
export type ListName = keyof InvestigationLists;
