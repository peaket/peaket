// SCR-046 전용 판단 판이 없는 종류(시스템 잘못 환불·재량 면제·양도 회수·미성년자 계약 취소·지급 묶음 등)의 카드와 승인·반려·철회(transfer-refund §7.2).
import { useState } from 'react';
import { generalFailureOf } from '../model/decision-failure';
import { canAct, reclaimApprovalBlocked, type Actor, type ApprovalView } from '../model/live';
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
  const allowed = actor ? canAct(view, actor) : { approve: false, reject: false, withdraw: false };
  const permissions = { ...allowed, approve: allowed.approve && !reclaimApprovalBlocked(view) };

  const approve = (reauthToken?: string) => {
    if (!permissions.approve) return;
    void desk.approve({ body: reason.trim() ? { reason: reason.slice(0, 1000) } : {}, doneText: () => '승인했습니다', failureOf: generalFailureOf }, reauthToken);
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
      <label className="field" style={{ maxWidth: 640 }}>
        <span className="label">사유</span>
        <textarea className="textarea" maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value.slice(0, REASON_MAX))} aria-describedby="ap-act-why" />
      </label>
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn btn-primary" type="button" disabled={busy || !permissions.approve} aria-describedby="ap-act-why" onClick={() => approve()}>
          승인
        </button>
        <button className="btn btn-outline" type="button" disabled={busy || !permissions.reject} aria-describedby="ap-act-why" onClick={() => void reject()}>
          반려
        </button>
        <button className="btn btn-outline" type="button" disabled={busy || !permissions.withdraw} aria-describedby="ap-act-why" onClick={() => void withdraw()}>
          요청 철회
        </button>
      </div>
      <p id="ap-act-why" className="t-xs muted">
        승인하면 재인증 창이 열립니다. 반려와 철회는 사유를 적어야 합니다.
      </p>
      <ApprovalReauth desk={desk} kind={view.kind} onDone={approve} />
    </>
  );
}
