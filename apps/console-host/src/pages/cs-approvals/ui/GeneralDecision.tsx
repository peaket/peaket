// SCR-046 전용 판단 판이 없는 종류(시스템 잘못 환불·재량 면제·양도 회수·미성년자 계약 취소·지급 묶음·commander 역할 변경)의 카드와 승인·반려·철회(transfer-refund §7.2).
import { useState } from 'react';
import { generalFailureOf } from '../model/decision-failure';
import { approveBlockedWhy, approveButtonText, approveHint, approvedText, canAct, isClosed, type Actor, type ApprovalView } from '../model/live';
import type { ApprovalDesk } from '../model/use-approval-desk';
import { ApprovalReauth } from './ApprovalReauth';
import { ApprovalCard } from './cards';

export interface GeneralDecisionProps {
  view: ApprovalView;
  actor: Actor | null;
  desk: ApprovalDesk;
}

const REASON_MAX = 2000;

export function GeneralDecision({ view, actor, desk }: GeneralDecisionProps) {
  const [reason, setReason] = useState('');
  const { busy } = desk;
  const permissions = actor ? canAct(view, actor) : { approve: false, reject: false, withdraw: false };
  const blockedWhy = approveBlockedWhy(view, actor, Date.now());
  const canApprove = permissions.approve && blockedWhy === null;

  const approve = (reauthToken?: string) => {
    if (!canApprove) return;
    void desk.approve({ body: reason.trim() ? { reason: reason.slice(0, 1000) } : {}, doneText: approvedText, failureOf: generalFailureOf }, reauthToken);
  };

  const reject = async () => {
    if (busy || !permissions.reject) return;
    if (!reason.trim()) {
      desk.refuse('반려 사유를 적어 주세요');
      return;
    }
    await desk.reject({ body: { reason: reason.slice(0, REASON_MAX) }, doneText: '반려했습니다', failureOf: generalFailureOf });
  };

  const withdraw = async () => {
    if (!permissions.withdraw) return;
    await desk.withdraw(reason);
  };

  return (
    <>
      <ApprovalCard view={view} />
      {isClosed(view.status) ? null : (
        <div className="cs-approval-actions">
          {permissions.reject || permissions.withdraw ? (
            <label className="field">
              <span className="label">{permissions.withdraw ? '철회 사유' : '판단 이유'}</span>
              <textarea className="textarea" maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value.slice(0, REASON_MAX))} aria-describedby="ap-reason-hint" />
              <span className="hint" id="ap-reason-hint">
                {permissions.withdraw ? '철회하려면 사유를 적어 주세요.' : '반려하려면 꼭 적어 주세요. 승인할 때는 적지 않아도 됩니다.'}
              </span>
            </label>
          ) : null}
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn btn-primary" type="button" disabled={busy || !canApprove} aria-describedby="ap-act-why" onClick={() => approve()}>
              {approveButtonText(view)}
            </button>
            {permissions.reject ? (
              <button className="btn btn-outline" type="button" disabled={busy} onClick={() => void reject()}>
                반려
              </button>
            ) : null}
            {permissions.withdraw ? (
              <button className="btn btn-outline" type="button" disabled={busy} onClick={() => void withdraw()}>
                요청 철회
              </button>
            ) : null}
          </div>
          <p id="ap-act-why" className="t-xs muted">
            {blockedWhy ?? approveHint(view)}
          </p>
        </div>
      )}
      <ApprovalReauth desk={desk} kind={view.kind} onDone={approve} />
    </>
  );
}
