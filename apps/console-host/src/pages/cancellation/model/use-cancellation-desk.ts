// SCR-047 화면 하나가 함께 쓰는 쓰기 상태: 알림, 보내는 중, 다시 읽기. 요청을 바꿔도 이어져야 하므로 화면이 들고 있다
// (보내는 도중 다른 요청에 다녀와도 같은 확정·일시정지를 또 보내지 못하게 하고, 늦은 답도 알린다).
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { OUTCOME_UNKNOWN_TEXT, isOutcomeUnknown } from '@/shared/api/write-outcome';
import { cancellationChanged, cancellationListChanged } from './cancellation-queries';
import { errorOf } from './live';
import type { CancellationRead } from './use-cancellation-read';

export interface DeskNotice {
  tone: 'ok' | 'bad';
  text: string;
}
export type Decision = 'judge' | 'reject' | 'approve' | 'final-reject';
export type JobAction = 'pause' | 'resume';

export function useCancellationDesk(requestId: string, { isPicking, refetchList, refetchDetail }: CancellationRead) {
  const [notice, setNotice] = useState<DeskNotice | null>(null);
  const [busy, setBusy] = useState<Decision | null>(null);
  const [actionBusy, setActionBusy] = useState<JobAction | null>(null);
  const [refreshCount, setRefreshCount] = useState(0);

  const client = useQueryClient();
  const openId = useRef(requestId);
  openId.current = requestId;

  /** 보낸 요청의 지금 상태를 다시 읽는다. 읽지 못했으면 false다 */
  const refresh = async (): Promise<boolean> => {
    if (isPicking) return (await refetchList()).isSuccess;
    void cancellationListChanged(client);
    // 답을 기다리는 사이 다른 요청으로 옮겨 갔다. 그 요청을 다시 읽으면 쓰던 글이 지워진다
    if (openId.current !== requestId) {
      await cancellationChanged(client, requestId);
      return true;
    }
    const { data, isSuccess } = await refetchDetail();
    if (isSuccess && data) setRefreshCount((n) => n + 1);
    return isSuccess;
  };

  /** 쓰기의 실패를 사람의 글로 바꾼다. 까닭 없이 답만 듣지 못했으면 처리됐는지 모른다고 적고 지금 상태를 다시 읽는다(쓰던 글은 지우지 않는다) */
  const writeProblemOf = async (e: unknown): Promise<string> => {
    const { kind, text } = errorOf(e as never);
    if (kind !== 'other' || !isOutcomeUnknown(e)) return text;
    void cancellationListChanged(client);
    await refetchDetail();
    return OUTCOME_UNKNOWN_TEXT;
  };

  return {
    notice,
    setNotice,
    /** 판정·반려·확정을 보내는 중 */
    busy,
    setBusy,
    /** 일시정지·재개를 보내는 중. 판정·확정과는 따로 잠근다 */
    actionBusy,
    setActionBusy,
    /** 다시 읽은 횟수. 바뀔 때마다 판정 칸을 받은 값으로 새로 채운다 */
    refreshCount,
    refresh,
    refreshAfter: async (done: string) => {
      setNotice({ tone: 'ok', text: done });
      if (!(await refresh())) setNotice({ tone: 'bad', text: `${done} 바뀐 상태를 다시 읽지 못했습니다. 새로 고침으로 확인해 주세요.` });
    },
    writeProblemOf,
    tellWriteProblem: async (e: unknown) => setNotice({ tone: 'bad', text: await writeProblemOf(e) }),
  };
}

export type CancellationDesk = ReturnType<typeof useCancellationDesk>;
