// 결제대금예치 맞추기의 메모리 저장소(단위 시험). 굿즈 주문 메모리 저장소의 표를 함께 쓴다.
import { awaitsPurchaseConfirmation, type EscrowDue, type EscrowUpdate, type MerchEscrowStore } from '../domain/merch-escrow.js';
import { shipmentOf } from './db/drizzle-merch-escrow.js';
import type { MemoryShopOrderStore } from './memory-merch-orders.js';

export class MemoryMerchEscrowStore implements MerchEscrowStore {
  readonly nextAt = new Map<string, Date | null>();

  constructor(private readonly orders: MemoryShopOrderStore) {}

  async due(nowMs: number, limit: number): Promise<EscrowDue[]> {
    return [...this.orders.orders.values()]
      .filter((o) => o.status === 'PAID' && awaitsPurchaseConfirmation(o) && (this.nextAt.get(o.orderId)?.getTime() ?? 0) <= nowMs)
      .map((o) => ({ orderId: o.orderId, items: [...this.orders.items.values()].filter((i) => i.orderId === o.orderId) }))
      .filter(({ items }) => items.some((i) => i.status !== 'CANCELLED' && i.status !== 'REFUNDED'))
      .slice(0, limit)
      .map(({ orderId, items }) => ({ orderId, shipments: items.flatMap((i) => (i.trackingNo && i.shippedAt ? shipmentOf({ itemId: i.itemId, productId: i.productId, tracking: i.trackingNo, shippedAtMs: i.shippedAt.getTime() }) : [])) }));
  }

  async apply(orderId: string, u: EscrowUpdate, nowMs: number): Promise<void> {
    const order = this.orders.orders.get(orderId)!;
    Object.assign(order, { escrow: u.escrow, escrowCheckedAt: order.escrowCheckedAt ?? new Date(nowMs), purchaseConfirmedAt: order.purchaseConfirmedAt ?? u.confirmedAt });
    this.nextAt.set(orderId, u.nextAt);
    for (const d of u.delivered) {
      const item = this.orders.items.get(d.itemId);
      if (!item || item.deliveredAt) continue;
      item.deliveredAt = d.at;
      if (item.status === 'SHIPPED') item.status = 'DELIVERED';
    }
  }

  async postpone(orderId: string, untilMs: number): Promise<void> {
    this.nextAt.set(orderId, new Date(untilMs));
  }
}
