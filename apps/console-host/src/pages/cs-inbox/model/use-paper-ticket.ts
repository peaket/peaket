// SCR-045 종이 표 찾기와 접수(getOpsPaperTicket·createOpsPaperTicketPostponementRefund·createOpsPaperTicketCompensationClaim, ADR-0691).
// 서버가 같은 접수를 한 번만 처리하므로, 답을 듣지 못했으면 그대로 다시 눌러도 된다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { PaperTicketClaimView } from '@peaket/api-client/model';
import { caseListChanged } from './case-queries';
import { type PaperClaim, paperProblemText, receiptOf, ticketIdOf } from './paper-ticket';
import { type DeskNotice, ops } from './use-case-desk';

const UNHEARD_TEXT = '답을 받지 못했습니다. 다시 눌러도 두 번 처리되지 않습니다.';

export function usePaperTicket() {
  const client = useQueryClient();
  const [ticketId, setTicketId] = useState('');
  const [found, setFound] = useState<{ ticketId: string; ticket: PaperTicketClaimView } | null>(null);
  const [receipt, setReceipt] = useState({ amount: '', paidAt: '' });
  const [notice, setNotice] = useState<DeskNotice | null>(null);
  const [isBusy, setBusy] = useState(false);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setNotice(null);
    try {
      await work();
    } catch (e) {
      setNotice({ tone: 'bad', text: paperProblemText(e) ?? UNHEARD_TEXT });
    } finally {
      setBusy(false);
    }
  };

  const look = () => {
    const id = ticketIdOf(ticketId);
    if (id === null) return setNotice({ tone: 'bad', text: '종이에 적힌 표 번호를 그대로 적어 주세요' });
    void run(async () => {
      setFound(null);
      const { getOpsPaperTicket } = await ops();
      setFound({ ticketId: id, ticket: (await getOpsPaperTicket(id)).data });
    });
  };

  const claim = (kind: PaperClaim) => {
    if (!found) return;
    const body = receiptOf(receipt);
    if (body === null) return setNotice({ tone: 'bad', text: '카드 영수증의 금액과 결제 시각을 적어 주세요' });
    void run(async () => {
      const { createOpsPaperTicketCompensationClaim, createOpsPaperTicketPostponementRefund, getOpsPaperTicket } = await ops();
      if (kind === 'POSTPONEMENT_REFUND') {
        const { data } = await createOpsPaperTicketPostponementRefund(found.ticketId, { receipt: body });
        setFound({ ...found, ticket: data });
        setNotice({ tone: 'ok', text: '표를 무효로 하고 산 카드로 돌려주기 시작했습니다. 카드사에 따라 며칠 걸릴 수 있습니다.' });
        return;
      }
      await createOpsPaperTicketCompensationClaim(found.ticketId, { receipt: body });
      setFound({ ...found, ticket: (await getOpsPaperTicket(found.ticketId)).data });
      setNotice({ tone: 'ok', text: '배상을 접수하고 배상 대기 건을 열었습니다. 다른 CS 책임자가 계좌를 넣으면 보냅니다.' });
      await caseListChanged(client);
    });
  };

  return { ticketId, setTicketId, ticket: found?.ticket ?? null, receipt, setReceipt, notice, isBusy, look, claim };
}
