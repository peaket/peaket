'use client';
// SCR-037 현장 운영 실제 경로의 두 원천(gate-status·flags). 언제 다시 묻는지는 model/ops-poll.ts가 정하고, 캐시가 묻는다.
// 실패해도 마지막 값을 지우지 않고 오류 문구만 남긴다. 값이 없을 때의 문구는 화면이 정한다.
import { useEffect, useMemo, useState } from 'react';
import { apiKey } from '@peaket/api-client/query/key';
import { infiniteQueryOptions, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { listPartnerEventFlags, type PartnerGateStatus } from '@/shared/api/partner-live';
import { problemMessage } from '@/shared/api/problem';
import { gateStatusQuery } from '@/shared/api/queries/events';
import { usePageVisible } from '@/shared/lib/use-page-visible';
import { usePollFailures } from '@/shared/lib/use-poll-failures';
import { flagPageOf, mergeFlagRows } from '../model/ops-flags';
import { opsFlagsPoll, opsStatusPoll, type OpsStatusState } from '../model/ops-poll';
import type { OpsFlagRow } from '../model/ops-view';

/** flags 목록의 최대 장 크기(계약 limit 최대 100, 한 화면에 50줄이면 충분하다) */
const FLAGS_PAGE_SIZE = 50;

export interface LiveGateStatus {
  state: OpsStatusState<PartnerGateStatus>;
  refresh: () => void;
  nowMs: number;
}

export function useGateStatus(eventId: string): LiveGateStatus {
  const isVisible = usePageVisible();
  const query = useQuery({ ...gateStatusQuery(eventId), refetchInterval: opsStatusPoll(isVisible), refetchIntervalInBackground: true });
  const failures = usePollFailures(eventId, query);
  /** 'n초 전'·동기화 경과를 1초마다 다시 그린다 */
  const [nowMs, setNowMs] = useState(0);

  useEffect(() => {
    setNowMs(Date.now());
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);

  return {
    state: {
      data: query.data ?? null,
      error: failures.count > 0 ? problemMessage(failures.lastError, '현장 운영 값을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.') : null,
      failures: failures.count,
      loading: query.data === undefined && failures.count === 0,
      fetching: query.isFetching,
      updatedAt: query.data === undefined ? null : query.dataUpdatedAt,
    },
    // 배치를 바꾼 뒤에도 부른다. 쓰기보다 먼저 떠난 조회의 답을 받지 않게 끊고 다시 묻는다
    refresh: () => void query.refetch(),
    nowMs,
  };
}

export interface LiveFlags {
  rows: OpsFlagRow[];
  nextCursor: string | null;
  error: string | null;
  loading: boolean;
  loadingMore: boolean;
  fetchedAt: number | null;
  /** 여러 장을 펴서 자동 갱신이 멈췄다(opsFlagsPoll) */
  isPollPaused: boolean;
  more: () => void;
  retry: () => void;
}

const BAD_SHAPE = 'flag-page-shape';

const flagsQuery = (eventId: string) =>
  infiniteQueryOptions({
    queryKey: [...apiKey('/v1/partner/events/{eventId}/flags', { params: { eventId }, query: { limit: FLAGS_PAGE_SIZE } }), 'pages'],
    queryFn: async ({ pageParam, signal }) => {
      const page = flagPageOf(await listPartnerEventFlags(eventId, { limit: FLAGS_PAGE_SIZE, ...(pageParam === null ? {} : { cursor: pageParam }) }, signal));
      if (page === null) throw new Error(BAD_SHAPE);
      return page;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: opsFlagsPoll,
    // 편 장 수만큼 다시 읽으므로 창을 오가는 것만으로는 묻지 않고 주기에 맡긴다
    refetchOnWindowFocus: false,
  });

const flagsErrorText = (e: unknown): string =>
  e instanceof Error && e.message === BAD_SHAPE ? '이상 표시 목록의 모양을 읽지 못했습니다.' : problemMessage(e, '이상 표시를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.');

export function useFlags(eventId: string): LiveFlags {
  const query = useInfiniteQuery(flagsQuery(eventId));
  const { data } = query;
  const rows = useMemo(() => (data?.pages ?? []).reduce<OpsFlagRow[]>((before, page) => mergeFlagRows(before, page.rows), []), [data]);
  return {
    rows,
    nextCursor: data?.pages.at(-1)?.nextCursor ?? null,
    error: query.error ? flagsErrorText(query.error) : null,
    loading: query.isPending || (query.isFetching && rows.length === 0),
    loadingMore: query.isFetchingNextPage,
    fetchedAt: data ? query.dataUpdatedAt : null,
    isPollPaused: (data?.pages.length ?? 0) > 1,
    more: () => {
      if (query.hasNextPage && !query.isFetching) void query.fetchNextPage();
    },
    retry: () => void query.refetch(),
  };
}
