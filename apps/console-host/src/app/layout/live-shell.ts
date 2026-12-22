// 셸이 실제 화면에서만 쓰는 값: 고른 회차의 단계, CS 역할의 내 승인 대기 수, 흐름 끊김.
import { useEffect, useState } from 'react';
import { ensureConsoleApi } from '@/shared/api';
import { hostActions, useLiveHost, type LiveEventInfo } from '@/shared/model/live-host';

/** 회차 단계·승인 수를 다시 읽는 간격 60초 [가정] */
const REFRESH_MS = 60_000;
/** 이보다 오래 끊겨 있으면 '갱신 멈춤'을 보인다 [가정](처음 여는 순간·짧은 재연결에는 보이지 않게) */
const LOST_AFTER_MS = 5_000;

/** 고른 회차의 단계·판매 시각을 서버에서 읽어 호스트 저장소에 둔다. 읽지 못하면 비운다(앞 단계를 지금인 것처럼 남기지 않는다) */
export function useEventInfo(enabled: boolean): void {
  const eventId = useLiveHost((s) => s.scope.eventId);
  useEffect(() => {
    if (!enabled || !eventId || !ensureConsoleApi()) return undefined;
    let alive = true;
    const read = async () => {
      try {
        const { getOpsEventReadiness } = await import('@peaket/api-client/endpoints/ops');
        const r = await getOpsEventReadiness(eventId);
        const d = r.data as { stage?: string; schedule?: LiveEventInfo['schedule'] };
        if (alive) hostActions.eventInfo(typeof d.stage === 'string' ? { eventId, stage: d.stage, ...(d.schedule ? { schedule: d.schedule } : {}) } : null);
      } catch {
        if (alive) hostActions.eventInfo(null);
      }
    };
    void read();
    const timer = setInterval(() => void read(), REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [enabled, eventId]);
}

/** CS 역할이 지금 승인·반려할 수 있는 승인 업무 수. 아직 모르거나 읽지 못하면 null. 화면을 옮길 때와 60초마다 다시 읽는다 */
export function useCsApprovals(enabled: boolean, pathname: string): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled || !ensureConsoleApi()) {
      setCount(null);
      return undefined;
    }
    let alive = true;
    const read = async () => {
      try {
        const { listOpsApprovalRequests } = await import('@peaket/api-client/endpoints/ops');
        const r = await listOpsApprovalRequests({ awaitingMyApproval: true, limit: 100 });
        const items = (r.data as { items?: unknown[] }).items;
        if (alive) setCount(Array.isArray(items) ? items.length : null);
      } catch {
        if (alive) setCount(null);
      }
    };
    void read();
    const timer = setInterval(() => void read(), REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [enabled, pathname]);
  return count;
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
