// SCR-046 승인 업무 하나를 처리하는 자리: 승인·반려·철회 보내기, 처리 중, 결과 알림, 재인증 대화상자(F-06-3 GAT-290·GAT-300).
// 무엇을 보내도 되는지(자격·사유·근거)와 본문은 종류마다의 판단 판(ui/*Decision.tsx)이 정한다. 보내는 곳은 여기 하나다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { approvalAnswered, approvalsChanged } from '@/shared/api/approvals-query';
import { failureOf } from '@/shared/api/ops-read';
import { OUTCOME_UNKNOWN_TEXT } from '@/shared/api/write-outcome';
import { generalFailureOf, type DecisionFailure } from './decision-failure';
import { approvalViewOf, ifMatchOf, type ApprovalView } from './live';

const ops = () => import('@peaket/api-client/endpoints/ops');

export interface DeskNotice {
  tone: 'ok' | 'bad';
  text: string;
}

export interface ApprovalPlan {
  body: { reason?: string };
  /** 서버가 준 새 상태로 정하는 성공 글 */
  doneText: (updated: ApprovalView | null) => string;
  failureOf: (e: unknown) => DecisionFailure;
  /** 성공을 알리기 전에 함께 다시 읽을 것 */
  afterDone?: () => Promise<void>;
}

export interface RejectionPlan {
  body: { reason: string };
  doneText: string;
  failureOf: (e: unknown) => DecisionFailure;
  afterDone?: () => Promise<void>;
}

export function useApprovalDesk(view: ApprovalView) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<DeskNotice | null>(null);
  const [reauthOpen, setReauthOpen] = useState(false);
  /** 읽은 판. 서버가 싣지 않으면 approvalViewOf가 1로 둔다 */
  const version = { 'If-Match': ifMatchOf(view.version) };

  /** 지금 상태를 다시 읽는다(상세와 목록, 셸의 승인 수) */
  const load = () => approvalsChanged(client);
  const tellFailure = async (e: unknown, toFailure: (e: unknown) => DecisionFailure) => {
    // 서버가 답하지 않았다(연결 끊김·시간 초과). 이미 처리했을 수 있다
    if (failureOf(e).status === 0) {
      setNotice({ tone: 'bad', text: OUTCOME_UNKNOWN_TEXT });
      await load();
      return;
    }
    const failure = toFailure(e);
    setNotice({ tone: 'bad', text: failure.text });
    if (failure.reload) await load();
  };

  const approve = async (plan: ApprovalPlan, reauthToken?: string) => {
    if (busy) return;
    // 모든 종류의 승인은 재인증 대화상자가 준 토큰으로만 보낸다(authz-matrix §6). 토큰이 없으면 대화상자를 먼저 연다
    if (!reauthToken) {
      setReauthOpen(true);
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const { createOpsApprovalRequestApproval } = await ops();
      // 생성 클라이언트가 모든 승인 경로에 If-Match(읽은 응답의 판)를 요구한다. 서버 계약 승인은 판을 보지 않지만
      // 화면은 다른 승인 종류와 같은 방식으로 ETag 판을 싣는다.
      const headers = {
        ...version,
        'X-Reauth-Token': reauthToken,
      };
      const out = await createOpsApprovalRequestApproval(view.approvalId, plan.body, { headers: headers as HeadersInit });
      approvalAnswered(client, view.approvalId, out.data);
      setReauthOpen(false);
      await plan.afterDone?.();
      const updated = approvalViewOf(out.data);
      setNotice({ tone: updated?.status === 'FAILED' ? 'bad' : 'ok', text: plan.doneText(updated) });
    } catch (e) {
      setReauthOpen(false);
      await tellFailure(e, plan.failureOf);
    } finally {
      setBusy(false);
    }
  };

  /** 반려는 어느 종류도 서버가 재인증을 요구하지 않는다(ApprovalRouter.reject는 토큰을 받지 않는다) */
  const reject = async (plan: RejectionPlan) => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const { createOpsApprovalRequestRejection } = await ops();
      await createOpsApprovalRequestRejection(view.approvalId, plan.body, { headers: version as HeadersInit });
      // 반려의 답에는 본문이 없다(openapi). 바뀐 상태를 다시 읽는다
      await load();
      await plan.afterDone?.();
      setNotice({ tone: 'ok', text: plan.doneText });
    } catch (e) {
      await tellFailure(e, plan.failureOf);
    } finally {
      setBusy(false);
    }
  };

  const withdraw = async (reason: string) => {
    if (busy) return;
    if (!reason.trim()) {
      setNotice({ tone: 'bad', text: '철회 사유를 적어 주세요' });
      return;
    }
    setBusy(true);
    try {
      const { createOpsApprovalRequestWithdrawal } = await ops();
      const out = await createOpsApprovalRequestWithdrawal(view.approvalId, { reason: reason.slice(0, 2000) }, { headers: version as HeadersInit });
      approvalAnswered(client, view.approvalId, out.data);
      setNotice({ tone: 'ok', text: '철회했습니다' });
    } catch (e) {
      await tellFailure(e, generalFailureOf);
    } finally {
      setBusy(false);
    }
  };

  return {
    busy,
    notice,
    /** 보내기 전에 막은 까닭을 알린다 */
    refuse: (text: string) => setNotice({ tone: 'bad', text }),
    reauthOpen,
    closeReauth: () => setReauthOpen(false),
    approve,
    reject,
    withdraw,
  };
}

export type ApprovalDesk = ReturnType<typeof useApprovalDesk>;
