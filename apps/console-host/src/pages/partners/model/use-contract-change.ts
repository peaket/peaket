// SCR-065 계약 조건 변경 요청의 입력과 전송. 요청자가 아닌 commander가 승인해야 적용된다(2인).
// 탭을 오가도 쓰던 값을 지키려고 탭이 아니라 파트너 작업대가 든다.
import { useState } from 'react';
import { EMPTY_CONTRACT_CHANGE, contractChangeOf, contractProblemMessage, type ContractChangeDraft } from './contracts';
import { promoterChanged } from './promoter-queries';
import type { PromoterDesk } from './use-promoter-desk';

export function useContractChange(promoterId: string, desk: PromoterDesk) {
  const { client, setNotice, setBusy, sendOnce } = desk;
  const [isOpen, setOpen] = useState(false);
  const [draft, setDraft] = useState<ContractChangeDraft>(EMPTY_CONTRACT_CHANGE);

  const send = async () => {
    const checked = contractChangeOf(draft);
    if (!checked.ok) {
      setNotice({ tone: 'bad', text: checked.reason });
      return;
    }
    setBusy(true);
    try {
      const { createOpsPromoterContractTermChange } = await import('@peaket/api-client/endpoints/ops');
      await sendOnce(['contract-term-change', promoterId, checked.body], (key) => createOpsPromoterContractTermChange(promoterId, checked.body, { headers: { 'idempotency-key': key } }));
      setOpen(false);
      setDraft(EMPTY_CONTRACT_CHANGE);
      setNotice({ tone: 'ok', text: '변경 요청을 보냈습니다. 요청자가 아닌 commander가 승인해야 적용됩니다.' });
      await promoterChanged(client, promoterId);
    } catch (e) {
      setNotice({ tone: 'bad', text: contractProblemMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return {
    isOpen,
    toggle: () => setOpen((v) => !v),
    close: () => setOpen(false),
    draft,
    edit: (change: Partial<ContractChangeDraft>) => setDraft((prev) => ({ ...prev, ...change })),
    isBusy: desk.isBusy,
    send,
  };
}

export type ContractChange = ReturnType<typeof useContractChange>;
