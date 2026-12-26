// SCR-030 고른 명령의 상세와 그 카드 상태. 남은 시간·전파 지연을 다시 그리는 화면 시계도 여기 있다.
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { commandCardState } from './card-state';
import type { CommandDetail } from './command-actions';

/** 남은 시간·전파 지연을 다시 그리는 화면 시계(요청을 보내지 않는다) */
const CLOCK_MS = 1_000;

export function useCommandDetail(selectedRef: RefObject<string | null>) {
  const [detail, setDetail] = useState<CommandDetail | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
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
      setDetail(d);
    },
    [markSeen],
  );
  /** 요청의 답. 기다리는 사이 다른 명령을 골랐으면 그 상세를 덮지 않는다 */
  const onAnswer = (d: CommandDetail) => {
    markSeen(d);
    if (d.commandId === selectedRef.current) setDetail(d);
  };
  const clearDetail = useCallback(() => setDetail(null), []);

  // 카드의 남은 시간·전파 지연을 다시 그리는 시계(대기·전파 중인 명령이 열려 있을 때만)
  const ticking = detail?.state === 'PENDING_APPROVAL' || detail?.state === 'REVERT_PENDING' || detail?.state === 'DISPATCHED' || detail?.state === 'APPROVED';
  useEffect(() => {
    if (!ticking) return;
    setNowMs(Date.now());
    const t = setInterval(() => setNowMs(Date.now()), CLOCK_MS);
    return () => clearInterval(t);
  }, [ticking]);

  const seenAtMs = detail?.commandId ? dispatchSeen.current.get(detail.commandId) : undefined;
  const card = detail ? commandCardState(detail, { nowMs, ...(seenAtMs !== undefined ? { dispatchSeenAtMs: seenAtMs } : {}) }) : null;
  return { detail, card, nowMs, onDetail, onAnswer, clearDetail };
}
