// SCR-046 정산서 수기 조정(SETTLEMENT_ADJUSTMENT)의 카드와 판단(settlement §9). targetRef로 승인 브리프(금액 항목)를 읽고, 브리프 없이는 승인하지 않는다.
// 서버(ApprovalRouter)가 이 종류의 요청 거두기를 받지 않아 그 단추를 두지 않는다.
import { useState } from 'react';
import { generalFailureOf } from '../model/decision-failure';
import { adjustmentApproveWhy, canAct, type Actor, type ApprovalView } from '../model/live';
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
    void desk.approve({ body: reason.trim() ? { reason: reason.slice(0, 1000) } : {}, doneText: () => '승인했습니다', failureOf: generalFailureOf, afterDone }, reauthToken);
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
      <label>
        반려 사유
        <textarea maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value.slice(0, REASON_MAX))} />
      </label>
      <button type="button" disabled={busy || !permissions.approve || !briefMatchesTarget} aria-describedby="sa-approve-why" onClick={() => approve()}>
        승인
      </button>
      <button type="button" disabled={busy || !permissions.reject} onClick={() => void reject()}>
        반려
      </button>
      <p id="sa-approve-why" className="t-xs muted">
        {adjustmentApproveWhy(view, actor, briefMatchesTarget)}
      </p>
      <ApprovalReauth desk={desk} kind={view.kind} onDone={approve} />
    </>
  );
}
