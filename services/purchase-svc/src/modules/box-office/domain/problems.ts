// 매표소가 거절하는 까닭(openapi 문제 유형 이름 그대로). 받는 층이 상태 코드와 제목을 붙인다.
export type BoxOfficeProblemType =
  | 'not-found'
  | 'box-office-closed'
  | 'box-office-disabled'
  | 'box-office-not-ready'
  | 'box-office-unsettled'
  | 'onsite-payment-unavailable'
  | 'seat-store-unavailable'
  | 'dependency-unavailable'
  | 'purchase-limit-exceeded'
  | 'idempotency-key-reused'
  | 'walkup-sale-in-progress'
  | 'walkup-sale-not-cancellable'
  | 'walkup-sale-state-conflict'
  | 'walkup-seat-unavailable'
  | 'booker-not-matched'
  | 'booker-check-limited'
  | 'paper-exchange-not-available'
  | 'paper-receipt-mismatch'
  | 'paper-claim-not-available'
  | 'approval-self-not-allowed'
  | 'compensation-not-account-pending'
  | 'compensation-transfer-failed'
  | 'compensation-transfer-unavailable';

export class BoxOfficeProblem extends Error {
  constructor(
    readonly type: BoxOfficeProblemType,
    readonly detail?: string,
  ) {
    super(detail ? `${type}: ${detail}` : type);
    this.name = 'BoxOfficeProblem';
  }
}
