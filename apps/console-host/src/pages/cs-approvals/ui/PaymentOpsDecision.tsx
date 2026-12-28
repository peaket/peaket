// SCR-046 운영 결제 도구(환불 재전송·원장 정리)의 카드와 판단(ADR-0477 결정 6). 요청자가 아닌 commander만 승인·반려하고, 요청을 거두는 길은 없다.
import { useState } from 'react';
import { paymentOpsFailureOf } from '../model/decision-failure';
import { isClosed, type Actor, type ApprovalView } from '../model/live';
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

const APPROVE_TEXT: Record<string, string> = { FAILED: '다시 실행합니다', EXECUTING: '실행 결과를 다시 확인합니다' };

function whyOf(view: ApprovalView, actor: Actor | null, canApprove: boolean): string {
  if (view.status === 'FAILED' && canApprove) return '결과 코드를 확인해 원인을 고친 뒤 누르면, 같은 승인으로 다시 실행합니다.';
  if (view.status === 'EXECUTING' && canApprove) return '실행 중입니다. 누르면 새로 보내지 않고 실행 결과만 다시 확인합니다.';
  if (canApprove) return '승인하면 다시 인증하는 창이 열리고, 인증을 마치면 바로 실행됩니다.';
  if (actor !== null && view.requestedBy.adminAccountId === actor.accountId) return '요청한 분은 승인할 수 없습니다. 이 종류는 요청을 거둘 수 없으니, 잘못 올렸으면 다른 commander에게 반려를 부탁해 주세요.';
  return '요청하지 않은 commander만 승인하거나 반려합니다.';
}

export function PaymentOpsDecision({ view, actor, desk }: PaymentOpsDecisionProps) {
  const [reason, setReason] = useState('');
  const { busy } = desk;
  const actions = paymentOpsActionsOf(view, actor);

  const approve = (reauthToken?: string) => {
    if (!actions.approve) return;
    void desk.approve(
      {
        body: reason.trim() ? { reason: reason.slice(0, 1000) } : {},
        doneText: (updated) => (updated?.status === 'FAILED' ? '승인했지만 실행에 실패했습니다. 결과 코드를 확인하고 원인이 고쳐졌으면 다시 실행해 주세요.' : '승인했습니다'),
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
      {isClosed(view.status) ? null : (
        <div className="cs-approval-actions">
          {actions.approve || actions.reject ? (
            <label className="field">
              <span className="label">판단 이유</span>
              <textarea className="textarea" maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value.slice(0, REASON_MAX))} aria-describedby="po-reason-hint" />
              <span className="hint" id="po-reason-hint">
                {actions.reject ? '반려하려면 꼭 적어 주세요. 승인할 때는 적지 않아도 됩니다.' : '적지 않아도 됩니다.'}
              </span>
            </label>
          ) : null}
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn btn-primary" type="button" disabled={busy || !actions.approve} aria-describedby="po-approve-why" onClick={() => approve()}>
              {APPROVE_TEXT[view.status] ?? '승인'}
            </button>
            {actions.reject ? (
              <button className="btn btn-outline" type="button" disabled={busy} onClick={() => void reject()}>
                반려
              </button>
            ) : null}
          </div>
          <p id="po-approve-why" className="t-xs muted">
            {whyOf(view, actor, actions.approve)}
          </p>
        </div>
      )}
      <ApprovalReauth desk={desk} kind={view.kind} onDone={approve} />
    </>
  );
}
