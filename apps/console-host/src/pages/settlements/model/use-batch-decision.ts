// SCR-049 고른 지급 묶음의 승인(commander, 재인증 뒤)과 반려(사유 필수). 반려의 실패는 반려 창 안에, 승인의 실패는 화면 알림에 적는다.
import { useState } from 'react';
import { approvalIfMatch } from '@/shared/api/approvals-query';
import { mayHaveChanged, writeProblemText } from './payout-problem';
import type { ApprovalRow } from './settlement-payout';
import type { PayoutDesk } from './use-payout-desk';

export function useBatchDecision({ desk, selectedApproval, approve }: { desk: PayoutDesk; selectedApproval: ApprovalRow | undefined; approve: boolean }) {
  const { busy, setBusy, setNotice, load } = desk;
  const [reauthOpen, setReauthOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectProblem, setRejectProblem] = useState<string | null>(null);

  const approveBatch = async (token: string) => {
    if (!selectedApproval || !approve || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const ops = await import('@peaket/api-client/endpoints/ops');
      await ops.createOpsApprovalRequestApproval(selectedApproval.approvalId, {}, { headers: { ...approvalIfMatch(selectedApproval.version), 'x-reauth-token': token } });
      setReauthOpen(false);
      setNotice({ tone: 'ok', text: '지급 묶음을 승인하고 결제사에 지급을 요청했습니다.' });
      await load();
    } catch (e) {
      setReauthOpen(false);
      setNotice({ tone: 'bad', text: writeProblemText(e) });
      // 실행이 실패하면 서버의 승인 업무도 '실패'로 바뀐다. 어떤 실패든 지금 상태를 다시 읽는다
      await load();
    } finally {
      setBusy(false);
    }
  };

  const rejectBatch = async () => {
    if (!selectedApproval || !approve || rejectReason.trim() === '' || busy) return;
    setBusy(true);
    setNotice(null);
    setRejectProblem(null);
    try {
      const ops = await import('@peaket/api-client/endpoints/ops');
      await ops.createOpsApprovalRequestRejection(selectedApproval.approvalId, { reason: rejectReason.trim() }, { headers: approvalIfMatch(selectedApproval.version) });
      setRejectOpen(false);
      setRejectReason('');
      setNotice({ tone: 'ok', text: '지급 묶음을 반려했습니다. 정산서는 다시 확정되어 다음 묶음에 들어갑니다.' });
      await load();
    } catch (e) {
      setRejectProblem(writeProblemText(e));
      if (mayHaveChanged(e)) await load();
    } finally {
      setBusy(false);
    }
  };

  return {
    reauthOpen,
    openReauth: () => setReauthOpen(true),
    closeReauth: () => setReauthOpen(false),
    approveBatch,
    rejectOpen,
    openReject: () => {
      setRejectProblem(null);
      setRejectOpen(true);
    },
    closeReject: () => setRejectOpen(false),
    rejectReason,
    setRejectReason,
    rejectProblem,
    rejectBatch,
  };
}

export type BatchDecision = ReturnType<typeof useBatchDecision>;
