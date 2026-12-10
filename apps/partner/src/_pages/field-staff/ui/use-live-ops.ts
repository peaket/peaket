'use client';
// SCR-037 현장 운영 실제 경로의 두 원천을 잇는 훅.
// - gate-status: 5초마다(운전자는 model/ops-poll.ts). 탭이 숨으면 멈추고, 다시 보이면 바로 한 번 묻는다.
// - flags: 첫 장을 30초마다 새로 읽고, '더 보기'는 커서로 이어 붙인다. 여러 장을 폈으면 자동 교체를 멈춘다.
// 실패해도 마지막 값을 지우지 않고 오류 문구만 남긴다. 값이 없을 때의 문구는 화면이 정한다.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getPartnerEventGateStatus,
  listPartnerEventFlags,
  type PartnerGateStatus,
} from '@/shared/api/partner-live';
import { problemMessage } from '@/shared/api/problem';
import { flagPageOf, mergeFlagRows, type OpsFlagRow } from '../model/ops-view';
import {
  OPS_FLAGS_INTERVAL_MS,
  createOpsStatusPoller,
  initialOpsStatusState,
  type OpsStatusPoller,
  type OpsStatusState,
} from '../model/ops-poll';

/** flags 목록의 최대 장 크기(계약 limit 최대 100, 한 화면에 50줄이면 충분하다) */
const FLAGS_PAGE_SIZE = 50;

export interface LiveGateStatus {
  state: OpsStatusState<PartnerGateStatus>;
  refresh: () => void;
  nowMs: number;
}

export function useGateStatus(eventId: string | null): LiveGateStatus {
  const [state, setState] = useState<OpsStatusState<PartnerGateStatus>>(() => initialOpsStatusState());
  /** 'n초 전'·동기화 경과를 1초마다 다시 그린다 */
  const [nowMs, setNowMs] = useState(0);
  const pollerRef = useRef<OpsStatusPoller<PartnerGateStatus> | null>(null);

  useEffect(() => {
    if (!eventId) {
      setState(initialOpsStatusState());
      setNowMs(0);
      return;
    }
    setState(initialOpsStatusState());
    setNowMs(Date.now());
    const poller = createOpsStatusPoller<PartnerGateStatus>({
      fetchStatus: (signal) => getPartnerEventGateStatus(eventId, signal),
      onChange: setState,
      errorText: (e) => problemMessage(e, '현장 운영 값을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.'),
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

export interface LiveFlags {
  rows: OpsFlagRow[];
  nextCursor: string | null;
  error: string | null;
  loading: boolean;
  loadingMore: boolean;
  fetchedAt: number | null;
  more: () => void;
  retry: () => void;
}

interface FlagsState {
  rows: OpsFlagRow[];
  nextCursor: string | null;
  error: string | null;
  loading: boolean;
  loadingMore: boolean;
  fetchedAt: number | null;
}

const INITIAL_FLAGS: FlagsState = { rows: [], nextCursor: null, error: null, loading: true, loadingMore: false, fetchedAt: null };

type FlagsMode = 'reset' | 'auto' | 'more';

export function useFlags(eventId: string | null): LiveFlags {
  const [state, setState] = useState<FlagsState>(INITIAL_FLAGS);
  const generation = useRef(0);
  const busy = useRef(false);
  const pages = useRef(0);
  const cursor = useRef<string | null>(null);

  const load = useCallback(
    async (mode: FlagsMode): Promise<void> => {
      if (!eventId || busy.current) return;
      if (mode === 'more' && cursor.current === null) return;
      const gen = generation.current;
      busy.current = true;
      if (mode === 'more') setState((prev) => ({ ...prev, loadingMore: true, error: null }));
      else setState((prev) => ({ ...prev, loading: prev.rows.length === 0, error: null }));
      try {
        const page = await listPartnerEventFlags(eventId, {
          limit: FLAGS_PAGE_SIZE,
          ...(mode === 'more' && cursor.current !== null ? { cursor: cursor.current } : {}),
        });
        if (gen !== generation.current) return;
        const mapped = flagPageOf(page);
        if (mapped === null) throw new Error('flag-page-shape');
        cursor.current = mapped.nextCursor;
        if (mode === 'more') {
          pages.current += 1;
          setState((prev) => ({
            rows: mergeFlagRows(prev.rows, mapped.rows),
            nextCursor: mapped.nextCursor,
            error: null,
            loading: false,
            loadingMore: false,
            fetchedAt: Date.now(),
          }));
        } else {
          pages.current = 1;
          setState({
            rows: mapped.rows,
            nextCursor: mapped.nextCursor,
            error: null,
            loading: false,
            loadingMore: false,
            fetchedAt: Date.now(),
          });
        }
      } catch (e) {
        if (gen !== generation.current) return;
        setState((prev) => ({
          ...prev,
          error:
            e instanceof Error && e.message === 'flag-page-shape'
              ? '이상 표시 목록의 모양을 읽지 못했습니다.'
              : problemMessage(e, '이상 표시를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.'),
          loading: false,
          loadingMore: false,
        }));
      } finally {
        if (gen === generation.current) busy.current = false;
      }
    },
    [eventId],
  );

  useEffect(() => {
    generation.current += 1;
    busy.current = false;
    pages.current = 0;
    cursor.current = null;
    setState(INITIAL_FLAGS);
    if (!eventId) return;
    void load('reset');
    const tick = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      // '더 보기'로 여러 장을 폈으면 자동 교체가 읽던 자리를 흔들지 않는다
      if (pages.current > 1) return;
      void load('auto');
    }, OPS_FLAGS_INTERVAL_MS);
    return () => {
      window.clearInterval(tick);
      // 언마운트·회차 변경 뒤 늦게 온 답이 상태를 건드리지 않게 세대를 올린다
      generation.current += 1;
      busy.current = false;
    };
  }, [eventId, load]);

  return { ...state, more: () => void load('more'), retry: () => void load('reset') };
}
