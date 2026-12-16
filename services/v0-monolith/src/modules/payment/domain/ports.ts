// 결제 v0 포트: 결제 행 저장소(PostgreSQL). 결제사는 payment-svc 결제 모듈의 결제 포트(PaymentGatewayPort)다.

/** 결제 행을 넣은 결과. already-exists면 결제사를 부르지 않고 그 주문의 기존 행을 그대로 둔다 */
export type PaymentInsert = { kind: 'inserted'; paymentId: string } | { kind: 'already-exists' };

export interface PaymentStore {
  /** CONFIRMING 행을 넣는다. 그 주문의 행이 이미 있으면 already-exists */
  insertConfirming(r: { orderId: string; eventId: string; pg: string; paymentKey: string; amount: number; nowMs: number }): Promise<PaymentInsert>;
  /** 결제사 승인을 적는다. 이미 끝난 행은 덮어쓰지 않는다(승인·실패 결과가 뒤집히지 않게) */
  markApproved(paymentId: string, approvedAtMs: number): Promise<void>;
  /** 결제사 거절·실패를 적는다. failure에는 결과와 결제사 코드가 들어간다 */
  markFailed(paymentId: string, failure: string): Promise<void>;
}
