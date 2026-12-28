// SCR-048 화면 하나가 함께 쓰는 쓰기 상태: 알림, 보내는 중, 다시 읽기. 공연을 바꿔도 이어져야 하므로 화면이 들고 있다
// (보내는 도중 다른 공연을 열어도 답이 올 때까지 잠그고, 늦은 답도 알린다).
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { failureOf } from '@/shared/api/ops-read';
import { OUTCOME_UNKNOWN_TEXT, isOutcomeUnknown } from '@/shared/api/write-outcome';
import { saleReviewChanged } from './sale-review-queries';

export const ops = () => import('@peaket/api-client/endpoints/ops');

export interface DeskNotice {
  tone: 'ok' | 'bad';
  text: string;
}

export function useReviewDesk({ productionId, eventIds, write }: { productionId: string; eventIds: readonly string[]; write: boolean }) {
  const client = useQueryClient();
  const [notice, setNotice] = useState<DeskNotice | null>(null);
  const [busy, setBusy] = useState(false);
  const [isWriteForbidden, setIsWriteForbidden] = useState(false);
  const load = () => saleReviewChanged(client, productionId, eventIds);

  return {
    notice,
    setNotice,
    busy,
    setBusy,
    /** 이 역할이 쓸 수 있는가 */
    write,
    isWriteForbidden,
    forbidWrite: () => setIsWriteForbidden(true),
    load,
    /** 쓰기의 답을 듣지 못했으면 지금 상태를 다시 읽고, 처리됐는지 모른다는 글을 준다. 답을 들었으면 null이다 */
    unheardTextOf: async (e: unknown): Promise<string | null> => {
      if (failureOf(e).status !== 0 || !isOutcomeUnknown(e)) return null;
      await load();
      return OUTCOME_UNKNOWN_TEXT;
    },
  };
}

export type ReviewDesk = ReturnType<typeof useReviewDesk>;
