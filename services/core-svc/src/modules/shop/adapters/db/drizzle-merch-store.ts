// shop 주문·정산 원천 Drizzle 저장소. 내부 정산 원천은 core_app으로 읽는다.
// 파트너 DB 역할(core_partner)은 굿즈 주문·주문 항목을 자기 테넌트 것만 읽기만 하고 넣기·고치기가 없다. 정산이 읽는 단가·수량·수수료율·상태를
// 파트너 경로가 바꾸지 못하게 한다. 파트너 배송·반품 처리 경로를 만들 때 줄 칸과 주지 않을 칸은 ADR-0338 결정 3·5를 따른다.
import { and, asc, eq, exists, inArray, isNull, notInArray, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Database } from '@peaket/platform';
import type { MerchOrderStore } from '../../domain/merch-ports.js';
import type { MerchItemStatus, MerchOrderItemRecord, MerchOrderRecord, MerchPg, MerchPgStore, ProductSettlementItem, RefundedOrderPage, SettledRefund, SettlementReturnFee, UnsettledOrder } from '../../domain/merch.js';
import { addDays, allocateRefunds, isUnsettled, kstDayStart, productSettlementItems, refundedOrder, unsettledOrders, UNSETTLEABLE_ITEM_STATUSES } from '../../domain/merch.js';
import { merchOrder, merchOrderItem, merchRefund } from './schema.js';

const toOrder = (row: typeof merchOrder.$inferSelect): MerchOrderRecord => ({
  orderId: row.id,
  promoterId: row.promoterId,
  eventId: row.eventId,
  status: row.status as MerchOrderRecord['status'],
  pg: row.pg as MerchPg,
  pgStore: row.pgStore as MerchPgStore,
  shippingFee: row.shippingFee,
  purchaseConfirmedAt: row.purchaseConfirmedAt,
  escrow: row.escrow,
  escrowCheckedAt: row.escrowCheckedAt,
  orderedAt: row.orderedAt,
});

const toItem = (row: typeof merchOrderItem.$inferSelect): MerchOrderItemRecord => ({
  itemId: row.id,
  orderId: row.orderId,
  promoterId: row.promoterId,
  eventId: row.eventId,
  productId: row.productId,
  productName: row.productName,
  quantity: row.quantity,
  unitAmount: row.unitAmount,
  commissionRateBp: row.commissionRateBp,
  status: row.status as MerchItemStatus,
  fulfillment: row.fulfillment as MerchOrderItemRecord['fulfillment'],
  seatLabel: row.seatLabel,
  shippedAt: row.shippedAt,
  deliveredAt: row.deliveredAt,
  pickedUpAt: row.pickedUpAt,
  returnRequestedAt: row.returnRequestedAt,
  returnResolvedAt: row.returnResolvedAt,
  refundedAmount: row.refundedAmount,
  eventEndsAt: row.eventEndsAt,
  ticketLinked: row.ticketLinked,
  statementId: row.statementId,
});

interface OrderRows {
  order: MerchOrderRecord;
  items: MerchOrderItemRecord[];
  refunds: SettledRefund[];
}

export class DrizzleMerchOrderStore implements MerchOrderStore {
  // 예매자 명단 원천(listAttendees·countAttendees)은 여기 두지 않는다. 운영은 purchase-svc 내부 HTTP다(A2-03, W7-audit A2-17)
  constructor(private readonly appDb: Database) {}

  async listSettlementItems(from: string | undefined, to: string): Promise<ProductSettlementItem[]> {
    const orders = await this.#orders(from === undefined ? this.#hasUnsettledItem() : undefined);
    // 기준일은 여러 칸으로 정해져 도메인 함수로 거른다
    const out = orders.flatMap(({ order, items, refunds }) =>
      productSettlementItems(from === undefined ? items.filter(isUnsettled) : items, order, allocateRefunds(order, items, refunds)).filter((row) => row.basisDate <= to && (from === undefined || row.basisDate >= from)),
    );
    return out.sort((a, b) => a.basisDate.localeCompare(b.basisDate) || a.itemId.localeCompare(b.itemId));
  }

  async listUnsettledOrders(promoterId: string): Promise<UnsettledOrder[]> {
    // 화면이 열릴 때마다 부르므로 판매자와 정산 여부를 질의에서 거른다(merch_order_item_unsettled_idx)
    return unsettledOrders(await this.#orders(and(eq(merchOrder.promoterId, promoterId), this.#hasUnsettledItem(promoterId))));
  }

  async markSettled(statementId: string, itemIds: readonly string[]): Promise<void> {
    await this.appDb.db
      .update(merchOrderItem)
      .set({ statementId })
      .where(and(sql`${merchOrderItem.id} = any(${sql.param([...itemIds])}::uuid[])`, isNull(merchOrderItem.statementId)));
  }

  async listReturnFees(to: string): Promise<SettlementReturnFee[]> {
    const rows = await this.appDb.db
      .select({ refundId: merchRefund.id, promoterId: merchOrder.promoterId, pg: merchOrder.pg, pgStore: merchOrder.pgStore, amount: merchRefund.returnFee })
      .from(merchRefund)
      .innerJoin(merchOrder, eq(merchOrder.id, merchRefund.orderId))
      .where(and(eq(merchRefund.status, 'CANCELLED'), sql`${merchRefund.returnFee} > 0`, isNull(merchRefund.returnFeeStatementId), sql`${merchRefund.updatedAt} < ${kstDayStart(addDays(to, 1))}`, sql`${merchOrder.pg} in ('TOSS', 'PORTONE')`))
      .orderBy(asc(merchRefund.updatedAt), asc(merchRefund.id));
    return rows.map((r) => ({ ...r, pg: r.pg as MerchPg, pgStore: r.pgStore as MerchPgStore }));
  }

  async markReturnFeesSettled(statementId: string, refundIds: readonly string[]): Promise<void> {
    await this.appDb.db
      .update(merchRefund)
      .set({ returnFeeStatementId: statementId })
      .where(and(sql`${merchRefund.id} = any(${sql.param([...refundIds])}::uuid[])`, isNull(merchRefund.returnFeeStatementId)));
  }

  async listRefundedOrders(after: { at: Date; refundId: string }, limit: number): Promise<RefundedOrderPage> {
    const refunds = await this.appDb.db
      .select({ refundId: merchRefund.id, orderId: merchRefund.orderId, refundedAt: merchRefund.updatedAt })
      .from(merchRefund)
      .where(and(eq(merchRefund.status, 'CANCELLED'), sql`(${merchRefund.updatedAt}, ${merchRefund.id}) > (${after.at.toISOString()}::timestamptz, ${after.refundId}::uuid)`))
      .orderBy(asc(merchRefund.updatedAt), asc(merchRefund.id))
      .limit(limit);
    if (refunds.length === 0) return { refunds, orders: [] };
    const orders = await this.#orders(inArray(merchOrder.id, [...new Set(refunds.map((r) => r.orderId))]));
    return { refunds, orders: orders.map((o) => refundedOrder(o.order, o.items, o.refunds)) };
  }

  /** 정산할 수 있는데 정산서에 들었다는 표시가 없는 항목이 있는 주문 */
  #hasUnsettledItem(promoterId?: string): SQL {
    const left = alias(merchOrderItem, 'unsettled_item');
    return exists(
      this.appDb.db
        .select({ one: sql`1` })
        .from(left)
        .where(and(eq(left.orderId, merchOrder.id), isNull(left.statementId), notInArray(left.status, [...UNSETTLEABLE_ITEM_STATUSES]), promoterId === undefined ? undefined : eq(left.promoterId, promoterId))),
    );
  }

  /**
   * 조건에 맞는 결제된 주문과 그 주문의 모든 항목·끝난 환급. 환급을 나누려면 이미 정산된 항목도 있어야 한다.
   * 로컬의 결제사 흉내(SIMULATOR) 주문은 정산서를 만들 수 없어 뺀다(settlement_statement_pg_check)
   */
  async #orders(where: SQL | undefined): Promise<OrderRows[]> {
    const matches = and(eq(merchOrder.status, 'PAID'), sql`${merchOrder.pg} in ('TOSS', 'PORTONE')`, where);
    const rows = await this.appDb.db.select({ item: merchOrderItem, order: merchOrder }).from(merchOrderItem).innerJoin(merchOrder, eq(merchOrder.id, merchOrderItem.orderId)).where(matches);
    if (rows.length === 0) return [];
    const byOrder = new Map<string, OrderRows>();
    for (const { item, order } of rows) {
      const group = byOrder.get(order.id) ?? { order: toOrder(order), items: [], refunds: [] };
      group.items.push(toItem(item));
      byOrder.set(order.id, group);
    }
    const refunds = await this.appDb.db
      .select({ refundId: merchRefund.id, orderId: merchRefund.orderId, itemIds: merchRefund.itemIds, amount: sql<number>`${merchRefund.amount} + ${merchRefund.returnFee}`.mapWith(Number), refundedAt: merchRefund.updatedAt })
      .from(merchRefund)
      .innerJoin(merchOrder, eq(merchOrder.id, merchRefund.orderId))
      .where(and(eq(merchRefund.status, 'CANCELLED'), matches));
    for (const r of refunds) byOrder.get(r.orderId)?.refunds.push(r);
    return [...byOrder.values()];
  }

  async insertOrder(order: MerchOrderRecord, items: readonly MerchOrderItemRecord[]): Promise<void> {
    await this.appDb.transaction(async (tx) => {
      await tx.insert(merchOrder).values({
        id: order.orderId,
        promoterId: order.promoterId,
        eventId: order.eventId,
        status: order.status,
        pg: order.pg,
        pgStore: order.pgStore,
        shippingFee: order.shippingFee,
        purchaseConfirmedAt: order.purchaseConfirmedAt,
        orderedAt: order.orderedAt,
      });
      if (items.length > 0) {
        await tx.insert(merchOrderItem).values(
          items.map((i) => ({
            id: i.itemId,
            orderId: i.orderId,
            promoterId: i.promoterId,
            eventId: i.eventId,
            productId: i.productId,
            productName: i.productName,
            quantity: i.quantity,
            unitAmount: i.unitAmount,
            commissionRateBp: i.commissionRateBp,
            status: i.status,
            fulfillment: i.fulfillment,
            seatLabel: i.seatLabel,
            ticketLinked: i.ticketLinked,
            shippedAt: i.shippedAt,
            deliveredAt: i.deliveredAt,
            pickedUpAt: i.pickedUpAt,
            returnRequestedAt: i.returnRequestedAt,
            returnResolvedAt: i.returnResolvedAt,
            refundedAmount: i.refundedAmount,
            eventEndsAt: i.eventEndsAt,
          })),
        );
      }
    });
  }
}
