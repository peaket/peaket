// 환불 도구 메모리 저장소(단위·HTTP 시험). DrizzleRefundOps와 같은 규칙을 기다림 없는 한 덩이로 한다.
// 시험이 상태를 보도록 표를 공개한다(orders·cancellations·ops·approvalRefunds·outbox·eventRefundItems).
import { evaluateTicketRefundOp, type RefundOpConfirmResult, type RefundOpKind, type RefundOpRearmResult, type RefundOpWriteResult, type RefundOpsCancellationRow, type RefundOpsCheckQuery, type RefundOpsCheckView } from '../domain/refund-ops.js';
import type { RefundOpsStore } from '../domain/ports.js';

export interface MemoryRefundOpsOrder {
  orderId: string;
  status: string;
  ticketCount: number;
}

export interface MemoryRefundOpRow {
  approvalId: string;
  kind: RefundOpKind;
  cancellationId: string;
  orderId: string;
  amount: number;
  attempt: number;
  requestedBy: string | null;
  approvedBy: string | null;
  result: Record<string, unknown>;
  createdAt: Date;
}

export interface MemoryApprovalRefund {
  approvalId: string;
  orderId: string;
  cancellationId: string;
  status: 'REQUESTED' | 'REFUND_PENDING' | 'REFUNDED' | 'VOIDED';
}

export interface MemoryOrderOutboxEvent {
  type: string;
  orderId: string;
  refundAmount?: number;
}

export interface MemoryEventRefundItem {
  cancellationId: string;
  status: string;
  nextAttemptAt?: number | null;
  [key: string]: unknown;
}

const WAIVER_KIND = 'DISCRETIONARY_WAIVER';
const sameId = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** 취소 뒤 주문 상태 전이(T22~T25). drizzle-cancellation의 orderTransitionAfterCancel과 같은 규칙이다 */
function transitionAfterCancel(status: string, total: number, cancelled: number, refunded: number): 'T22' | 'T23' | 'T24' | 'T25' | undefined {
  if (total <= 0) return undefined;
  const all = cancelled >= total;
  const allRefunded = all && refunded >= total;
  if (status === 'CONFIRMED') return allRefunded ? 'T24' : 'T22';
  if (status === 'PARTIALLY_REFUNDED') return allRefunded ? 'T23' : 'T25';
  return undefined;
}

export class MemoryRefundOpsStore implements RefundOpsStore {
  readonly orders = new Map<string, MemoryRefundOpsOrder>();
  readonly cancellations = new Map<string, RefundOpsCancellationRow>();
  readonly ops = new Map<string, MemoryRefundOpRow>();
  readonly approvalRefunds = new Map<string, MemoryApprovalRefund>();
  readonly outbox: MemoryOrderOutboxEvent[] = [];
  readonly eventRefundItems = new Map<string, MemoryEventRefundItem>();

  async check(q: RefundOpsCheckQuery): Promise<RefundOpsCheckView> {
    const row = this.cancellations.get(q.cancellationId);
    const verdict = evaluateTicketRefundOp(row, q);
    return {
      eligible: verdict.eligible,
      ...(verdict.eligible ? {} : { code: verdict.code }),
      targetId: q.targetId,
      orderId: q.orderId,
      amount: q.amount,
      cancellationId: q.cancellationId,
      attempt: q.attempt,
    };
  }

  async resend(q: { readonly approvalId: string; readonly cancellationId: string; readonly orderId: string; readonly attempt: number; readonly amount: number; readonly nowMs: number }): Promise<RefundOpWriteResult> {
    const existing = this.ops.get(q.approvalId);
    if (existing) {
      return this.#replay(existing, 'REFUND_RESEND', { cancellationId: q.cancellationId, orderId: q.orderId, amount: q.amount, attempt: q.attempt });
    }
    const row = this.cancellations.get(q.cancellationId);
    const verdict = evaluateTicketRefundOp(row, { action: 'REFUND_RESEND', targetId: q.cancellationId, orderId: q.orderId, cancellationId: q.cancellationId, attempt: q.attempt, amount: q.amount });
    if (!row || !verdict.eligible) return { status: 'INELIGIBLE', code: verdict.eligible ? 'CANCELLATION_NOT_FOUND' : verdict.code };
    const order = this.orders.get(row.orderId);
    if (!order) return { status: 'INELIGIBLE', code: 'ORDER_NOT_FOUND' };
    const result: RefundOpRearmResult = {
      outcome: 'REARMED',
      kind: 'REFUND_RESEND',
      cancellationId: row.cancellationId,
      orderId: row.orderId,
      amount: row.refundAmount,
      paymentAttempt: q.attempt,
      refundAttempt: row.refundAttempt,
      requeuedAt: new Date(q.nowMs).toISOString(),
    };
    this.ops.set(q.approvalId, {
      approvalId: q.approvalId,
      kind: 'REFUND_RESEND',
      cancellationId: row.cancellationId,
      orderId: row.orderId,
      amount: row.refundAmount,
      attempt: q.attempt,
      requestedBy: null,
      approvedBy: null,
      result: { ...result },
      createdAt: new Date(q.nowMs),
    });
    this.cancellations.set(row.cancellationId, {
      ...row,
      status: 'REFUND_PENDING',
      refundFailedAt: null,
      refundFailedOpenedAt: null,
      refundAccountRequiredAt: null,
      refundAttempts: 0,
      nextRefundAt: q.nowMs,
    });
    return { status: 'OK', result };
  }

  async confirm(q: {
    readonly approvalId: string;
    readonly requestedBy: string;
    readonly approvedBy: string;
    readonly cancellationId: string;
    readonly orderId: string;
    readonly attempt: number;
    readonly amount: number;
    readonly nowMs: number;
  }): Promise<RefundOpWriteResult> {
    const existing = this.ops.get(q.approvalId);
    if (existing) {
      return this.#replay(existing, 'REFUND_CONFIRM', {
        cancellationId: q.cancellationId,
        orderId: q.orderId,
        amount: q.amount,
        attempt: q.attempt,
        requestedBy: q.requestedBy,
        approvedBy: q.approvedBy,
      });
    }
    const row = this.cancellations.get(q.cancellationId);
    if (!row) return { status: 'INELIGIBLE', code: 'CANCELLATION_NOT_FOUND' };
    if (!sameId(row.orderId, q.orderId)) return { status: 'INELIGIBLE', code: 'ORDER_MISMATCH' };
    if (row.refundAmount !== q.amount) return { status: 'INELIGIBLE', code: 'AMOUNT_MISMATCH' };
    const order = this.orders.get(row.orderId);
    if (row.status === 'REFUNDED') {
      const already: RefundOpConfirmResult = {
        outcome: 'ALREADY_REFUNDED',
        kind: 'REFUND_CONFIRM',
        cancellationId: row.cancellationId,
        orderId: row.orderId,
        amount: q.amount,
        attempt: q.attempt,
        ...(order ? { orderStatus: order.status } : {}),
      };
      this.ops.set(q.approvalId, {
        approvalId: q.approvalId,
        kind: 'REFUND_CONFIRM',
        cancellationId: row.cancellationId,
        orderId: row.orderId,
        amount: q.amount,
        attempt: q.attempt,
        requestedBy: q.requestedBy,
        approvedBy: q.approvedBy,
        result: { ...already },
        createdAt: new Date(q.nowMs),
      });
      return { status: 'OK', result: already };
    }
    const verdict = evaluateTicketRefundOp(row, {
      action: 'RECORD_PG_REFUND',
      targetId: q.cancellationId,
      orderId: q.orderId,
      cancellationId: q.cancellationId,
      attempt: q.attempt,
      amount: q.amount,
    });
    if (!verdict.eligible) return { status: 'INELIGIBLE', code: verdict.code };
    if (!order) return { status: 'INELIGIBLE', code: 'ORDER_NOT_FOUND' };
    let transition: 'T22' | 'T23' | 'T24' | 'T25' | undefined;
    if (row.approvalKind !== WAIVER_KIND) {
      let cancelled = 0;
      let refunded = 0;
      for (const c of this.cancellations.values()) {
        if (!sameId(c.orderId, row.orderId) || c.status === 'VOIDED' || c.approvalKind === WAIVER_KIND) continue;
        cancelled++;
        if (c.cancellationId === row.cancellationId || c.status === 'REFUNDED') refunded++;
      }
      transition = transitionAfterCancel(order.status, order.ticketCount, cancelled, refunded);
    }
    const nextOrderStatus = transition === 'T23' || transition === 'T24' ? 'REFUNDED' : transition === 'T22' || transition === 'T25' ? 'PARTIALLY_REFUNDED' : order.status;
    const result: RefundOpConfirmResult = {
      outcome: 'REFUNDED',
      kind: 'REFUND_CONFIRM',
      cancellationId: row.cancellationId,
      orderId: row.orderId,
      amount: q.amount,
      attempt: q.attempt,
      orderStatus: nextOrderStatus,
    };
    this.ops.set(q.approvalId, {
      approvalId: q.approvalId,
      kind: 'REFUND_CONFIRM',
      cancellationId: row.cancellationId,
      orderId: row.orderId,
      amount: q.amount,
      attempt: q.attempt,
      requestedBy: q.requestedBy,
      approvedBy: q.approvedBy,
      result: { ...result },
      createdAt: new Date(q.nowMs),
    });
    const updated: RefundOpsCancellationRow = { ...row, status: 'REFUNDED', refundFailedAt: null, refundFailedOpenedAt: null, nextRefundAt: null };
    this.cancellations.set(row.cancellationId, updated);
    this.#syncApprovalStatus(updated);
    for (const [key, item] of [...this.eventRefundItems.entries()]) {
      if (item.cancellationId === row.cancellationId && item.status === 'ACCOUNT_PENDING') {
        this.eventRefundItems.set(key, { ...item, status: 'REFUNDED', nextAttemptAt: null });
      }
    }
    if (transition !== undefined) {
      this.orders.set(order.orderId, { ...order, status: nextOrderStatus });
      if (transition === 'T23' || transition === 'T24') {
        this.outbox.push({ type: 'REFUNDED', orderId: row.orderId, refundAmount: row.refundAmount });
      } else {
        this.outbox.push({ type: 'PARTIALLY_REFUNDED', orderId: row.orderId });
      }
    }
    return { status: 'OK', result };
  }

  #replay(
    existing: MemoryRefundOpRow,
    kind: RefundOpKind,
    q: { cancellationId: string; orderId: string; amount: number; attempt: number; requestedBy?: string; approvedBy?: string },
  ): RefundOpWriteResult {
    if (
      existing.kind !== kind ||
      !sameId(existing.cancellationId, q.cancellationId) ||
      !sameId(existing.orderId, q.orderId) ||
      existing.amount !== q.amount ||
      existing.attempt !== q.attempt ||
      (q.requestedBy !== undefined && existing.requestedBy !== q.requestedBy) ||
      (q.approvedBy !== undefined && existing.approvedBy !== q.approvedBy)
    ) {
      return { status: 'CONFLICT' };
    }
    return { status: 'OK', result: existing.result as unknown as RefundOpRearmResult | RefundOpConfirmResult };
  }

  /** drizzle-cancellation의 syncApprovalStatus와 같은 규칙: 그 취소 행을 가진 승인 기록의 상태를 취소 행 전체로 다시 맞춘다 */
  #syncApprovalStatus(row: RefundOpsCancellationRow): void {
    for (const ar of this.approvalRefunds.values()) {
      const ownApproval = row.approvalId;
      const matches = (ownApproval !== null && ar.approvalId === ownApproval) || (sameId(ar.orderId, row.orderId) && ar.cancellationId === row.cancellationId);
      if (!matches) continue;
      const related = [...this.cancellations.values()].filter((c) => c.approvalId === ar.approvalId || c.cancellationId === ar.cancellationId);
      const allVoided = related.length > 0 && related.every((c) => c.status === 'VOIDED');
      const allRefunded = related.length > 0 && related.every((c) => c.status === 'REFUNDED');
      const anyRequested = related.some((c) => c.status === 'REQUESTED');
      ar.status = allVoided ? 'VOIDED' : allRefunded ? 'REFUNDED' : anyRequested ? 'REQUESTED' : 'REFUND_PENDING';
    }
  }
}
