// SCR-066 계정 이력의 탭과 목록 다섯. 조회마다 접속기록이 하나 남는다: 탭은 처음 열 때 한 번만 묻고, 저절로 다시 묻지 않는다.
import { useEffect, useState } from 'react';
import { useInfiniteQuery, type UseInfiniteQueryResult } from '@tanstack/react-query';
import { problemOf, problemText, tabsFor, type FanDetail, type FanTab, type OpsRole } from './fans';
import { fanCasesQuery, fanOrdersQuery, fanQueueQuery, fanTicketsQuery, fanTransfersQuery } from './fans-api';

export type ListState<T> = { kind: 'loading' } | { kind: 'ready'; items: T[]; hasMore: boolean; moreError: string | null } | { kind: 'error'; message: string };

/** 이력 목록 하나와 이어 받기 */
export interface FanList<T> {
  state: ListState<T>;
  onMore(): void;
  onRetry(): void;
}

const listFailure = (e: unknown): string => {
  const { status, type } = problemOf(e);
  return status === 403 ? '이 목록을 볼 권한이 없습니다' : problemText(status, type);
};

/** 이력 목록 하나의 화면 상태. 다음 쪽만 실패했으면 받은 줄은 그대로 둔다 */
function listStateOf<T>({ data, error, hasNextPage, isFetchNextPageError }: UseInfiniteQueryResult<T[]>): ListState<T> {
  if (data) return { kind: 'ready', items: data, hasMore: hasNextPage, moreError: isFetchNextPageError ? listFailure(error) : null };
  return error ? { kind: 'error', message: listFailure(error) } : { kind: 'loading' };
}

const listOf = <T,>(read: UseInfiniteQueryResult<T[]>): FanList<T> => ({
  state: listStateOf(read),
  // 두 번 눌러도 가고 있는 요청을 끊고 새로 묻지 않는다
  onMore: () => void read.fetchNextPage({ cancelRefetch: false }),
  onRetry: () => void read.refetch({ cancelRefetch: false }),
});

/** role: 역할을 아직 모르면 null */
export function useFanHistory(detail: FanDetail, role: OpsRole | null) {
  const { accountId } = detail;
  const [chosenTab, setChosenTab] = useState<FanTab | null>(null);
  const [opened, setOpened] = useState<readonly FanTab[]>([]);

  const tabs = tabsFor(detail, role ?? '');
  // 고른 탭을 볼 수 없으면(깊은 주소·권한) 볼 수 있는 첫 탭을 보인다
  const available = tabs.filter((t) => t.enabled).map((t) => t.key);
  const tab = chosenTab && available.includes(chosenTab) ? chosenTab : (available[0] ?? 'cases');
  // 탭을 처음 열 때 한 번만 묻는다. 한 번 연 탭은 떠나도 질의를 켜 두어, 돌아왔을 때 다시 묻지(기록을 하나 더 남기지) 않는다.
  // 역할을 알기 전에는 열지 않는다: 보지도 않을 탭을 묻게 된다
  const canOpen = role !== null;
  useEffect(() => {
    if (canOpen) setOpened((prev) => (prev.includes(tab) ? prev : [...prev, tab]));
  }, [canOpen, tab]);
  const selfCaseId = detail.selfRequestCaseIds[0];

  return {
    tabs,
    tab,
    /** 보이는 탭은 그대로 두고 목록만 받는다(승인 업무의 대상을 고를 때) */
    load: (wanted: readonly FanTab[]) => setOpened((prev) => [...new Set([...prev, ...wanted.filter((key) => available.includes(key))])]),
    setTab: setChosenTab,
    orders: listOf(useInfiniteQuery({ ...fanOrdersQuery(accountId), enabled: opened.includes('orders') })),
    tickets: listOf(useInfiniteQuery({ ...fanTicketsQuery(accountId), enabled: opened.includes('tickets') })),
    transfers: listOf(useInfiniteQuery({ ...fanTransfersQuery(accountId), enabled: opened.includes('transfers') })),
    queue: listOf(useInfiniteQuery({ ...fanQueueQuery(accountId, selfCaseId ?? ''), enabled: opened.includes('queue') && selfCaseId !== undefined })),
    cases: listOf(useInfiniteQuery({ ...fanCasesQuery(accountId), enabled: opened.includes('cases') })),
  };
}
