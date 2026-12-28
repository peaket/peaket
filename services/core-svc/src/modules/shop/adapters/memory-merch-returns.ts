// 반품 뒷일의 메모리 저장소(단위 시험). 굿즈 주문 메모리 저장소의 표를 함께 쓴다.
import type { ShopOrderItem } from '../domain/merch-order.js';
import { decisionsFor, isReturnAccepted, mayBeLateRefund, type MerchReturnFact, type MerchReturnStore, planReturnRefund, rejectionOf, RETURN_ARRIVAL_DELAY_MS, type ReturnDecision, type ReturnUpdate, statusAfterAccept, statusAfterDeny } from '../domain/merch-return.js';
import type { RefundRow } from '../domain/merch-ports.js';
import { factOf } from './db/drizzle-merch-returns.js';
import type { MemoryShopOrderStore } from './memory-merch-orders.js';

export class MemoryMerchReturnStore implements MerchReturnStore {
  /** CS에 넘긴 반품(운영은 Outbox 사건) */
  readonly delayCases: string[] = [];
  /** 기한을 넘겼을 수 있어 CS에 넘긴 환급의 첫 항목 */
  readonly lateCases: string[] = [];
  readonly #lateChecked = new Set<string>();
  readonly #caseOpened = new Set<string>();

  constructor(readonly orders: MemoryShopOrderStore) {}

  #itemsOf(orderId: string): ShopOrderItem[] {
    return [...this.orders.items.values()].filter((i) => i.orderId === orderId);
  }

  #planOf(orderId: string) {
    const order = this.orders.orders.get(orderId);
    const prior = [...this.orders.refunds.values()].filter((r) => r.orderId === orderId && r.kind === 'RETURN');
    return order && planReturnRefund({ order, items: this.#itemsOf(orderId) }, prior);
  }

  async ordersToRefund(limit: number): Promise<string[]> {
    const accepted = new Set([...this.orders.items.values()].filter(isReturnAccepted).map((i) => i.orderId));
    return [...accepted].filter((id) => this.#planOf(id)).slice(0, limit);
  }

  async openRefund(orderId: string, refundId: string, nowMs: number): Promise<boolean> {
    const plan = this.#planOf(orderId);
    if (!plan) return false;
    this.orders.refunds.set(refundId, {
      refundId,
      orderId,
      paymentId: this.orders.orders.get(orderId)!.paymentId,
      ...plan,
      reason: 'RETURN',
      status: 'REQUESTED',
      createdAtMs: nowMs,
      alerted: false,
      kind: 'RETURN',
      attempts: 0,
      nextAtMs: nowMs,
      accountRequiredAtMs: null,
      failReason: null,
      resolvedAtMs: null,
      refundAttempt: 0,
      firstRefundId: refundId,
    });
    for (const itemId of plan.itemIds) this.orders.refundItems.set(`${refundId}|${itemId}`, { refundId, itemId, resolvedAtMs: null });
    return true;
  }

  async openDelayCases(nowMs: number, limit: number): Promise<number> {
    const due = [...this.orders.items.values()]
      .filter((i) => i.status === 'RETURN_REQUESTED' && !this.#caseOpened.has(i.itemId) && (i.ticketLinked || (i.returnRequestedAt?.getTime() ?? nowMs) <= nowMs - RETURN_ARRIVAL_DELAY_MS))
      .slice(0, limit);
    for (const i of due) {
      this.#caseOpened.add(i.itemId);
      this.delayCases.push(i.itemId);
    }
    return due.length;
  }

  async openLateRefundCases(_nowMs: number, limit: number): Promise<number> {
    const seen = [...this.orders.refunds.values()].filter((r) => r.kind === 'RETURN' && r.status === 'CANCELLED' && !this.#lateChecked.has(r.refundId)).slice(0, limit);
    const late = seen.filter((r) => mayBeLateRefund(Math.max(...r.itemIds.map((id) => this.orders.items.get(id)!.returnReceivedAt!.getTime())), r.resolvedAtMs!));
    for (const r of seen) this.#lateChecked.add(r.refundId);
    this.lateCases.push(...late.map((r) => r.itemIds[0]!));
    return late.length;
  }

  async find(itemId: string): Promise<MerchReturnFact | undefined> {
    const i = this.orders.items.get(itemId);
    if (!i?.returnRequestedAt) return undefined;
    const refund = (await this.refundsOf(i.orderId)).find((r) => r.kind === 'RETURN' && r.itemIds.includes(itemId));
    return factOf(i, this.orders.orders.get(i.orderId)!.orderNumber, refund);
  }

  async decide(d: { itemId: string; decision: ReturnDecision; nowMs: number }): Promise<'OK' | 'NOT_FOUND' | 'CONFLICT'> {
    const i = this.orders.items.get(d.itemId);
    if (!i?.returnRequestedAt) return 'NOT_FOUND';
    if (d.decision === 'ACCEPT' ? i.returnAcceptedAt : i.returnResolvedAt) return 'OK';
    if (!decisionsFor(i).includes(d.decision)) return 'CONFLICT';
    const now = new Date(d.nowMs);
    if (d.decision === 'DENY') Object.assign(i, { status: statusAfterDeny(i), returnResolvedAt: now });
    else Object.assign(i, { status: statusAfterAccept(i.status), returnAcceptedAt: now, returnReceivedAt: i.returnReceivedAt ?? now });
    return 'OK';
  }

  async refundsOf(orderId: string): Promise<RefundRow[]> {
    const all = [...this.orders.refunds.values()].filter((r) => r.orderId === orderId);
    return all.filter((r) => !all.some((n) => n.replacesRefundId === r.refundId)).sort((a, b) => a.createdAtMs - b.createdAtMs).map((r) => ({ ...r, refundedAtMs: r.status === 'CANCELLED' ? r.resolvedAtMs : null }));
  }

  async updatesSince(sinceMs: number, limit: number): Promise<ReturnUpdate[]> {
    const accountOf = (orderId: string) => this.orders.orders.get(orderId)!.accountId;
    const out: ReturnUpdate[] = [];
    for (const i of this.orders.items.values()) {
      const base = { targetId: i.itemId, orderId: i.orderId, accountId: accountOf(i.orderId) };
      if (i.status === 'DISPUTED' && !i.returnAcceptedAt && rejectionOf(i.rejectReason) && (i.returnReceivedAt?.getTime() ?? 0) >= sinceMs) out.push({ ...base, result: 'REJECTED' });
      if ((i.returnResolvedAt?.getTime() ?? 0) >= sinceMs) out.push({ ...base, result: 'DENIED' });
    }
    for (const r of this.orders.refunds.values()) {
      if (r.kind !== 'RETURN' || (r.resolvedAtMs ?? 0) < sinceMs) continue;
      const result = r.status === 'CANCELLED' ? 'REFUNDED' : r.failReason === 'REFUND_ACCOUNT_REQUIRED' ? 'ACCOUNT_REQUIRED' : undefined;
      if (result) out.push({ targetId: r.refundId, orderId: r.orderId, accountId: accountOf(r.orderId), result });
    }
    return out.slice(0, limit);
  }
}
