// SCR-046 계약 조건 변경(CONTRACT_TERMS_CHANGE)의 카드와 판단(F-07-2 AC-07·AC-08). 현재 값↔바꿀 값을 보이고, 요청자가 아닌 commander만 승인·반려한다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { promotersChanged } from '@/shared/api/promoters-query';
import { approvalBodyOf, cardActionsOf, decisionFailureOf, rejectionBodyOf, type CardActions } from '../model/contract-approval';
import { canAct, isClosed, type Actor, type ApprovalView } from '../model/live';
import type { ApprovalDesk } from '../model/use-approval-desk';
import { ApprovalReauth } from './ApprovalReauth';
import { ApprovalCard } from './cards';
import { ContractApprovalActions } from './ContractApprovalActions';

export interface ContractDecisionProps {
  view: ApprovalView;
  actor: Actor | null;
  desk: ApprovalDesk;
}

/** 서버 canApprove와 지금 세션 역할·요청자 본인을 함께 본다(AC-07) */
function contractActionsOf(view: ApprovalView, actor: Actor | null): CardActions {
  // 값을 읽지 못한 요청은 승인·반려하지 않는다(무엇을 바꾸는지 보이지 않으면 판정할 수 없다)
  if (!view.contractTerms) return { canApprove: false, canReject: false, reason: '계약 조건 값을 읽지 못해 승인할 수 없습니다. 목록을 새로 고친 뒤 다시 시도해 주세요.' };
  // 카드 모델은 세션 응답 모양(adminAccountId)을 보므로 Actor(accountId)를 옮겨 넘긴다(요청자 본인 판정, AC-07)
  return cardActionsOf(view, actor ? { adminAccountId: actor.accountId, role: actor.role } : null);
}

export function ContractDecision({ view, actor, desk }: ContractDecisionProps) {
  const client = useQueryClient();
  const [reason, setReason] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const { busy } = desk;
  const contractActions = contractActionsOf(view, actor);
  const canWithdraw = actor !== null && canAct(view, actor).withdraw;

  const approve = (reauthToken?: string) => {
    if (!contractActions.canApprove) return;
    void desk.approve(
      {
        body: approvalBodyOf(reason),
        doneText: () => '계약 조건 변경을 승인했습니다. 승인 뒤 판매 승인을 받는 공연부터 바뀐 값이 적용됩니다.',
        failureOf: decisionFailureOf,
        afterDone: async () => void promotersChanged(client),
      },
      reauthToken,
    );
  };

  const reject = async () => {
    if (busy || !contractActions.canReject) return;
    const body = rejectionBodyOf(rejectReason);
    if (!body) {
      desk.refuse('반려 사유를 1~1,000자로 적어 주세요');
      return;
    }
    await desk.reject({
      body,
      doneText: '계약 조건 변경을 반려했습니다. 지금 값은 그대로입니다.',
      failureOf: decisionFailureOf,
      afterDone: async () => {
        void promotersChanged(client);
        setRejectOpen(false);
        setRejectReason('');
      },
    });
  };

  const withdraw = async () => {
    if (!canWithdraw) return;
    await desk.withdraw(reason);
  };

  return (
    <>
      <ApprovalCard view={view} />
      {isClosed(view.status) || canWithdraw ? null : (
        <ContractApprovalActions
          actions={contractActions}
          busy={busy}
          reason={reason}
          onReason={setReason}
          rejectOpen={rejectOpen}
          rejectReason={rejectReason}
          onRejectReason={setRejectReason}
          onApprove={() => approve()}
          onToggleReject={() => setRejectOpen((v) => !v)}
          onReject={() => void reject()}
          rejectReady={rejectionBodyOf(rejectReason) !== undefined}
        />
      )}
      {canWithdraw ? (
        <div className="cs-approval-actions">
          <label className="field">
            <span className="label">철회 사유</span>
            <input className="input" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} />
            <span className="hint">철회하려면 사유를 적어 주세요.</span>
          </label>
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn btn-primary" type="button" disabled aria-describedby="contract-own-why">
              승인
            </button>
            <button className="btn btn-outline" type="button" onClick={() => void withdraw()} disabled={busy || !reason.trim()}>
              요청 철회
            </button>
          </div>
          <p id="contract-own-why" className="t-xs muted">
            요청한 분은 승인할 수 없습니다. 다른 commander가 승인합니다.
          </p>
        </div>
      ) : null}
      <ApprovalReauth desk={desk} kind={view.kind} onDone={approve} />
    </>
  );
}
