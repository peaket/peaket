// SCR-070 화면 위 안내와 '처리 중'. 사건 만들기와 게시물 등록은 '처리 중' 하나를 함께 써 겹쳐 보내지 않는다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { failureOf } from '@/shared/api/ops-read';
import { useSendOnce } from '@/shared/api/send-once';
import { OUTCOME_UNKNOWN_TEXT } from '@/shared/api/write-outcome';
import { investigationsChanged } from './investigation-queries';
import { investigationsProblem } from './investigations';

export const investigations = () => import('@peaket/api-client/endpoints/investigations');

export function useInvestigationDesk() {
  const client = useQueryClient();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const sendOnce = useSendOnce();
  const load = () => investigationsChanged(client);

  /** 쓰기의 실패를 알린다. 답을 듣지 못했으면 처리됐는지 모른다고 적고 지금 상태를 다시 읽는다 */
  const tellWriteProblem = async (e: unknown) => {
    const isUnheard = failureOf(e).status === 0;
    setMessage(isUnheard ? OUTCOME_UNKNOWN_TEXT : investigationsProblem(e).message);
    if (isUnheard) await load();
  };

  return { message, setMessage, busy, setBusy, load, sendOnce, tellWriteProblem };
}

export type InvestigationDesk = ReturnType<typeof useInvestigationDesk>;
