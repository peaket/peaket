// SCR-030 고른 명령의 상세와 그 카드 상태. 남은 시간·전파 지연을 다시 그리는 화면 시계도 여기 있다.
import { type RefObject, useCallback, useRef, useState } from 'react';
import { commandCardState } from './card-state';
import type { CommandDetail } from './command-actions';
import { useNow } from './use-now';

/** 카드에 남은 시간이나 전파 지연을 그리는 상태 */
const TICKING_STATES = new Set(['PENDING_APPROVAL', 'REVERT_PENDING', 'DISPATCHED', 'APPROVED']);
const isTicking = (d: CommandDetail | null): boolean => d !== null && (TICKING_STATES.has(d.state ?? '') || (d.state === 'ACKED' && Boolean(d.expiresAt)));

export function useCommandDetail(selectedRef: RefObject<string | null>) {
  const [detail, setDetail] = useState<CommandDetail | null>(null);
  /** 마지막 읽기가 실패했다. 앞서 받은 상세가 있으면 그대로 둔다 */
  const [isUnreadable, setUnreadable] = useState(false);
  /** 명령마다 화면이 DISPATCHED를 처음 본 시각(전파 지연 3초를 센다) */
  const dispatchSeen = useRef(new Map<string, number>());

  const markSeen = useCallback((d: CommandDetail) => {
    if (d.commandId) {
      if (d.state === 'DISPATCHED' || d.state === 'APPROVED') {
        if (!dispatchSeen.current.has(d.commandId)) dispatchSeen.current.set(d.commandId, Date.now());
      } else dispatchSeen.current.delete(d.commandId);
    }
  }, []);
  const onDetail = useCallback(
    (d: CommandDetail) => {
      markSeen(d);
      setUnreadable(false);
      setDetail(d);
    },
    [markSeen],
  );
  const onDetailError = useCallback(() => setUnreadable(true), []);
  /** 요청의 답. 기다리는 사이 다른 명령을 골랐으면 그 상세를 덮지 않는다 */
  const onAnswer = (d: CommandDetail) => {
    markSeen(d);
    if (d.commandId === selectedRef.current) setDetail(d);
  };
  const clearDetail = useCallback(() => {
    setDetail(null);
    setUnreadable(false);
  }, []);

  const nowMs = useNow(isTicking(detail));
  const seenAtMs = detail?.commandId ? dispatchSeen.current.get(detail.commandId) : undefined;
  const card = detail ? commandCardState(detail, { nowMs, ...(seenAtMs !== undefined ? { dispatchSeenAtMs: seenAtMs } : {}) }) : null;
  return { detail, card, isUnreadable, onDetail, onDetailError, onAnswer, clearDetail };
}
