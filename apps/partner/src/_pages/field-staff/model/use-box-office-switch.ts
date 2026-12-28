'use client';
// SCR-037 매표소 판매 켜기·끄기(openapi putPartnerEventBoxOffice, ADR-0648). 켤 때만 먼저 묻는다.
// 답을 잃으면 다시 읽어 지금 값을 보고 말한다.
import { useState } from 'react';
import type { PartnerBoxOffice } from '@peaket/api-client/model';
import { useQueryClient } from '@tanstack/react-query';
import { useAdminGate } from '@/features/admin-only';
import { putPartnerBoxOffice } from '@/shared/api/partner-live';
import { isAnswerLost, isConflict } from '@/shared/api/problem';
import { boxOfficeQuery } from '@/shared/api/queries/events';
import { useSending } from '@/shared/lib/use-sending';
import { boxOfficeRefusalText, isOnsitePaymentMissing } from './box-office';

export interface BoxOfficeNotice {
  tone: 'ok' | 'bad';
  text: string;
}

const doneText = (enabled: boolean): string => (enabled ? '매표소 판매를 켰습니다' : '매표소 판매를 껐습니다');

export function useBoxOfficeSwitch(eventId: string) {
  const queryClient = useQueryClient();
  const { isMember, noteRefusal } = useAdminGate();
  const { isSending, send } = useSending();
  const [isAsking, setIsAsking] = useState(false);
  const [notice, setNotice] = useState<BoxOfficeNotice | null>(null);
  const query = boxOfficeQuery(eventId);

  /** 읽지 못하면 null이다 */
  async function reread(): Promise<PartnerBoxOffice | null> {
    try {
      return await queryClient.fetchQuery({ ...query, staleTime: 0 });
    } catch {
      return null;
    }
  }

  async function change(enabled: boolean): Promise<void> {
    setNotice(null);
    try {
      const changed = await putPartnerBoxOffice(eventId, enabled);
      // 앞서 나간 읽기가 늦게 와서 옛 값으로 덮지 않게 한다
      await queryClient.cancelQueries({ queryKey: query.queryKey });
      queryClient.setQueryData(query.queryKey, changed);
      setNotice({ tone: 'ok', text: doneText(enabled) });
    } catch (e) {
      setNotice(await explain(e, enabled));
    }
    setIsAsking(false);
  }

  async function explain(e: unknown, enabled: boolean): Promise<BoxOfficeNotice> {
    if (isAnswerLost(e) && !isOnsitePaymentMissing(e)) {
      const now = await reread();
      if (now === null) return { tone: 'bad', text: '바뀌었는지 확인하지 못했습니다. [새로 고침]을 눌러 지금 상태를 확인해 주세요.' };
      if (now.enabled === enabled) return { tone: 'ok', text: doneText(enabled) };
      return { tone: 'bad', text: '답을 받지 못했고, 아직 바뀌지 않았습니다. 다시 눌러 주세요.' };
    }
    noteRefusal(e);
    // 그사이 현장에서 매표소를 열었다. 지금 상태를 보여 준다
    if (isConflict(e)) await reread();
    return { tone: 'bad', text: boxOfficeRefusalText(e) };
  }

  return {
    isMember,
    isSending,
    isAsking,
    notice,
    /** 켜기는 먼저 묻고, 끄기는 바로 보낸다 */
    toggle: (enabled: boolean) => (enabled ? setIsAsking(true) : void send(() => change(false))),
    confirm: () => void send(() => change(true)),
    cancel: () => setIsAsking(false),
  };
}
