'use client';
// 유보·풀기·초대권 쓰기의 공통 길: 한 번만 보내고, 끝나면 목록을 다시 읽고, 결과를 한 줄로 알린다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAdminGate } from '@/features/admin-only';
import { rereadReservedSeats } from '@/shared/api/queries/reserved-seats';
import { useSending } from '@/shared/lib/use-sending';
import { SeatsScheduledOnly } from './extra-open';
import { reservedSeatRefusalOf } from './refusals';

export interface ReservedSeatWork {
  isSending: boolean;
  /** 열린 창에 보일 거절된 까닭 */
  error: string | null;
  /** 추가 오픈의 두 일 가운데 좌석의 풀 시각만 정해졌는가 */
  isHalfDone: boolean;
  /** 끝난 일의 알림 */
  done: string | null;
  /** 새 창을 열 때 앞의 알림을 지운다 */
  clear: () => void;
  /** 되면 job이 준 알림을 보이고 onDone을 부른다. 안 되면 까닭을 보이고 창은 그대로 둔다 */
  run: (job: () => Promise<string>, onDone: () => void) => void;
}

export function useReservedSeatWork(eventId: string): ReservedSeatWork {
  const queryClient = useQueryClient();
  const { noteRefusal } = useAdminGate();
  const { isSending, send } = useSending();
  const [error, setError] = useState<string | null>(null);
  const [isHalfDone, setIsHalfDone] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  async function work(job: () => Promise<string>, onDone: () => void): Promise<void> {
    setError(null);
    try {
      setDone(await job());
      setIsHalfDone(false);
      onDone();
    } catch (e) {
      const refusal = e instanceof SeatsScheduledOnly ? e.cause : e;
      noteRefusal(refusal);
      setError(reservedSeatRefusalOf(e));
      if (e instanceof SeatsScheduledOnly) setIsHalfDone(true);
    }
    // 거절도 대개 그사이 바뀐 좌석 때문이라 함께 새로 읽는다
    await rereadReservedSeats(queryClient, eventId);
  }

  return {
    isSending,
    error,
    isHalfDone,
    done,
    clear: () => {
      setError(null);
      setIsHalfDone(false);
      setDone(null);
    },
    run: (job, onDone) => void send(() => work(job, onDone)),
  };
}
