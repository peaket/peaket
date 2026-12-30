// 셸이 실제 화면에서만 쓰는 값: 고른 회차의 단계, CS 역할의 내 승인 대기 수, 흐름 끊김.
import { useEffect, useState } from 'react';
import { FRESHNESS, pollEvery } from '@peaket/api-client/query';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { opsApiAvailable } from '@/shared/api';
import { liveAutoActionsOf } from '@/entities/auto-action';
import { approvalsQuery } from '@/shared/api/approvals-query';
import { autoActionsQuery } from '@/shared/api/auto-actions-query';
import { readinessQuery } from '@/shared/api/readiness-query';
import { saleReviewsQuery } from '@/shared/api/sale-reviews-query';
import { hostActions, useLiveHost } from '@/shared/model/live-host';

/** 회차 단계·승인 수를 다시 읽는 간격 60초 [가정] */
const REFRESH_MS = 60_000;
/** 걸린 자동 조치를 다시 읽는 간격 15초 [가정](서버가 다시 계산하는 간격과 같다) */
const AUTO_ACTIONS_REFRESH_MS = 15_000;
/** 이보다 오래 끊겨 있으면 '갱신 멈춤'을 보인다 [가정](처음 여는 순간·짧은 재연결에는 보이지 않게) */
const LOST_AFTER_MS = 5_000;

/** 고른 회차의 단계·판매 시각을 서버에서 읽어 호스트 저장소에 둔다. 읽지 못하면 비운다(앞 단계를 지금인 것처럼 남기지 않는다) */
export function useEventInfo(enabled: boolean): void {
  const eventId = useLiveHost((s) => s.scope.eventId);
  const isOn = enabled && eventId !== null && opsApiAvailable();
  const { data, error } = useQuery({ ...readinessQuery(eventId ?? ''), enabled: isOn, refetchInterval: pollEvery(REFRESH_MS) });
  useEffect(() => {
    if (!isOn) return;
    const known = error ? undefined : data;
    hostActions.eventInfo(known?.stage ? { eventId, stage: known.stage, ...(known.schedule ? { schedule: known.schedule } : {}) } : null);
  }, [isOn, eventId, data, error]);
}

/** 걸린 자동 조치를 읽어 호스트 저장소에 둔다. 읽지 못하면 모르는 것으로 둔다(앞 값을 지금인 것처럼 남기지 않는다) */
export function useAutoActions(enabled: boolean): void {
  const eventId = useLiveHost((s) => s.scope.eventId);
  const isOn = enabled && opsApiAvailable();
  const { data, error } = useQuery({ ...autoActionsQuery(eventId), enabled: isOn, refetchInterval: pollEvery(AUTO_ACTIONS_REFRESH_MS) });
  useEffect(() => {
    if (!isOn) return;
    hostActions.replaceAutoActions(data && !error ? liveAutoActionsOf(data) : null);
  }, [isOn, data, error]);
}

const MY_APPROVALS = approvalsQuery({ awaitingMyApproval: true, limit: 100 });

/** CS 역할이 지금 승인·반려할 수 있는 승인 업무 수. 아직 모르거나 읽지 못하면 null. 화면을 옮길 때와 60초마다 다시 읽는다 */
export function useCsApprovals(enabled: boolean, pathname: string): number | null {
  const client = useQueryClient();
  const isOn = enabled && opsApiAvailable();
  const { data, error } = useQuery({ ...MY_APPROVALS, enabled: isOn, refetchInterval: pollEvery(REFRESH_MS), staleTime: FRESHNESS.session.staleTime });
  // 화면을 옮기면 다시 읽는다. 막 읽었거나 읽는 중이면 두고, 실패한 뒤에는 서버가 말한 때를 지키는 주기 조회에 맡긴다
  useEffect(() => {
    if (isOn) void client.refetchQueries({ queryKey: MY_APPROVALS.queryKey, stale: true, predicate: ({ state }) => state.status === 'success' }, { cancelRefetch: false });
  }, [client, isOn, pathname]);
  return isOn && !error && data?.items ? data.items.length : null;
}

const WAITING_REVIEWS = saleReviewsQuery('SUBMITTED');

/** 판매 승인을 기다리는 공연 수(메뉴의 숫자). 아직 모르거나 읽지 못하면 null. 60초마다 다시 읽는다 */
export function useWaitingSaleReviews(enabled: boolean): string | null {
  const { data, error } = useQuery({ ...WAITING_REVIEWS, enabled: enabled && opsApiAvailable(), refetchInterval: pollEvery(REFRESH_MS), staleTime: FRESHNESS.session.staleTime });
  if (error || !data) return null;
  return data.nextCursor ? `${data.items.length}+` : String(data.items.length);
}

/** 끊김이 5초 넘게 이어졌는가 */
export function useLost(disconnected: boolean): boolean {
  const [lost, setLost] = useState(false);
  useEffect(() => {
    setLost(false);
    if (!disconnected) return undefined;
    const timer = setTimeout(() => setLost(true), LOST_AFTER_MS);
    return () => clearTimeout(timer);
  }, [disconnected]);
  return lost;
}
