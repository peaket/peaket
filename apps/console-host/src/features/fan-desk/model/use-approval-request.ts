// SCR-066 [승인 업무 만들기] 보내기. 답을 듣지 못한 요청을 같은 내용으로 다시 보내면 처음 키를 써서 업무가 둘 생기지 않는다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { approvalsChanged } from '@/shared/api/approvals-query';
import { useSendOnce } from '@/shared/api/send-once';
import { isOutcomeUnknown } from '@/shared/api/write-outcome';
import { requestProblemText, type ApprovalRequestBody } from './approval-request';
import { problemOf } from './fans';

const UNKNOWN_TEXT = '서버의 답을 받지 못해 만들어졌는지 알 수 없습니다. 내용을 바꾸지 않고 다시 누르면 업무가 두 개 생기지 않습니다.';

export function useApprovalRequest() {
  const client = useQueryClient();
  const sendOnce = useSendOnce();
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);

  /** 만들지 못했으면 까닭을 error에 두고, 금액이 바뀐 것이면 true를 돌려준다 */
  const send = async (body: ApprovalRequestBody): Promise<{ isBasisStale: boolean }> => {
    setBusy(true);
    setError(null);
    try {
      const { createOpsApprovalRequest } = await import('@peaket/api-client/endpoints/ops');
      const out = await sendOnce(body, (key) => createOpsApprovalRequest(body, { headers: { 'Idempotency-Key': key } }));
      void approvalsChanged(client);
      setCreatedId(out.data.approvalId ?? null);
      return { isBasisStale: false };
    } catch (e) {
      const { type } = problemOf(e);
      setError(isOutcomeUnknown(e) ? UNKNOWN_TEXT : requestProblemText(type));
      return { isBasisStale: type === 'approval-refund-amount-mismatch' };
    } finally {
      setBusy(false);
    }
  };

  return { send, isBusy, error, setError, createdId };
}
