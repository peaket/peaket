import { DEPOSIT_GRACE_MS } from '../domain/merch-order.js';
import type { MerchOrderNews, MerchOrderNewsStore, MerchReturnRequest } from '../domain/merch-order-news.js';
import type { MemoryShopOrderStore } from './memory-merch-orders.js';

/** 시험·개발 조립용. 판매자 상호는 모른다 */
export class MemoryMerchOrderNews implements MerchOrderNewsStore {
  constructor(private readonly orders: MemoryShopOrderStore) {}

  async since(sinceMs: number, limit: number): Promise<readonly MerchOrderNews[]> {
    const out: { at: number; news: MerchOrderNews }[] = [];
    for (const o of this.orders.orders.values()) {
      const base = { orderId: o.orderId, accountId: o.accountId };
      if (o.status === 'PAID' && o.paidAt && o.paidAt.getTime() >= sinceMs) out.push({ at: o.paidAt.getTime(), news: { ...base, result: 'PAID', amount: o.amount } });
      if (o.status === 'AWAITING_DEPOSIT' && o.orderedAt.getTime() >= sinceMs) {
        out.push({ at: o.orderedAt.getTime(), news: { ...base, result: 'DEPOSIT_REQUESTED', amount: o.amount, dueAt: new Date(o.stockReservedUntil.getTime() - DEPOSIT_GRACE_MS).toISOString() } });
      }
      const shipped = new Map<string, number>();
      for (const i of this.orders.items.values()) {
        const at = i.shippedAt?.getTime() ?? 0;
        if (i.orderId === o.orderId && i.trackingNo && at >= sinceMs) shipped.set(i.trackingNo, Math.min(at, shipped.get(i.trackingNo) ?? at));
      }
      for (const [trackingNo, at] of shipped) out.push({ at, news: { ...base, result: 'SHIPPED', trackingNo } });
      for (const r of this.orders.refunds.values()) {
        if (r.orderId !== o.orderId) continue;
        const refund = { ...base, amount: r.amount, refundId: r.refundId };
        if ((r.kind === 'SYSTEM' || r.kind === 'UNCLAIMED') && !r.replacesRefundId && r.createdAtMs >= sinceMs) out.push({ at: r.createdAtMs, news: { ...refund, result: 'CANCELLED', reason: r.reason } });
        if (r.kind !== 'RETURN' && r.failReason === 'REFUND_ACCOUNT_REQUIRED' && (r.accountRequiredAtMs ?? 0) >= sinceMs) out.push({ at: r.accountRequiredAtMs!, news: { ...refund, result: 'REFUND_ACCOUNT_REQUIRED' } });
      }
    }
    return out.sort((a, b) => a.at - b.at).slice(0, limit).map((x) => x.news);
  }

  async returnsRequestedSince(sinceMs: number, limit: number): Promise<readonly MerchReturnRequest[]> {
    const requests = new Map<string, MerchReturnRequest>();
    for (const i of this.orders.items.values()) {
      const order = this.orders.orders.get(i.orderId);
      if (!order || i.ticketLinked || !i.returnRequestedAt || i.returnRequestedAt.getTime() < sinceMs) continue;
      requests.set(`${i.orderId}:${i.returnRequestedAt.getTime()}`, { orderId: i.orderId, orderNumber: order.orderNumber, promoterId: order.promoterId, requestedAt: i.returnRequestedAt });
    }
    return [...requests.values()].sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime()).slice(0, limit);
  }
}
