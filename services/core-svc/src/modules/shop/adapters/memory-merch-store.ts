// shop 주문·정산 원천 메모리 저장소(단위 시험·개발).
import type { MerchOrderStore } from '../domain/merch-ports.js';
import type { AttendeeRecord, MerchOrderItemRecord, MerchOrderRecord, ProductSettlementItem, RefundedOrderPage, SettledRefund, SettlementReturnFee, UnsettledOrder } from '../domain/merch.js';
import { allocateRefunds, isUnsettled, productSettlementItems, refundedOrder, unsettledOrders } from '../domain/merch.js';

export class MemoryMerchOrderStore implements MerchOrderStore {
  readonly orders = new Map<string, MerchOrderRecord>();
  readonly items = new Map<string, MerchOrderItemRecord>();
  /** 예매자 명단 시험의 이름·연락처(주문 ID). 굿즈 주문에는 구매자 칸이 없고, 운영의 명단 원천은 purchase-svc다 */
  readonly buyers = new Map<string, { buyerName: string; buyerPhone: string }>();
  /** 끝난 환급(merch_refund CANCELLED) */
  readonly refunds: SettledRefund[] = [];
  /** 정산할 반품 배송비(표시되면 statementId가 붙는다) */
  readonly returnFees: (SettlementReturnFee & { refundedOn: string; statementId?: string })[] = [];

  async insertOrder(order: MerchOrderRecord, items: readonly MerchOrderItemRecord[]): Promise<void> {
    this.orders.set(order.orderId, { ...order });
    for (const item of items) this.items.set(item.itemId, { ...item });
  }

  #attendeeRows(promoterId: string, eventId: string): AttendeeRecord[] {
    const byOrder = new Map<string, AttendeeRecord>();
    for (const item of this.items.values()) {
      if (item.promoterId !== promoterId || item.eventId !== eventId) continue;
      const order = this.orders.get(item.orderId);
      if (!order || order.status !== 'PAID') continue;
      if (item.status === 'CANCELLED' || item.status === 'REFUNDED') continue;
      const current = byOrder.get(order.orderId);
      if (current) {
        current.quantity += item.quantity;
        if (item.seatLabel) current.seatLabel = current.seatLabel ? `${current.seatLabel}, ${item.seatLabel}` : item.seatLabel;
      } else {
        byOrder.set(order.orderId, { orderId: order.orderId, eventId, buyerName: this.buyers.get(order.orderId)?.buyerName ?? '', buyerPhone: this.buyers.get(order.orderId)?.buyerPhone ?? '', seatLabel: item.seatLabel, quantity: item.quantity });
      }
    }
    return [...byOrder.values()].sort((a, b) => a.orderId.localeCompare(b.orderId));
  }

  async listAttendees(promoterId: string, eventId: string, limit: number, cursor?: string): Promise<{ items: AttendeeRecord[]; nextCursor: string | null }> {
    const after = cursor ? Buffer.from(cursor, 'base64url').toString('utf8') : '';
    const rest = this.#attendeeRows(promoterId, eventId).filter((r) => after === '' || r.orderId > after);
    const items = rest.slice(0, limit);
    // 뒤에 주문이 더 있을 때만 다음 커서를 준다. 남은 것이 정확히 limit건이면 null이다(W7-audit A2-17, docs/api/guidelines.md §3)
    const nextCursor = rest.length > limit && items.length > 0 ? Buffer.from(items[items.length - 1]!.orderId).toString('base64url') : null;
    return { items, nextCursor };
  }

  async countAttendees(promoterId: string, eventId: string): Promise<{ bookings: number; tickets: number }> {
    const rows = this.#attendeeRows(promoterId, eventId);
    return { bookings: rows.length, tickets: rows.reduce((s, r) => s + r.quantity, 0) };
  }

  async listReturnFees(to: string): Promise<SettlementReturnFee[]> {
    return this.returnFees.filter((f) => f.statementId === undefined && f.refundedOn <= to).map(({ refundId, promoterId, pg, pgStore, amount }) => ({ refundId, promoterId, pg, pgStore, amount }));
  }

  async markReturnFeesSettled(statementId: string, refundIds: readonly string[]): Promise<void> {
    for (const f of this.returnFees) if (refundIds.includes(f.refundId)) f.statementId ??= statementId;
  }

  #orders(): { order: MerchOrderRecord; items: MerchOrderItemRecord[]; refunds: SettledRefund[] }[] {
    return [...this.orders.values()].map((order) => ({
      order,
      items: [...this.items.values()].filter((i) => i.orderId === order.orderId),
      refunds: this.refunds.filter((r) => r.orderId === order.orderId),
    }));
  }

  async listUnsettledOrders(promoterId: string): Promise<UnsettledOrder[]> {
    return unsettledOrders(this.#orders().filter((o) => o.order.promoterId === promoterId));
  }

  async listSettlementItems(from: string | undefined, to: string): Promise<ProductSettlementItem[]> {
    const out = this.#orders().flatMap(({ order, items, refunds }) =>
      productSettlementItems(from === undefined ? items.filter(isUnsettled) : items, order, allocateRefunds(order, items, refunds)).filter((row) => row.basisDate <= to && (from === undefined || row.basisDate >= from)),
    );
    return out.sort((a, b) => a.basisDate.localeCompare(b.basisDate) || a.itemId.localeCompare(b.itemId));
  }

  async markSettled(statementId: string, itemIds: readonly string[]): Promise<void> {
    for (const id of itemIds) {
      const item = this.items.get(id);
      if (item && isUnsettled(item)) this.items.set(id, { ...item, statementId });
    }
  }

  async listRefundedOrders(after: { at: Date; refundId: string }, limit: number): Promise<RefundedOrderPage> {
    const refunds = this.refunds
      .filter((r) => r.refundedAt.getTime() > after.at.getTime() || (r.refundedAt.getTime() === after.at.getTime() && r.refundId > after.refundId))
      .sort((a, b) => a.refundedAt.getTime() - b.refundedAt.getTime() || a.refundId.localeCompare(b.refundId))
      .slice(0, limit);
    const ids = new Set(refunds.map((r) => r.orderId));
    return {
      refunds: refunds.map(({ refundId, orderId, refundedAt }) => ({ refundId, orderId, refundedAt })),
      orders: this.#orders().filter((o) => ids.has(o.order.orderId)).map((o) => refundedOrder(o.order, o.items, o.refunds)),
    };
  }
}
