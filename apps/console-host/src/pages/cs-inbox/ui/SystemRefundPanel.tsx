// SCR-045 결제 뒤 미발권·닫힌 주문에 과금 건의 [다시 발권]과 [시스템 잘못 환불](F-06-3, PRF-175). 무엇을 보일지는 systemRefundPanelOf가 정한다.
import { useState } from 'react';
import { approvalsChanged } from '@/shared/api/approvals-query';
import { errorOf, type SystemRefundPanel as SystemRefundView } from '../model/live';
import { type CaseDesk, ops } from '../model/use-case-desk';

export function SystemRefundPanel({ caseId, refund, desk }: { caseId: string; refund: SystemRefundView; desk: CaseDesk }) {
  const { client, setNotice, loadDetail, loadList, tellWriteFailure } = desk;
  const [isOpen, setOpen] = useState(false);
  const [refundReason, setRefundReason] = useState('');
  const [isRefunding, setRefunding] = useState(false);
  const [isReissuing, setReissuing] = useState(false);

  /** cs_lead 1인 승인 업무를 만들고 상세·목록을 다시 읽는다 */
  const requestSystemRefund = async () => {
    const reason = refundReason.trim();
    if (reason === '') {
      setNotice({ tone: 'bad', text: '환불 사유를 적어 주세요' });
      return;
    }
    setRefunding(true);
    setNotice(null);
    try {
      const { createOpsCaseSystemRefund } = await ops();
      const r = await createOpsCaseSystemRefund(caseId, { reason });
      setOpen(false);
      setRefundReason('');
      setNotice({ tone: 'ok', text: '시스템 잘못 환불 승인 업무를 만들었습니다. 다른 CS 책임자(cs_lead) 1명이 승인해야 환불됩니다.', link: { to: r.data.approvalId ? `/cs/approvals/${r.data.approvalId}` : '/cs/approvals', label: '승인 업무 열기' } });
      void approvalsChanged(client);
      await loadDetail();
      await loadList();
    } catch (e) {
      // 거절 글은 시스템 잘못 환불 맥락의 글이다(ADR-0423 결정 5: 해결된 건·남은 금액 없음·종류 아님·대상 주문 없음·cs_lead 전용)
      await tellWriteFailure(e, errorOf(e as never, 'system-refund'));
    } finally {
      setRefunding(false);
    }
  };

  /** purchase 발권 큐의 다음 시도를 당기고 상세를 다시 읽는다(F-06-3 T3) */
  const requestTicketReissue = async () => {
    setReissuing(true);
    setNotice(null);
    try {
      const { createOpsCaseTicketReissue } = await ops();
      await createOpsCaseTicketReissue(caseId);
      setNotice({ tone: 'ok', text: '다시 발권을 요청했습니다. 발권이 끝나면 이 건을 해결로 닫아 주세요.' });
      await loadDetail();
      await loadList();
    } catch (e) {
      await tellWriteFailure(e, errorOf(e as never));
    } finally {
      setReissuing(false);
    }
  };

  return (
    <section aria-labelledby="h-system-refund" className="col" style={{ gap: 8 }}>
      <h3 className="t-sm fw-b" id="h-system-refund">
        {refund.heading}
      </h3>
      <p className="t-sm muted">{refund.guide}</p>
      {refund.leadOnlyNote ? (
        <p className="t-sm muted" role="note">
          {refund.leadOnlyNote}
        </p>
      ) : null}
      {!isOpen || !refund.canRefund ? (
        <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }} hidden={!refund.canReissue && !refund.canRefund}>
          {refund.canReissue ? (
            <button className="btn btn-outline" type="button" disabled={isReissuing} onClick={() => void requestTicketReissue()}>
              다시 발권
            </button>
          ) : null}
          {refund.canRefund ? (
            <button className="btn btn-primary" type="button" disabled={isRefunding} onClick={() => setOpen(true)}>
              시스템 잘못 환불
            </button>
          ) : null}
        </div>
      ) : (
        <div className="col" style={{ gap: 8 }}>
          <label className="field">
            <span className="label">환불 사유(필수, 2,000자까지)</span>
            <textarea className="textarea" rows={3} maxLength={2000} value={refundReason} onChange={(e) => setRefundReason(e.target.value)} autoComplete="off" />
          </label>
          <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
            <button className="btn btn-outline" type="button" disabled={isRefunding} onClick={() => setOpen(false)}>
              취소
            </button>
            <button className="btn btn-primary" type="button" disabled={isRefunding || refundReason.trim() === ''} onClick={() => void requestSystemRefund()}>
              환불 요청
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
