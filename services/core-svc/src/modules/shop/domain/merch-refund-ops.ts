// 운영 결제 도구 2·3(굿즈 환불 재전송·원장 확인)의 순수 판정 규칙(FEAT-payment-ops-tools-2026-12-18, ADR-0477,
// docs/features/payment.md §4.1·§8, transfer-refund §7.2). 저장소·DB를 모른다.
// 재전송은 사슬 끝의 닫힌 실패 행을 같은 사슬 첫 ID·시도로 되살리고(REFUND_RESEND), 원장 확인은 결제사가 이미 성공한
// 취소를 사슬 끝과 항목에 한 번만 적는다(REFUND_CONFIRM). 결제사를 부르지 않는다.
import { type RefundChain, refundChains } from './merch-order.js';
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

/** 대상 환급 행 자체가 요청과 맞고 되살릴 수 있는 닫힌 실패인가. 아니면 거절 코드 */
function targetProblem(target: RefundRow, q: MerchRefundOpsCheckQuery): string | undefined {
  if (target.orderId.toLowerCase() !== q.orderId.toLowerCase()) return 'ORDER_MISMATCH';
  if (target.amount !== q.amount) return 'AMOUNT_MISMATCH';
  if (target.accountRequiredAtMs !== null && target.accountRequiredAtMs !== undefined) return 'ACCOUNT_REQUIRED';
  const isClosedFailure = target.status === 'REJECTED' && (target.failReason === 'RETRY_EXHAUSTED' || target.failReason === 'PG_REJECTED');
  return isClosedFailure ? undefined : 'REFUND_STATE';
}

/** 대상이 사슬 끝이고 사슬 첫 ID·시도가 요청과 맞으며 사슬에 끝났거나 진행 중인 행이 없는가. 아니면 거절 코드 */
function chainProblem(chain: RefundChain, target: RefundRow, q: MerchRefundOpsCheckQuery): string | undefined {
  if (chain[chain.length - 1]!.refundId !== target.refundId) return 'REFUND_CHAIN_CONFLICT';
  if (chain[0].refundId.toLowerCase() !== q.cancellationId.toLowerCase()) return 'REFUND_CHAIN_CONFLICT';
  if (q.action === 'REFUND_RESEND' && q.attempt !== chain.length - 1) return 'ATTEMPT_MISMATCH';
  // 사슬에 이미 끝난(CANCELLED) 행이나 진행 중(REQUESTED·CANCEL_PENDING) 행이 있으면 되살리지 않는다
  if (chain.some((r) => r.status === 'CANCELLED' || r.status === 'REQUESTED' || r.status === 'CANCEL_PENDING')) return 'REFUND_CHAIN_CONFLICT';
  return undefined;
}

/** 대상의 항목을 다른 환급이 잡고 있지 않고, 원장 확인이면 항목 상태가 맞는가. 아니면 거절 코드 */
function itemProblem(snapshot: MerchRefundOpsSnapshot, chains: readonly RefundChain[], firstRefundId: string, target: RefundRow, q: MerchRefundOpsCheckQuery): string | undefined {
  const isTargetItem = (itemId: string) => target.itemIds.includes(itemId);
  // 같은 항목을 만지는 다른 환급 사슬이 있으면 안 된다
  if (chains.some((c) => c[0].refundId !== firstRefundId && c.some((r) => r.itemIds.some(isTargetItem)))) return 'REFUND_CHAIN_CONFLICT';
  // 그 항목에 활성 자리(resolved_at 없음)가 있으면 다시 잡을 수 없다
  if (snapshot.refundItems.some((ri) => ri.resolvedAtMs === null && isTargetItem(ri.itemId))) return 'REFUND_SLOT_CONFLICT';
  if (q.action !== 'RECORD_PG_REFUND') return undefined;
  const canRecord = target.itemIds.every((id) => {
    const status = snapshot.itemStatuses.get(id);
    return target.kind === 'RETURN' ? status === 'RETURN_RECEIVED' || status === 'DISPUTED' : status === 'READY' || status === 'CANCELLED';
  });
  return canRecord ? undefined : 'REFUND_STATE';
}

/** 굿즈 환불 재전송·원장 확인 조건. 대상이 사슬 끝이고 사슬 첫 ID·순서·다른 사슬·활성 자리·항목 상태를 본다 */
export function evaluateMerchRefundOp(snapshot: MerchRefundOpsSnapshot, q: MerchRefundOpsCheckQuery): MerchRefundOpsVerdict {
  const chains = refundChains(snapshot.refunds);
  const chain = chains.find((c) => c.some((r) => r.refundId === q.targetId));
  const target = chain?.find((r) => r.refundId === q.targetId);
  if (!chain || !target) return { eligible: false, code: 'REFUND_NOT_FOUND' };
  const firstRefundId = chain[0].refundId;
  const code = targetProblem(target, q) ?? chainProblem(chain, target, q) ?? itemProblem(snapshot, chains, firstRefundId, target, q);
  if (code !== undefined) return { eligible: false, code };
  return { eligible: true, target, chain, firstRefundId, depth: chain.length - 1 };
}
