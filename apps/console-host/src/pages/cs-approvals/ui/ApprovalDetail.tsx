// SCR-046 승인 업무 하나: 결과 알림, 몇 명이 승인하는지와 증빙, 종류에 맞는 판단 판. 부정 예매 조치는 FraudApprovalPage가 맡는다.
import { restrictionSummaryOf } from '../model/booking-restriction';
import { evidenceOf, quorumLabel, type Actor, type ApprovalView } from '../model/live';
import { useApprovalDesk } from '../model/use-approval-desk';
import { BookingRestrictionDecision } from './BookingRestrictionDecision';
import { ContractDecision } from './ContractDecision';
import { GeneralDecision } from './GeneralDecision';
import { PaymentOpsDecision } from './PaymentOpsDecision';
import { SettlementAdjustmentDecision } from './SettlementAdjustmentDecision';

export interface ApprovalDetailProps {
  view: ApprovalView;
  actor: Actor | null;
  /** 지금 상태를 다시 읽지 못한 까닭. 앞서 받은 값은 그대로 보인다 */
  loadNotice: string | null;
}

export function ApprovalDetail({ view, actor, loadNotice }: ApprovalDetailProps) {
  const desk = useApprovalDesk(view);
  // 예매 제한은 전용 카드·판단 판을 쓴다. 두 갈래(남용 표시·소명) 밖이면 null이라 일반 판으로 돌아간다
  const restriction = restrictionSummaryOf(view);
  const noticeText = desk.notice?.text ?? loadNotice;
  const props = { view, actor, desk };

  const decision = () => {
    switch (view.kind) {
      case 'PAYMENT_REFUND_RESEND':
      case 'PAYMENT_LEDGER_CORRECTION':
        return <PaymentOpsDecision {...props} />;
      case 'SETTLEMENT_ADJUSTMENT':
        return <SettlementAdjustmentDecision {...props} />;
      case 'CONTRACT_TERMS_CHANGE':
        return <ContractDecision {...props} />;
      default:
        return <GeneralDecision {...props} />;
    }
  };

  return (
    <>
      {noticeText ? <p role="status">{noticeText}</p> : null}
      {restriction ? (
        <BookingRestrictionDecision {...props} summary={restriction} />
      ) : (
        <>
          <p>{quorumLabel(view.requiredApprovals)}</p>
          <p>{evidenceOf(view)}</p>
          {decision()}
        </>
      )}
    </>
  );
}
