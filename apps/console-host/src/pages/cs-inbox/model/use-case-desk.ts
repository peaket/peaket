// SCR-045 건 하나를 처리하는 자리의 공통 상태: 알림, '먼저 고친 건' 표시, 다시 읽기. 패널들은 이것으로 결과를 알리고 화면을 새 값으로 바꾼다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { OUTCOME_UNKNOWN_TEXT, isOutcomeUnknown } from '@/shared/api/write-outcome';
import { caseChanged, caseListChanged } from './case-queries';

export const ops = () => import('@peaket/api-client/endpoints/ops');

export interface DeskNotice {
  tone: 'ok' | 'bad';
  text: string;
  /** 이어서 할 일이 있는 화면 */
  link?: { to: string; label: string };
}

/** onReload: 앞 판의 것이라 상세를 다시 읽을 때 함께 지울 것(메모 오류) */
export function useCaseDesk(caseId: string, onReload: () => void) {
  const client = useQueryClient();
  const [notice, setNotice] = useState<DeskNotice | null>(null);
  const [stale, setStale] = useState(false);

  /** 상세를 다시 읽는다. '먼저 고친 건' 안내는 앞 판의 것이라 지운다 */
  const loadDetail = async () => {
    setStale(false);
    onReload();
    await caseChanged(client, caseId);
  };
  const loadList = () => caseListChanged(client);

  return {
    client,
    notice,
    setNotice,
    stale,
    setStale,
    loadDetail,
    loadList,
    /** 쓰기의 실패를 알린다. 까닭 없이 답만 듣지 못했으면 하지 못했다고 적지 않고 지금 상태를 다시 읽는다 */
    tellWriteFailure: async (e: unknown, mapped: { kind: string; text: string }) => {
      const isUnheard = mapped.kind === 'other' && isOutcomeUnknown(e);
      setNotice({ tone: 'bad', text: isUnheard ? OUTCOME_UNKNOWN_TEXT : mapped.text });
      if (isUnheard) await loadDetail();
    },
  };
}

export type CaseDesk = ReturnType<typeof useCaseDesk>;
