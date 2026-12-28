// SCR-049 정산 지급의 쓰기들이 함께 쓰는 상태: 알림과 보내는 중. 보내는 중은 화면에 하나라, 한 쓰기가 나가 있으면 다른 쓰기도 나가지 않는다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSendOnce } from '@/shared/api/send-once';
import { payoutsChanged } from './payout-queries';

export interface PayoutNotice {
  tone: 'ok' | 'bad';
  text: string;
}

/** 지급 멱등 키. 겹칠 수 있는 대체값(시각·Math.random)을 쓰지 않는다: 키가 겹치면 다른 지급 요청이 앞 요청의 답을 받는다 */
export const newKey = (): string => crypto.randomUUID();

export function usePayoutDesk() {
  const client = useQueryClient();
  const [notice, setNotice] = useState<PayoutNotice | null>(null);
  const [busy, setBusy] = useState(false);
  const sendOnce = useSendOnce();
  const load = () => payoutsChanged(client);

  return {
    client,
    notice,
    setNotice,
    busy,
    setBusy,
    load,
    sendOnce,
  };
}

export type PayoutDesk = ReturnType<typeof usePayoutDesk>;
