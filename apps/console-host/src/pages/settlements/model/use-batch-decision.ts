// SCR-049 고른 지급 묶음의 승인(commander, 재인증 뒤)과 반려(사유 필수).
import { useState } from 'react';
import { ApiError } from '@peaket/api-client';
import { approvalIfMatch } from '@/shared/api/approvals-query';
import type { ApprovalRow } from './settlement-payout';
import type { PayoutDesk } from './use-payout-desk';

export function useBatchDecision({ desk, selectedApproval, approve }: { desk: PayoutDesk; selectedApproval: ApprovalRow | undefined; approve: boolean }) {
  const { busy, setBusy, setNotice, load, tellWriteProblem } = desk;
  const [reauthOpen, setReauthOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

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
      await tellWriteProblem(e);
      if (e instanceof ApiError && e.status === 409) await load();
    } finally {
      setBusy(false);
    }
  };

  const rejectBatch = async () => {
    if (!selectedApproval || !approve || rejectReason.trim() === '' || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const ops = await import('@peaket/api-client/endpoints/ops');
      await ops.createOpsApprovalRequestRejection(selectedApproval.approvalId, { reason: rejectReason.trim() }, { headers: approvalIfMatch(selectedApproval.version) });
      setRejectOpen(false);
      setRejectReason('');
      setNotice({ tone: 'ok', text: '지급 묶음을 반려했습니다. 정산서는 다시 확정되어 다음 묶음에 들어갑니다.' });
      await load();
    } catch (e) {
      await tellWriteProblem(e);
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
    openReject: () => setRejectOpen(true),
    closeReject: () => setRejectOpen(false),
    rejectReason,
    setRejectReason,
    rejectBatch,
  };
}

export type BatchDecision = ReturnType<typeof useBatchDecision>;
