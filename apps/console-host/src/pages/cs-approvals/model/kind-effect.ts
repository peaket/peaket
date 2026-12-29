// 승인 업무의 종류마다 승인하면 실제로 일어나는 일과 승인하는 사람(docs/planning/03 POL-038, ops-svc approvals/domain/approval-lifecycle.ts).
// 규칙은 서버가 정한다. 화면은 누르기 전에 무엇이 바뀌는지 알리려고 적는다.
import type { ApprovalKind } from './live';

export interface KindEffect {
  effect: string;
  approver: string;
}

export const KIND_EFFECTS: Partial<Record<ApprovalKind, KindEffect>> = {
  SYSTEM_FAULT_REFUND: { effect: '구매자에게 전액 환불합니다', approver: 'CS 책임자' },
  DISCRETIONARY_WAIVER: { effect: '취소 수수료를 깎거나 받지 않고 환불합니다', approver: 'CS 책임자(금액이 크면 총괄 책임자도)' },
  MINOR_CONTRACT_CANCEL: { effect: '미성년자의 계약을 취소하고 환불합니다', approver: 'CS 책임자' },
  TRANSFER_RECLAIM: { effect: '양도한 티켓을 원래 결제자에게 되돌립니다', approver: '총괄 책임자' },
  BOOKING_RESTRICTION: { effect: '그 계정의 예매를 막거나 풉니다', approver: 'CS 책임자' },
  SETTLEMENT_ADJUSTMENT: { effect: '파트너 정산서의 금액을 고칩니다', approver: '총괄 책임자' },
  PAYOUT_BATCH: { effect: '결제사에 파트너 지급을 요청합니다', approver: '총괄 책임자' },
  CONTRACT_TERMS_CHANGE: { effect: '파트너 계약의 수수료율이나 보증을 바꿉니다', approver: '총괄 책임자' },
  COMMANDER_ROLE_CHANGE: { effect: '총괄 책임자 권한을 주거나 거둡니다', approver: '다른 총괄 책임자' },
  FRAUD_ACTION: { effect: '부정 예매로 판단한 표를 취소하거나 예매를 막습니다', approver: '조사하지 않은 총괄 책임자' },
  PAYMENT_REFUND_RESEND: { effect: '실패한 환불을 결제사에 다시 보냅니다', approver: '총괄 책임자' },
  PAYMENT_LEDGER_CORRECTION: { effect: '결제사와 어긋난 우리 결제 기록을 고칩니다', approver: '총괄 책임자' },
};
