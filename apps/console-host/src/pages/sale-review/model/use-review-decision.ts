// SCR-048 승인·반려(BAT-617, LCH-080): 확인 창과 반려 사유, 전송.
import { useState } from 'react';
import { linkageBody, saleReviewProblem, validateRejection, type SaleReviewDetail } from './sale-review';
import type { ApprovalDraft } from './use-approval-draft';
import { ops, type ReviewDesk } from './use-review-desk';

export type Decision = 'approve' | 'reject';

export function useReviewDecision({ detail, draft, staleIssue, desk }: { detail: SaleReviewDetail; draft: ApprovalDraft; staleIssue: string | null; desk: ReviewDesk }) {
  const { setNotice, busy, setBusy, write, load, tellUnknownOutcome, forbidWrite } = desk;
  const [confirm, setConfirm] = useState<Decision | null>(null);
  const [reason, setReason] = useState('');
  const rejectionIssue = staleIssue ?? validateRejection(reason);

  const run = async (kind: Decision) => {
    if (busy || !write) return;
    const issue = kind === 'approve' ? draft.approvalIssues[0] : rejectionIssue;
    if (issue) {
      setNotice({ tone: 'bad', text: issue });
      setConfirm(null);
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const { createOpsSaleReviewApproval, createOpsSaleReviewRejection } = await ops();
      if (kind === 'approve') await createOpsSaleReviewApproval(detail.productionId, linkageBody(detail, draft.resolved, draft.scales, draft.seatingChecked));
      else await createOpsSaleReviewRejection(detail.productionId, { reason: reason.trim() });
      setConfirm(null);
      setNotice({ tone: 'ok', text: kind === 'approve' ? '판매를 승인했습니다. 판매 열기와 대기열 사본은 서버가 잇습니다.' : '판매 승인을 반려했습니다. 사유가 파트너 화면에 보입니다.' });
      setReason('');
      await load();
    } catch (e) {
      setConfirm(null);
      if (await tellUnknownOutcome(e)) return;
      const problem = saleReviewProblem(e);
      setNotice({ tone: 'bad', text: problem.message });
      if (problem.kind === 'forbidden') forbidWrite();
      if (problem.reload) await load();
    } finally {
      setBusy(false);
    }
  };

  return {
    confirm,
    openConfirm: (kind: Decision) => {
      setNotice(null);
      setConfirm(kind);
    },
    closeConfirm: () => setConfirm(null),
    reason,
    setReason,
    rejectionIssue,
    run,
  };
}
