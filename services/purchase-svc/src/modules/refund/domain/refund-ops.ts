// 운영 결제 도구 2·3(티켓 환불 재전송·원장 확인)의 순수 판정 규칙(FEAT-payment-ops-tools-2026-12-18, ADR-0477,
// docs/features/payment.md §4.1·§8, transfer-refund §3.1). 저장소·DB를 모른다.
// 재전송은 닫힌 실패 표시를 같은 시도로 되살리고(REFUND_RESEND), 원장 확인은 결제사가 이미 성공한 취소를 원장에 적은 뒤
// 도메인 행·주문·승인 환급·Outbox를 한 번에 맞춘다(REFUND_CONFIRM). 결제사를 부르지 않는다.

/** order_cancellation_refund_op.kind */
export const REFUND_OP_KINDS = ['REFUND_RESEND', 'REFUND_CONFIRM'] as const;
export type RefundOpKind = (typeof REFUND_OP_KINDS)[number];

/** 도구 사전 확인·실행의 action. payment-svc·ops-svc와 같은 이름표다 */
export const REFUND_OPS_ACTIONS = ['REFUND_RESEND', 'RECORD_PG_REFUND'] as const;
export type RefundOpsAction = (typeof REFUND_OPS_ACTIONS)[number];

/** order_cancellation 행 가운데 운영 도구가 보는 칸(운영은 Drizzle, 시험은 메모리 행) */
export interface RefundOpsCancellationRow {
  readonly cancellationId: string;
  readonly orderId: string;
  readonly ticketId: string;
  /** 취소한 까닭(order_cancellation.reason) */
  readonly reason: string;
  readonly refundAmount: number;
  readonly status: 'REQUESTED' | 'REFUND_PENDING' | 'REFUNDED' | 'VOIDED';
  readonly refundAttempt: number;
  readonly refundAttempts: number;
  readonly refundFailedAt: number | null;
  readonly refundFailedOpenedAt: number | null;
  readonly refundAccountRequiredAt: number | null;
  readonly entryRecordedAt: number | null;
  readonly eventCancellationRequestId: string | null;
  readonly nextRefundAt: number | null;
  readonly refundLastError: string | null;
  readonly approvalId: string | null;
  readonly approvalKind: string | null;
}

/** 도메인 사전 확인 입력 */
export interface RefundOpsCheckQuery {
  readonly action: RefundOpsAction;
  readonly targetId: string;
  readonly orderId: string;
  readonly cancellationId: string;
  readonly attempt: number;
  readonly amount: number;
}

/** 도메인 사전 확인 답(ops-svc가 그대로 싣는다) */
export interface RefundOpsCheckView {
  readonly eligible: boolean;
  readonly code?: string;
  readonly targetId: string;
  readonly orderId: string;
  readonly amount: number;
  readonly cancellationId: string;
  readonly attempt: number;
}

/** 티켓 조건 판정. 대상 행이 없으면 CANCELLATION_NOT_FOUND다 */
export function evaluateTicketRefundOp(row: RefundOpsCancellationRow | undefined, q: RefundOpsCheckQuery): { readonly eligible: true } | { readonly eligible: false; readonly code: string } {
  if (!row) return { eligible: false, code: 'CANCELLATION_NOT_FOUND' };
  if (row.cancellationId.toLowerCase() !== q.targetId.toLowerCase()) return { eligible: false, code: 'TARGET_MISMATCH' };
  if (row.orderId.toLowerCase() !== q.orderId.toLowerCase()) return { eligible: false, code: 'ORDER_MISMATCH' };
  if (row.eventCancellationRequestId !== null) return { eligible: false, code: 'EVENT_OWNED' };
  if (row.entryRecordedAt !== null) return { eligible: false, code: 'ENTRY_RECORDED' };
  if (row.refundAccountRequiredAt !== null) return { eligible: false, code: 'ACCOUNT_REQUIRED' };
  if (row.status !== 'REFUND_PENDING' || row.refundFailedAt === null) return { eligible: false, code: 'REFUND_STATE' };
  if (q.action === 'REFUND_RESEND' && q.attempt !== row.refundAttempt) return { eligible: false, code: 'ATTEMPT_MISMATCH' };
  if (q.amount !== row.refundAmount) return { eligible: false, code: 'AMOUNT_MISMATCH' };
  return { eligible: true };
}

/** 재전송 저장 결과(ops-svc 승인 결과에 싣는다) */
export interface RefundOpRearmResult {
  readonly outcome: 'REARMED';
  readonly kind: 'REFUND_RESEND';
  readonly cancellationId: string;
  readonly orderId: string;
  readonly amount: number;
  readonly paymentAttempt: number;
  readonly refundAttempt: number;
  readonly requeuedAt: string;
}

/** 원장 확인 저장 결과 */
export interface RefundOpConfirmResult {
  readonly outcome: 'REFUNDED' | 'ALREADY_REFUNDED';
  readonly kind: 'REFUND_CONFIRM';
  readonly cancellationId: string;
  readonly orderId: string;
  readonly amount: number;
  readonly attempt: number;
  readonly orderStatus?: string;
}

export type RefundOpWriteResult =
  | { readonly status: 'OK'; readonly result: RefundOpRearmResult | RefundOpConfirmResult }
  | { readonly status: 'CONFLICT'; readonly code?: string }
  | { readonly status: 'INELIGIBLE'; readonly code: string };
