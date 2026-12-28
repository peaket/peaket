// SCR-046 승인 업무 하나: 종류에 맞는 카드와 판단 판, 누른 결과. 부정 예매 조치는 FraudApproval이 맡는다.
import { restrictionSummaryOf } from '../model/booking-restriction';
import type { Actor, ApprovalView } from '../model/live';
import { useApprovalDesk } from '../model/use-approval-desk';
import { BookingRestrictionDecision } from './BookingRestrictionDecision';
import { ContractDecision } from './ContractDecision';
import { DeskNoticeBanner } from './DeskNoticeBanner';
import { GeneralDecision } from './GeneralDecision';
import { PaymentOpsDecision } from './PaymentOpsDecision';
import { SettlementAdjustmentDecision } from './SettlementAdjustmentDecision';

export interface ApprovalDetailProps {
  view: ApprovalView;
  actor: Actor | null;
}

export function ApprovalDetail({ view, actor }: ApprovalDetailProps) {
  const desk = useApprovalDesk(view);
  // 예매 제한은 전용 카드·판단 판을 쓴다. 두 갈래(남용 표시·소명) 밖이면 null이라 일반 판으로 돌아간다
  const restriction = restrictionSummaryOf(view);
  const props = { view, actor, desk };

  const decision = () => {
    if (restriction) return <BookingRestrictionDecision {...props} summary={restriction} />;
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
      {decision()}
      <DeskNoticeBanner notice={desk.notice} />
    </>
  );
}
