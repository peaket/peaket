// SCR-049 정산 지급의 쓰기들이 함께 쓰는 상태: 알림과 보내는 중. 보내는 중은 화면에 하나라, 한 쓰기가 나가 있으면 다른 쓰기도 나가지 않는다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSendOnce } from '@/shared/api/send-once';
import { OUTCOME_UNKNOWN_TEXT } from '@/shared/api/write-outcome';
import { payoutsChanged } from './payout-queries';
import { isUnheard, problemText } from './payout-problem';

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
    /** 쓰기의 실패를 알린다. 답을 듣지 못했으면 처리됐는지 모른다고 적고 지금 상태를 다시 읽는다 */
    tellWriteProblem: async (e: unknown) => {
      if (isUnheard(e)) {
        setNotice({ tone: 'bad', text: OUTCOME_UNKNOWN_TEXT });
        await load();
      } else {
        setNotice({ tone: 'bad', text: problemText(e) });
      }
    },
  };
}

export type PayoutDesk = ReturnType<typeof usePayoutDesk>;
