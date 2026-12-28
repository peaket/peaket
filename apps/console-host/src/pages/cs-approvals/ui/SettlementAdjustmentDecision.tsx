// SCR-046 정산서 수기 조정(SETTLEMENT_ADJUSTMENT)의 카드와 판단(settlement §9). targetRef로 승인 브리프(금액 항목)를 읽고, 브리프 없이는 승인하지 않는다.
// 서버(ApprovalRouter)가 이 종류의 요청 거두기를 받지 않아 그 단추를 두지 않는다.
import { useState } from 'react';
import { generalFailureOf } from '../model/decision-failure';
import { adjustmentApproveWhy, approveButtonText, approvedText, canAct, isClosed, type Actor, type ApprovalView } from '../model/live';
import type { ApprovalDesk } from '../model/use-approval-desk';
import { useSettlementBrief } from '../model/use-settlement-brief';
import { ApprovalReauth } from './ApprovalReauth';
import { SettlementAdjustmentCard } from './cards';

export interface SettlementAdjustmentDecisionProps {
  view: ApprovalView;
  actor: Actor | null;
  desk: ApprovalDesk;
}

const REASON_MAX = 2000;

export function SettlementAdjustmentDecision({ view, actor, desk }: SettlementAdjustmentDecisionProps) {
  const [reason, setReason] = useState('');
  const { busy } = desk;
  const { brief, state: briefState, reload: reloadBrief } = useSettlementBrief(view.targetRef);
  const permissions = actor ? canAct(view, actor) : { approve: false, reject: false };
  // 브리프가 지금 승인 업무의 정산서(targetRef)와 같고 다 읽혔을 때만 승인한다(다른 ID의 금액으로 승인 금지, IR-02)
  const briefMatchesTarget = briefState === 'ready' && brief !== null && brief.statementId === view.targetRef;
  /** 승인·반려 뒤 정산서 상태·금액을 다시 읽는다 */
  const afterDone = async () => {
    if (view.targetRef) await reloadBrief();
  };

  const approve = (reauthToken?: string) => {
    if (!briefMatchesTarget || !permissions.approve) return;
    void desk.approve({ body: reason.trim() ? { reason: reason.slice(0, 1000) } : {}, doneText: approvedText, failureOf: generalFailureOf, afterDone }, reauthToken);
  };

  const reject = async () => {
    if (busy || !permissions.reject) return;
    if (!reason.trim()) {
      desk.refuse('반려 사유를 적어 주세요');
      return;
    }
    await desk.reject({ body: { reason: reason.slice(0, REASON_MAX) }, doneText: '반려했습니다', failureOf: generalFailureOf, afterDone });
  };

  return (
    <>
      <SettlementAdjustmentCard view={view} brief={brief} briefState={briefState} onReloadBrief={view.targetRef ? () => void reloadBrief() : undefined} />
      {isClosed(view.status) ? null : (
        <div className="cs-approval-actions">
          {permissions.reject ? (
            <label className="field">
              <span className="label">판단 이유</span>
              <textarea className="textarea" maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value.slice(0, REASON_MAX))} aria-describedby="sa-reason-hint" />
              <span className="hint" id="sa-reason-hint">
                반려하려면 꼭 적어 주세요. 승인할 때는 적지 않아도 됩니다.
              </span>
            </label>
          ) : null}
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn btn-primary" type="button" disabled={busy || !permissions.approve || !briefMatchesTarget} aria-describedby="sa-approve-why" onClick={() => approve()}>
              {approveButtonText(view)}
            </button>
            {permissions.reject ? (
              <button className="btn btn-outline" type="button" disabled={busy} onClick={() => void reject()}>
                반려
              </button>
            ) : null}
          </div>
          <p id="sa-approve-why" className="t-xs muted">
            {adjustmentApproveWhy(view, actor, briefMatchesTarget)}
          </p>
        </div>
      )}
      <ApprovalReauth desk={desk} kind={view.kind} onDone={approve} />
    </>
  );
}
