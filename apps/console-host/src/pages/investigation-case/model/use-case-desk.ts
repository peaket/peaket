// SCR-071 사건 작업대의 공통 상태: 화면 위 안내와 '처리 중'. 쓰기들은 이것으로 결과를 알리고 화면을 새 값으로 바꾼다.
import { useState } from 'react';
import { failureOf } from '@/shared/api/ops-read';
import { useSendOnce } from '@/shared/api/send-once';
import { OUTCOME_UNKNOWN_TEXT } from '@/shared/api/write-outcome';
import { workbenchProblem } from './investigation-case';

export const investigations = () => import('@peaket/api-client/endpoints/investigations');

export function useCaseDesk(caseId: string, load: () => Promise<void>) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const sendOnce = useSendOnce();

  /** 쓰기의 실패를 알린다. 답을 듣지 못했으면 처리됐는지 모른다고 적고 지금 상태를 다시 읽는다 */
  const tellWriteProblem = async (e: unknown) => {
    const isUnheard = failureOf(e).status === 0;
    setMessage(isUnheard ? OUTCOME_UNKNOWN_TEXT : workbenchProblem(e));
    if (isUnheard) await load();
  };

  /** 쓰기 하나를 보내고 다시 읽는다. 처리 중에는 다른 단추를 막아 같은 요청이 두 번 나가지 않게 한다 */
  const act = async (work: () => Promise<void>, done = ''): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    try {
      await work();
      await load();
      setMessage(done);
      return true;
    } catch (e) {
      await tellWriteProblem(e);
      return false;
    } finally {
      setBusy(false);
    }
  };

  return { caseId, message, setMessage, busy, setBusy, load, sendOnce, tellWriteProblem, act };
}

export type CaseDesk = ReturnType<typeof useCaseDesk>;
