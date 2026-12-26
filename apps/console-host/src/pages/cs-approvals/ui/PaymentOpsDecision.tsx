// SCR-046 운영 결제 도구(환불 재전송·원장 정리)의 카드와 판단(ADR-0477 결정 6). 요청자가 아닌 commander만 승인·반려하고, 요청을 거두는 길은 없다.
import { useState } from 'react';
import { paymentOpsFailureOf } from '../model/decision-failure';
import type { Actor, ApprovalView } from '../model/live';
import { paymentOpsActionsOf } from '../model/payment-tools';
import type { ApprovalDesk } from '../model/use-approval-desk';
import { ApprovalReauth } from './ApprovalReauth';
import { PaymentOpsCard } from './PaymentOpsCard';

export interface PaymentOpsDecisionProps {
  view: ApprovalView;
  actor: Actor | null;
  desk: ApprovalDesk;
}

const REASON_MAX = 2000;

export function PaymentOpsDecision({ view, actor, desk }: PaymentOpsDecisionProps) {
  const [reason, setReason] = useState('');
  const { busy } = desk;
  const actions = paymentOpsActionsOf(view, actor);

  const approve = (reauthToken?: string) => {
    if (!actions.approve) return;
    void desk.approve(
      {
        body: reason.trim() ? { reason: reason.slice(0, 1000) } : {},
        doneText: (updated) => (updated?.status === 'FAILED' ? '승인했지만 실행에 실패했습니다. 결과 코드를 확인하고 원인이 고쳐졌으면 다시 승인해 주세요.' : '승인했습니다'),
        failureOf: paymentOpsFailureOf,
      },
      reauthToken,
    );
  };

  const reject = async () => {
    if (busy || !actions.reject) return;
    if (!reason.trim()) {
      desk.refuse('반려 사유를 적어 주세요');
      return;
    }
    await desk.reject({ body: { reason: reason.trim().slice(0, REASON_MAX) }, doneText: '반려했습니다', failureOf: paymentOpsFailureOf });
  };

  return (
    <>
      <PaymentOpsCard view={view} />
      <label>
        반려 사유
        <textarea maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value.slice(0, REASON_MAX))} />
      </label>
      <button type="button" disabled={busy || !actions.approve} aria-describedby="po-approve-why" onClick={() => approve()}>
        승인
      </button>
      <button type="button" disabled={busy || !actions.reject} onClick={() => void reject()}>
        반려
      </button>
      {view.status === 'FAILED' ? (
        <p role="status">실행에 실패했습니다. 결과 코드를 확인한 뒤 원인이 고쳐졌으면 다시 승인하면 같은 승인으로 다시 실행합니다.</p>
      ) : null}
      {view.status === 'EXECUTING' ? <p role="status">실행 중입니다. 다시 승인하면 실행 결과만 다시 확인합니다.</p> : null}
      {view.status === 'DONE' ? <p role="status">이미 처리된 승인입니다. 다시 승인할 수 없습니다.</p> : null}
      <p id="po-approve-why" className="t-xs muted">
        승인하면 재인증 창이 열립니다. 반려는 사유를 적어야 합니다.
      </p>
      <ApprovalReauth desk={desk} kind={view.kind} onDone={approve} />
    </>
  );
}
