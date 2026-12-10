'use client';
// SCR-026 실시간 경로의 1분 주기 조회 연결(d5 §6.9, docs/frontend.md §4.4.3).
// 운전자는 model/live-poll.ts의 순수 함수가 맡고, 이 훅은 화면의 보임/숨김을 넘기고 정리만 한다.
// 탭이 숨으면 예약을 지우고(진행 중 요청은 그대로), 다시 보이면 바로 한 번 묻는다. 언마운트하면 멈춘다.
import { useEffect, useRef, useState } from 'react';
import { getPartnerLiveSnapshot } from '@/shared/api/partner-live';
import { LIVE_POLL_INTERVAL_MS, createLivePoller, type LivePollState, type LivePoller } from '../model/live-poll';

const INITIAL: LivePollState = { snapshot: null, error: null, failures: 0, loading: true, fetching: false, paused: false };

export function useLiveSnapshot(eventId: string | null): { state: LivePollState; refresh: () => void; nowMs: number } {
  const [state, setState] = useState<LivePollState>(INITIAL);
  /** '마지막 갱신 n초 전'을 1초마다 다시 그린다. 0이면 아직 효과가 시작하지 않은 것이다 */
  const [nowMs, setNowMs] = useState(0);
  const pollerRef = useRef<LivePoller | null>(null);

  useEffect(() => {
    if (!eventId) {
      setState(INITIAL);
      setNowMs(0);
      return;
    }
    setState(INITIAL);
    setNowMs(Date.now());
    const poller = createLivePoller({
      fetchSnapshot: (signal) => getPartnerLiveSnapshot(eventId, signal),
      onChange: setState,
      intervalMs: LIVE_POLL_INTERVAL_MS,
    });
    pollerRef.current = poller;
    const isVisible = () => document.visibilityState === 'visible';
    const onVisibility = () => poller.setVisible(isVisible());
    document.addEventListener('visibilitychange', onVisibility);
    poller.setVisible(isVisible());
    poller.start();
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(tick);
      poller.stop();
      pollerRef.current = null;
    };
  }, [eventId]);

  return { state, refresh: () => pollerRef.current?.refresh(), nowMs };
}
