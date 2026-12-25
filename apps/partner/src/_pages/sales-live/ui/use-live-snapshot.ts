'use client';
// SCR-026 실시간 판매 현황의 주기 조회(d5 §6.9, docs/frontend.md §4.4.3). 언제 다시 묻는지는 model/live-poll.ts가 정하고, 캐시가 묻는다.
// 숨긴 탭은 늦춰 묻고, 다시 보이면 캐시가 바로 한 번 묻는다. 화면을 떠나면 가던 요청도 끊긴다.
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { liveSnapshotQuery } from '@/shared/api/queries/events';
import { usePageVisible } from '@/shared/lib/use-page-visible';
import { usePollFailures } from '@/shared/lib/use-poll-failures';
import { livePollDelay, livePollErrorOf, type LivePollState } from '../model/live-poll';

export function useLiveSnapshot(eventId: string | null): { state: LivePollState; refresh: () => void; nowMs: number } {
  const isVisible = usePageVisible();
  const query = useQuery({ ...liveSnapshotQuery(eventId ?? ''), enabled: eventId !== null, refetchInterval: livePollDelay(isVisible), refetchIntervalInBackground: true });
  const failures = usePollFailures(eventId, query);
  /** '마지막 갱신 n초 전'을 1초마다 다시 그린다. 0이면 아직 효과가 시작하지 않은 것이다 */
  const [nowMs, setNowMs] = useState(0);

  useEffect(() => {
    if (!eventId) return setNowMs(0);
    setNowMs(Date.now());
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [eventId]);

  return {
    state: {
      snapshot: query.data ?? null,
      error: failures.count > 0 ? livePollErrorOf(failures.lastError) : null,
      failures: failures.count,
      loading: query.data === undefined && failures.count === 0,
      fetching: query.isFetching,
    },
    // 조회 중에 누르면 가고 있는 요청을 함께 기다린다
    refresh: () => void query.refetch({ cancelRefetch: false }),
    nowMs,
  };
}
