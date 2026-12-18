// 운영 결제 도구 2·3(굿즈 환불 재전송·원장 확인)의 순수 판정 규칙(FEAT-payment-ops-tools-2026-12-18, ADR-0477,
// docs/features/payment.md §4.1·§8, transfer-refund §7.2). 저장소·DB를 모른다.
// 재전송은 사슬 끝의 닫힌 실패 행을 같은 사슬 첫 ID·시도로 되살리고(REFUND_RESEND), 원장 확인은 결제사가 이미 성공한
// 취소를 사슬 끝과 항목에 한 번만 적는다(REFUND_CONFIRM). 결제사를 부르지 않는다.
import { refundChains } from './merch-order.js';
import type { RefundRow } from './merch-ports.js';

/** merch_refund_op.kind */
export const MERCH_REFUND_OP_KINDS = ['REFUND_RESEND', 'REFUND_CONFIRM'] as const;
export type MerchRefundOpKind = (typeof MERCH_REFUND_OP_KINDS)[number];

/** 도구 사전 확인·실행의 action. payment-svc·ops-svc와 같은 이름표다 */
export const MERCH_REFUND_OPS_ACTIONS = ['REFUND_RESEND', 'RECORD_PG_REFUND'] as const;
export type MerchRefundOpsAction = (typeof MERCH_REFUND_OPS_ACTIONS)[number];

/** 도메인 사전 확인 입력(굿즈는 cancellationId가 사슬 첫 ID, targetId·refundId가 사슬 끝 행 ID다) */
export interface MerchRefundOpsCheckQuery {
  readonly action: MerchRefundOpsAction;
  readonly targetId: string;
  readonly orderId: string;
  readonly cancellationId: string;
  readonly attempt: number;
  readonly amount: number;
}

export interface MerchRefundOpsCheckView {
  readonly eligible: boolean;
  readonly code?: string;
  readonly targetId: string;
  readonly orderId: string;
  readonly amount: number;
  readonly cancellationId: string;
  readonly attempt: number;
}

export interface MerchRefundOpsResendRequest {
  readonly approvalId: string;
  readonly refundId: string;
  readonly orderId: string;
  readonly cancellationId: string;
  readonly attempt: number;
  readonly amount: number;
  readonly nowMs: number;
}

export interface MerchRefundOpsConfirmRequest {
  readonly approvalId: string;
  readonly refundId: string;
  readonly requestedBy: string;
  readonly approvedBy: string;
  readonly orderId: string;
  readonly cancellationId: string;
  readonly attempt: number;
  readonly amount: number;
  readonly nowMs: number;
}

/** merch_refund_op 행(메모리 저장소가 공개 표로 보여 준다) */
export interface MerchRefundOpRow {
  approvalId: string;
  kind: MerchRefundOpKind;
  refundId: string;
  orderId: string;
  cancellationId: string;
  amount: number;
  attempt: number;
  requestedBy: string | null;
  approvedBy: string | null;
  result: Record<string, unknown>;
  createdAt: Date;
}

export interface MerchRefundOpRearmResult {
  readonly outcome: 'REARMED';
  readonly kind: 'REFUND_RESEND';
  readonly refundId: string;
  readonly cancellationId: string;
  readonly orderId: string;
  readonly amount: number;
  readonly attempt: number;
  readonly requeuedAt: string;
}

export interface MerchRefundOpConfirmResult {
  readonly outcome: 'REFUNDED';
  readonly kind: 'REFUND_CONFIRM';
  readonly refundId: string;
  readonly cancellationId: string;
  readonly orderId: string;
  readonly amount: number;
  readonly attempt: number;
  readonly itemIds: string[];
}

export type MerchRefundOpWriteResult =
  | { readonly status: 'OK'; readonly result: MerchRefundOpRearmResult | MerchRefundOpConfirmResult }
  | { readonly status: 'CONFLICT'; readonly code?: string }
  | { readonly status: 'INELIGIBLE'; readonly code: string };

/** 판정에 쓰는 사슬·자리·항목 상태 스냅숏(주문 행 잠금 안에서 읽는다) */
export interface MerchRefundOpsSnapshot {
  readonly refunds: readonly RefundRow[];
  readonly refundItems: readonly { readonly refundId: string; readonly itemId: string; readonly resolvedAtMs: number | null }[];
  readonly itemStatuses: ReadonlyMap<string, string>;
}

export type MerchRefundOpsVerdict =
  | { readonly eligible: true; readonly target: RefundRow; readonly chain: readonly [RefundRow, ...RefundRow[]]; readonly firstRefundId: string; readonly depth: number }
  | { readonly eligible: false; readonly code: string };

/** 굿즈 환불 재전송·원장 확인 조건. 대상이 사슬 끝이고 사슬 첫 ID·순서·다른 사슬·활성 자리·항목 상태를 본다 */
export function evaluateMerchRefundOp(snapshot: MerchRefundOpsSnapshot, q: MerchRefundOpsCheckQuery): MerchRefundOpsVerdict {
  const chains = refundChains(snapshot.refunds);
  const chain = chains.find((c) => c.some((r) => r.refundId === q.targetId));
  const target = chain?.find((r) => r.refundId === q.targetId);
  if (!chain || !target) return { eligible: false, code: 'REFUND_NOT_FOUND' };
  if (target.orderId.toLowerCase() !== q.orderId.toLowerCase()) return { eligible: false, code: 'ORDER_MISMATCH' };
  if (target.amount !== q.amount) return { eligible: false, code: 'AMOUNT_MISMATCH' };
  if (target.accountRequiredAtMs !== null && target.accountRequiredAtMs !== undefined) return { eligible: false, code: 'ACCOUNT_REQUIRED' };
  if (target.status !== 'REJECTED') return { eligible: false, code: 'REFUND_STATE' };
  if (target.failReason !== 'RETRY_EXHAUSTED' && target.failReason !== 'PG_REJECTED') return { eligible: false, code: 'REFUND_STATE' };
  const tip = chain[chain.length - 1]!;
  if (tip.refundId !== target.refundId) return { eligible: false, code: 'REFUND_CHAIN_CONFLICT' };
  const firstRefundId = chain[0].refundId;
  if (firstRefundId.toLowerCase() !== q.cancellationId.toLowerCase()) return { eligible: false, code: 'REFUND_CHAIN_CONFLICT' };
  const depth = chain.length - 1;
  if (q.action === 'REFUND_RESEND' && q.attempt !== depth) return { eligible: false, code: 'ATTEMPT_MISMATCH' };
  // 사슬에 이미 끝난(CANCELLED) 행이나 진행 중(REQUESTED·CANCEL_PENDING) 행이 있으면 되살리지 않는다
  if (chain.some((r) => r.status === 'CANCELLED' || r.status === 'REQUESTED' || r.status === 'CANCEL_PENDING')) return { eligible: false, code: 'REFUND_CHAIN_CONFLICT' };
  // 같은 항목을 만지는 다른 환급 사슬이 있으면 안 된다
  const other = chains.find((c) => c[0].refundId !== firstRefundId && c.some((r) => r.itemIds.some((id) => target.itemIds.includes(id))));
  if (other) return { eligible: false, code: 'REFUND_CHAIN_CONFLICT' };
  // 그 항목에 활성 자리(resolved_at 없음)가 있으면 다시 잡을 수 없다
  if (snapshot.refundItems.some((ri) => ri.resolvedAtMs === null && target.itemIds.includes(ri.itemId))) return { eligible: false, code: 'REFUND_SLOT_CONFLICT' };
  if (q.action === 'RECORD_PG_REFUND') {
    for (const id of target.itemIds) {
      const status = snapshot.itemStatuses.get(id);
      if (status !== 'READY' && status !== 'CANCELLED') return { eligible: false, code: 'REFUND_STATE' };
    }
  }
  return { eligible: true, target, chain, firstRefundId, depth };
}
