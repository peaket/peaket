// 화면의 쓰기를 한 번에 하나씩 보낸다. 실패하면 까닭을 돌려주어, 누른 곳이 그 자리 옆에 보이고 적은 글을 남기게 한다.
import { useState } from 'react';
import { failureOf } from './ops-read';
import { useSendOnce, type SendOnce } from './send-once';
import { OUTCOME_UNKNOWN_TEXT } from './write-outcome';

export type WriteResult<T> = { isDone: true; value: T } | { isDone: false; message: string; type?: string };

export interface WriteDeskOptions {
  /** 답을 듣지 못해 처리됐는지 모를 때 지금 상태를 다시 읽는다 */
  reload: () => Promise<unknown>;
  /** 서버가 거절한 까닭의 글 */
  problemOf: (error: unknown) => string;
}

export function useWriteDesk({ reload, problemOf }: WriteDeskOptions) {
  const [isBusy, setBusy] = useState(false);
  const sendOnce = useSendOnce();

  const run = async <T>(work: (send: SendOnce) => Promise<T>): Promise<WriteResult<T>> => {
    if (isBusy) return { isDone: false, message: '앞의 일을 처리하고 있습니다. 끝난 뒤 다시 눌러 주세요' };
    setBusy(true);
    try {
      return { isDone: true, value: await work(sendOnce) };
    } catch (e) {
      const { status, type } = failureOf(e);
      // 0은 답을 받지 못한 것이고, 503 말고 5xx는 처리하다 멈춘 것이라 됐는지 알 수 없다
      const isRefused = status === 503 || (status >= 400 && status < 500);
      if (isRefused) return { isDone: false, message: problemOf(e), ...(type ? { type } : {}) };
      await reload();
      return { isDone: false, message: OUTCOME_UNKNOWN_TEXT };
    } finally {
      setBusy(false);
    }
  };

  return { isBusy, run };
}

export type WriteDesk = ReturnType<typeof useWriteDesk>;
