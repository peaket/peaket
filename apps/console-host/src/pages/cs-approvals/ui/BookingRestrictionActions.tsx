// SCR-046 예매 제한(BOOKING_RESTRICTION) 판단 판(F-06-4-console, R-T13 ③④, GAT-310).
// 정본: docs/design/d5-screen-blueprint.md §7.7 '③ [승인] [반려](사유 필수)', ADR-0422 결정 4.
// API를 직접 부르지 않는 표시 부품이다. 승인은 ReauthDialog(act APPROVAL) 뒤 부모가 X-Reauth-Token·If-Match를 실어 보내고,
// 반려는 사유가 필수라 부모가 restrictionRejectIssue로 먼저 검사한다. 철회 단추는 두지 않는다(요청자가 시스템).
import type { RestrictionSummary } from '../model/booking-restriction';

export interface RestrictionDecisionLike {
  approve: boolean;
  reject: boolean;
  withdraw: boolean;
}

export interface BookingRestrictionActionsProps {
  summary: RestrictionSummary;
  decision: RestrictionDecisionLike;
  /** 지금 세션 역할 */
  role: string;
  /** 내가 현장 확인 건에서 넘긴 표시인가. 스스로 확인할 수 없다(ADR-0532) */
  ownRequest?: boolean;
  busy: boolean;
  /** 승인 판단 이유(선택, 1~1,000자) */
  reason: string;
  /** 반려 사유(필수, 1~1,000자) */
  rejectReason: string;
  /** 반려 사유가 보낼 수 있는 모양인가(모델의 restrictionRejectIssue 결과) */
  rejectReady: boolean;
  onReason(value: string): void;
  onRejectReason(value: string): void;
  onApprove(): void;
  onReject(): void;
}

export function BookingRestrictionActions({ summary, decision, role, ownRequest = false, busy, reason, rejectReason, rejectReady, onReason, onRejectReason, onApprove, onReject }: BookingRestrictionActionsProps) {
  const lead = role === 'cs_lead';
  const canAct = decision.approve || decision.reject;
  if (!canAct) {
    return (
      <section className="col" style={{ gap: 8 }} aria-labelledby="h-restriction-actions">
        <h3 className="t-sm fw-b" id="h-restriction-actions">
          {summary.heading}
        </h3>
        <p className="t-sm muted" role="note">
          {!lead ? '예매 제한 확인은 CS 책임자(cs_lead)만 합니다.' : ownRequest ? '내가 넘긴 남용 표시라 확인할 수 없습니다. 다른 CS 책임자가 확인합니다.' : '지금은 확인하거나 반려할 수 있는 상태가 아닙니다.'}
        </p>
      </section>
    );
  }
  return (
    <section className="col" style={{ gap: 10 }} aria-labelledby="h-restriction-actions">
      <h3 className="t-sm fw-b" id="h-restriction-actions">
        {summary.heading}
      </h3>
      <label className="field">
        <span className="field-label">승인 판단 이유(선택, 1,000자까지)</span>
        <input className="input" value={reason} maxLength={1000} onChange={(e) => onReason(e.target.value)} autoComplete="off" />
      </label>
      <label className="field">
        <span className="field-label">반려 사유(필수, 1,000자까지)</span>
        {summary.branch === 'APPEAL' ? <span className="t-xs muted">적은 글이 소명한 고객에게 그대로 보입니다</span> : null}
        <textarea className="input" rows={3} value={rejectReason} maxLength={1000} onChange={(e) => onRejectReason(e.target.value)} autoComplete="off" />
      </label>
      <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
        <button className="btn btn-outline" type="button" disabled={busy || !rejectReady} onClick={onReject}>
          반려합니다
        </button>
        <button className="btn btn-primary" type="button" disabled={busy || !decision.approve} onClick={onApprove}>
          확인
        </button>
      </div>
    </section>
  );
}
