// SCR-048 승인·반려(BAT-617, LCH-080): 확인 창과 반려 사유, 전송.
import { useState } from 'react';
import { linkageBody, saleReviewProblem, validateRejection, type SaleReviewDetail } from './sale-review';
import type { ApprovalDraft } from './use-approval-draft';
import { ops, type ReviewDesk } from './use-review-desk';

export type Decision = 'approve' | 'reject';

export function useReviewDecision({ detail, draft, staleIssue, desk }: { detail: SaleReviewDetail; draft: ApprovalDraft; staleIssue: string | null; desk: ReviewDesk }) {
  const { setNotice, busy, setBusy, write, load, unheardTextOf, forbidWrite } = desk;
  const [confirm, setConfirm] = useState<Decision | null>(null);
  const [reason, setReason] = useState('');
  /** 창 안에 보일 까닭. 고쳐서 다시 보낼 수 있는 실패다 */
  const [problem, setProblem] = useState<string | null>(null);
  const rejectionIssue = staleIssue ?? validateRejection(reason);

  const run = async (kind: Decision) => {
    if (busy || !write) return;
    const issue = kind === 'approve' ? draft.approvalIssues[0] : rejectionIssue;
    setProblem(issue ?? null);
    if (issue) return;
    setBusy(true);
    setNotice(null);
    try {
      const { createOpsSaleReviewApproval, createOpsSaleReviewRejection } = await ops();
      if (kind === 'approve') await createOpsSaleReviewApproval(detail.productionId, linkageBody(detail, draft.resolved, draft.scales, draft.seatingChecked));
      else await createOpsSaleReviewRejection(detail.productionId, { reason: reason.trim() });
      setConfirm(null);
      setNotice({ tone: 'ok', text: kind === 'approve' ? '판매를 승인했습니다. 공개되고, 오픈 시각에 판매가 열립니다.' : '판매 승인을 반려했습니다. 사유가 파트너 화면에 보입니다.' });
      setReason('');
      await load();
    } catch (e) {
      const failure = saleReviewProblem(e);
      const unheard = await unheardTextOf(e);
      // 상태가 바뀌었거나 더 할 수 없는 실패면 창을 닫고 화면에 적는다. 그 밖에는 창과 적은 글을 남기고 창 안에 까닭을 보인다
      if (unheard === null && !failure.reload && failure.kind !== 'forbidden') {
        setProblem(failure.message);
        return;
      }
      setConfirm(null);
      setNotice({ tone: 'bad', text: unheard ?? failure.message });
      if (failure.kind === 'forbidden') forbidWrite();
      if (failure.reload) await load();
    } finally {
      setBusy(false);
    }
  };

  return {
    confirm,
    openConfirm: (kind: Decision) => {
      setNotice(null);
      setProblem(null);
      setConfirm(kind);
    },
    closeConfirm: () => setConfirm(null),
    reason,
    setReason,
    problem,
    run,
  };
}
