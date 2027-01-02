// 파트너 배송·반품 처리 PostgreSQL 저장소(core_app, SCR-023, FR-024, BAT-610 잔여).
// 주문 항목 행을 FOR UPDATE로 잠그고 출발 상태일 때만 바꾼다. 판(If-Match)은 표에 칸이 없어 행의 xmin을 쓴다(계약의 version).
// 파트너 쓰기의 멱등 기록은 플랫폼 IdempotencyStore를 같은 트랜잭션의 첫 쓰기로 쓰고, 결과 참조에는 처음 응답 JSON을 담는다.
import { sql, type SQL } from 'drizzle-orm';
import { type Clock, type Database, type DbTransaction, IdempotencyStore, type IdempotencyRequest, uuidv7, writeOutbox } from '@peaket/platform';
import { assertArrivalConfirmationAllowed, assertArrivalRejectionAllowed, assertReturnShipmentAllowed, assertShipmentAllowed, legacyOrderNumberOf, merchItemStateConflict, orderNotFound } from '../../domain/merch-order.js';
import type { DeliveryExportedEvent, DeliveryViewedEvent } from '../../domain/merch-delivery-access.js';
import type {
  DeliveryView,
  ItemRefund,
  OrderShipmentOutcome,
  OrderShipmentWrite,
  PartnerItemFilter,
  PartnerItemPage,
  PartnerItemRow,
  PartnerItemState,
  PartnerPickupResult,
  PartnerShipmentOutcome,
  PartnerStats,
  PartnerStatsQuery,
  ShipmentImportResult,
  ShipmentImportRow,
  ShipmentWrite,
  ShippableItem,
  TrackingWrite,
} from '../../domain/merch-partner.js';
import { deliveryViewOf, judgeOrderShipment, optionSummaryOf, planShipmentImport, storedTracking, TRACKING_REUSE_MS, trackingPartsOf } from '../../domain/merch-partner.js';
import type { MerchPartnerStore } from '../../domain/merch-partner-ports.js';
import { deliveryAccessOutboxRow } from '../delivery-access-outbox.js';
import { caseRequestOutbox } from '../../../support/index.js';
import { MERCH_RETURN_CASE } from '../../domain/merch-return.js';
import { itemOf } from './drizzle-merch-orders.js';

type Row = Record<string, unknown>;
const rowsOf = (r: { rows: unknown[] }): Row[] => r.rows as Row[];
const n = (v: unknown): number => Number(v);
const s = (v: unknown): string => String(v);
const d = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)));

/** 항목 + 주문의 파트너 화면 값. 조회 SQL은 아래 ITEM_SELECT 모양을 쓴다 */
const ITEM_SELECT = sql`
  select i.*, i.xmin::text::bigint as version,
         o.id as partner_order_id, o.order_number as partner_order_number, o.ordered_at as partner_ordered_at, o.escrow as partner_escrow,
         o.recipient_name as partner_recipient_name, o.recipient_phone as partner_recipient_phone,
         o.delivery_address as partner_delivery_address,
         (select jsonb_agg(jsonb_build_object('kind', r.kind, 'status', r.status, 'failReason', r.fail_reason) order by r.created_at, r.id)
            from merch_refund r where r.order_id = o.id and i.id = any(r.item_ids)) as partner_refunds
  from merch_order_item i join merch_order o on o.id = i.order_id`;

function partnerRowOf(r: Row): PartnerItemRow {
  const item = itemOf(r);
  return {
    item,
    orderNumber: (r.partner_order_number as string | null) ?? legacyOrderNumberOf(item.orderId),
    version: n(r.version),
    orderedAt: d(r.partner_ordered_at),
    escrow: r.partner_escrow === true,
    recipientName: (r.partner_recipient_name as string | null) ?? null,
    recipientPhone: (r.partner_recipient_phone as string | null) ?? null,
    deliveryAddress: (r.partner_delivery_address as string | null) ?? null,
    refunds: (r.partner_refunds as ItemRefund[] | null) ?? [],
  };
}

function stateOf(r: Row, itemId: string, orderId: string): PartnerItemState {
  const tracking = trackingPartsOf((r.tracking_no as string | null) ?? null);
  return {
    itemId,
    orderId,
    version: n(r.version),
    status: r.status as PartnerItemState['status'],
    trackingCarrier: tracking.carrier,
    trackingNo: tracking.number,
    returnReceivedAt: r.return_received_at === null || r.return_received_at === undefined ? null : d(r.return_received_at).toISOString(),
  };
}

/**
 * 항목 목록의 커서(키셋 페이지네이션). 마지막 줄의 (주문 시각, 항목 ID)를 base64url 글자로 담는다.
 * OFFSET을 쓰지 않으므로 앞에 줄이 더해져도 다음 쪽이 밀리지 않는다. 모양이 깨진 커서는 undefined(첫 쪽)다.
 */
const encodeItemCursor = (row: PartnerItemRow): string => Buffer.from(`${row.orderedAt.getTime()}:${row.item.itemId}`).toString('base64url');
const decodeItemCursor = (c: string): { at: number; id: string } | undefined => {
  try {
    const [at, id] = Buffer.from(c, 'base64url').toString('utf8').split(':');
    const t = Number(at);
    return Number.isSafeInteger(t) && id ? { at: t, id } : undefined;
  } catch {
    return undefined;
  }
};
/** 통계 목록의 커서: 마지막 줄의 (주문 수, 상품 ID). 정렬이 주문 수 내림차순이라 이 두 값이 자리를 정한다 */
const encodeStatsCursor = (row: { orderCount: number; productId: string }): string => Buffer.from(`${row.orderCount}:${row.productId}`).toString('base64url');
const decodeStatsCursor = (c: string): { count: number; id: string } | undefined => {
  try {
    const [count, id] = Buffer.from(c, 'base64url').toString('utf8').split(':');
    const k = Number(count);
    return Number.isSafeInteger(k) && id ? { count: k, id } : undefined;
  } catch {
    return undefined;
  }
};

/** 항목 페이지·내려받기의 WHERE 조각(주문 PAID, 테넌트, 고른 조건) */
function itemWhere(q: PartnerItemFilter): SQL {
  return sql`
    i.promoter_id = ${q.promoterId} and o.promoter_id = ${q.promoterId} and o.status = 'PAID'
    ${q.status === undefined ? sql`` : sql`and i.status = any(${sql.param([...q.status])}::text[])`}
    ${q.fulfillment === undefined ? sql`` : sql`and i.fulfillment = ${q.fulfillment}`}
    ${q.productId === undefined ? sql`` : sql`and i.product_id = ${q.productId}`}
    ${q.orderNumber === undefined ? sql`` : sql`and o.order_number = ${q.orderNumber}`}
    ${q.fromMs === undefined ? sql`` : sql`and o.ordered_at >= ${new Date(q.fromMs)}`}
    ${q.toMsExclusive === undefined ? sql`` : sql`and o.ordered_at < ${new Date(q.toMsExclusive)}`}`;
}

export class DrizzleMerchPartnerStore implements MerchPartnerStore {
  readonly #idem: IdempotencyStore;

  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
  ) {
    this.#idem = new IdempotencyStore({ clock });
  }

  async itemPage(q: PartnerItemFilter): Promise<PartnerItemPage> {
    const after = q.cursor === undefined ? undefined : decodeItemCursor(q.cursor);
    const cursor = after === undefined ? sql`` : sql`and (o.ordered_at < ${new Date(after.at)} or (o.ordered_at = ${new Date(after.at)} and i.id < ${after.id}))`;
    const rows = rowsOf(
      await this.db.db.execute(sql`
        ${ITEM_SELECT}
        where ${itemWhere(q)} ${cursor}
        order by o.ordered_at desc, i.id desc limit ${q.limit + 1}`),
    ).map(partnerRowOf);
    const items = rows.slice(0, q.limit);
    return { items, nextCursor: rows.length > q.limit && items.length > 0 ? encodeItemCursor(items[items.length - 1]!) : null };
  }

  async stats(q: PartnerStatsQuery): Promise<PartnerStats> {
    // 통계의 하루 경계는 KST 달력 날짜다. UTC 시각에 9시간을 더해 날짜로 자른다
    // (openapi listPartnerMerchOrderStats의 from·to가 '주문 날짜(KST)'다).
    // 부가 상품(ticket_linked)은 굿즈 통계에서 뺀다. 취소·환급된 항목은 수량 합에서 빼되 취소 수로 센다.
    // 공연은 회차 표에서 잇는다. 남의 공연과 없는 공연은 회차가 하나도 걸리지 않아 똑같이 0건이다
    const ofProduction =
      q.linkedProductionId === undefined
        ? sql``
        : sql`and o.event_id in (select e.id from event e where e.production_id = ${q.linkedProductionId} and e.promoter_id = ${q.promoterId})`;
    const common = sql`
      o.promoter_id = ${q.promoterId} and o.status = 'PAID' and o.fulfillment in ('DELIVERY', 'PICKUP')
      and o.ordered_at >= ${new Date(q.fromMs)} and o.ordered_at < ${new Date(q.toMsExclusive)}
      and i.ticket_linked = false
      ${ofProduction}`;
    const totalsRow =
      rowsOf(
        await this.db.db.execute(sql`
          select count(distinct o.id)::int as order_count,
                 coalesce(sum(case when i.status not in ('CANCELLED', 'REFUNDED') then i.quantity else 0 end), 0)::int as quantity,
                 count(distinct o.id) filter (where o.fulfillment = 'DELIVERY')::int as delivery_order_count,
                 count(distinct o.id) filter (where o.fulfillment = 'PICKUP')::int as pickup_order_count,
                 count(*) filter (where i.status in ('CANCELLED', 'REFUNDED') or i.return_received_at is not null)::int as cancel_return_count
          from merch_order o join merch_order_item i on i.order_id = o.id
          where ${common}`),
      )[0] ?? {};
    const daily = rowsOf(
      await this.db.db.execute(sql`
        select ((o.ordered_at at time zone 'UTC') + interval '9 hours')::date::text as date,
               count(distinct o.id)::int as order_count
        from merch_order o
        where o.promoter_id = ${q.promoterId} and o.status = 'PAID' and o.fulfillment in ('DELIVERY', 'PICKUP')
          and o.ordered_at >= ${new Date(q.fromMs)} and o.ordered_at < ${new Date(q.toMsExclusive)}
          ${ofProduction}
          and exists (select 1 from merch_order_item g where g.order_id = o.id and g.ticket_linked = false)
        group by 1 order by 1`),
    ).map((r) => ({ date: s(r.date), orderCount: n(r.order_count) }));
    const after = q.cursor === undefined ? undefined : decodeStatsCursor(q.cursor);
    const cursor = after === undefined ? sql`` : sql`where (s.order_count < ${after.count} or (s.order_count = ${after.count} and s.product_id::text > ${after.id}))`;
    const rows = rowsOf(
      await this.db.db.execute(sql`
        select * from (
          select i.product_id,
                 (array_agg(i.product_name order by o.ordered_at desc))[1] as product_name,
                 count(distinct o.id)::int as order_count,
                 coalesce(sum(case when i.status not in ('CANCELLED', 'REFUNDED') then i.quantity else 0 end), 0)::int as quantity,
                 coalesce(sum(case when i.status not in ('CANCELLED', 'REFUNDED') and i.fulfillment = 'DELIVERY' then i.quantity else 0 end), 0)::int as delivery_quantity,
                 coalesce(sum(case when i.status not in ('CANCELLED', 'REFUNDED') and i.fulfillment = 'PICKUP' then i.quantity else 0 end), 0)::int as pickup_quantity,
                 count(*) filter (where i.status in ('CANCELLED', 'REFUNDED'))::int as cancel_count,
                 count(*) filter (where i.return_received_at is not null)::int as return_count
          from merch_order o join merch_order_item i on i.order_id = o.id
          where ${common}
          group by i.product_id
        ) s ${cursor}
        order by s.order_count desc, s.product_id limit ${q.limit + 1}`),
    ).map((r) => ({
      productId: s(r.product_id),
      productName: s(r.product_name),
      orderCount: n(r.order_count),
      quantity: n(r.quantity),
      deliveryQuantity: n(r.delivery_quantity),
      pickupQuantity: n(r.pickup_quantity),
      cancelCount: n(r.cancel_count),
      returnCount: n(r.return_count),
    }));
    const items = rows.slice(0, q.limit);
    return {
      totals: {
        orderCount: n(totalsRow.order_count),
        quantity: n(totalsRow.quantity),
        deliveryOrderCount: n(totalsRow.delivery_order_count),
        pickupOrderCount: n(totalsRow.pickup_order_count),
        cancelReturnCount: n(totalsRow.cancel_return_count),
      },
      daily,
      items,
      nextCursor: rows.length > q.limit && items.length > 0 ? encodeStatsCursor(items[items.length - 1]!) : null,
    };
  }

  async viewDelivery(q: { promoterId: string; orderId: string; nowMs: number }, access: DeliveryViewedEvent): Promise<DeliveryView> {
    const outboxRow = deliveryAccessOutboxRow(access);
    return this.db.transaction(async (tx) => {
      const rows = rowsOf(
        await tx.execute(sql`
          ${ITEM_SELECT}
          where o.id = ${q.orderId} and o.promoter_id = ${q.promoterId} and i.promoter_id = ${q.promoterId}
            and o.status = 'PAID'`),
      ).map(partnerRowOf);
      const order = rows[0];
      const view = deliveryViewOf(order && { ...order, orderId: q.orderId, fulfillment: order.item.fulfillment, status: 'PAID', items: rows.map((r) => r.item) }, q.nowMs);
      if (view.kind === 'found') await writeOutbox(tx, this.clock, [outboxRow]);
      return view;
    });
  }

  async recordExport(access: DeliveryExportedEvent): Promise<void> {
    const outboxRow = deliveryAccessOutboxRow(access);
    await this.db.transaction((tx) => writeOutbox(tx, this.clock, [outboxRow]));
  }

  /**
   * 송장 등록(I3). 항목을 잠그고 READY·SHIPPED일 때만 쓴다. 보낸 판이 있으면 지금 판(xmin)과 같아야 한다.
   * READY면 SHIPPED로 옮기고, SHIPPED면 송장 값만 고친다(잘못 넣은 송장 고치기).
   */
  async setShipment(i: ShipmentWrite): Promise<PartnerShipmentOutcome> {
    return this.db.transaction(async (tx) => {
      const locked = await this.#locked(tx, i.promoterId, i.itemId);
      if (!locked) return { kind: 'not-found' };
      try {
        assertShipmentAllowed({ fulfillment: locked.fulfillment, status: locked.status });
      } catch {
        return { kind: 'state-conflict' };
      }
      if (i.expectedVersion !== undefined && i.expectedVersion !== locked.version) return { kind: 'version-mismatch' };
      const updated = rowsOf(
        await tx.execute(sql`
          update merch_order_item set tracking_no = ${storedTracking(i.carrier, i.trackingNo)},
            shipped_at = coalesce(shipped_at, ${new Date(i.nowMs)}),
            status = case when status = 'READY' then 'SHIPPED' else status end
          where id = ${i.itemId}
          returning status, tracking_no, return_received_at, xmin::text::bigint as version`),
      )[0]!;
      // 예치 주문이면 다음 바퀴에 결제사에도 송장을 알린다(ADR-0632)
      await tx.execute(sql`update merch_order set escrow_next_at = null where id = ${locked.orderId} and pg_store = 'ESCROW' and escrow_next_at is not null`);
      return { kind: 'updated', state: stateOf(updated, i.itemId, locked.orderId) };
    });
  }

  async setOrderShipment(i: OrderShipmentWrite): Promise<OrderShipmentOutcome> {
    return this.db.transaction(async (tx) => {
      const orderItems = await this.#shippable(tx, i.promoterId, sql`i.order_id = ${i.orderId}`, 'lock');
      const judged = judgeOrderShipment(orderItems, i);
      if (judged !== 'write' && judged !== 'unchanged') return { kind: judged };
      const itemIds = i.items.map((x) => x.itemId);
      if (judged === 'write') {
        const tracking = storedTracking(i.carrier, i.trackingNo);
        const usedBy = i.sharedBox ? undefined : await this.#otherOrderUsing(tx, i, tracking);
        if (usedBy !== undefined) return { kind: 'tracking-in-use', orderNumber: usedBy };
        await this.#writeTracking(tx, itemIds.map((itemId) => ({ itemId, orderId: i.orderId, tracking })), i.nowMs);
      }
      const now = rowsOf(
        await tx.execute(sql`
          select id, status, tracking_no, return_received_at, xmin::text::bigint as version
          from merch_order_item where id = any(${sql.param(itemIds)}::uuid[]) order by id`),
      );
      return { kind: 'updated', items: now.map((r) => stateOf(r, s(r.id), i.orderId)) };
    });
  }

  /** 같은 판매자의 다른 주문이 최근에 이 송장을 썼으면 그 주문 번호(merch_order_item_tracking_idx) */
  async #otherOrderUsing(tx: DbTransaction, i: OrderShipmentWrite, tracking: string): Promise<string | undefined> {
    const [used] = rowsOf(
      await tx.execute(sql`
        select o.id, o.order_number from merch_order_item i join merch_order o on o.id = i.order_id
        where i.promoter_id = ${i.promoterId} and i.tracking_no = ${tracking} and i.order_id <> ${i.orderId}
          and i.shipped_at >= ${new Date(i.nowMs - TRACKING_REUSE_MS)}
        limit 1`),
    );
    return used && ((used.order_number as string | null) ?? legacyOrderNumberOf(s(used.id)));
  }

  async setReturnShipment(i: ShipmentWrite): Promise<PartnerShipmentOutcome> {
    return this.db.transaction(async (tx) => {
      const locked = await this.#locked(tx, i.promoterId, i.itemId);
      if (!locked) return { kind: 'not-found' };
      try {
        assertReturnShipmentAllowed(locked);
      } catch {
        return { kind: 'state-conflict' };
      }
      if (i.expectedVersion !== undefined && i.expectedVersion !== locked.version) return { kind: 'version-mismatch' };
      const updated = rowsOf(
        await tx.execute(sql`
          update merch_order_item set return_tracking_no = ${storedTracking(i.carrier, i.trackingNo)}
          where order_id = ${locked.orderId} and return_requested_at = ${locked.returnRequestedAt} and status = 'RETURN_REQUESTED'
          returning id, status, tracking_no, return_received_at, xmin::text::bigint as version`),
      ).find((r) => String(r.id) === i.itemId)!;
      return { kind: 'updated', state: stateOf(updated, i.itemId, locked.orderId) };
    });
  }

  /**
   * 반품 도착 확인(I11). 같은 멱등 키로 다시 오면 처음 응답을 그대로 돌려준다(IdempotencyStore가 같은 트랜잭션에 기록).
   * 도착 상태는 RETURN_REQUESTED뿐이라 그 밖은 409다.
   */
  async receiveArrival(once: IdempotencyRequest, i: { promoterId: string; itemId: string; buyerPaidShipping?: boolean; nowMs: number }): Promise<PartnerItemState> {
    return this.db.transaction((tx) =>
      this.#idem.run(tx, once, {
        execute: async () => {
          const locked = await this.#locked(tx, i.promoterId, i.itemId);
          if (!locked) throw orderNotFound();
          assertArrivalConfirmationAllowed(locked);
          const updated = rowsOf(
            await tx.execute(sql`
              update merch_order_item set status = 'RETURN_RECEIVED', return_received_at = ${new Date(i.nowMs)}
              where id = ${i.itemId}
              returning status, tracking_no, return_received_at, xmin::text::bigint as version`),
          )[0]!;
          // 구매자가 택배비를 냈으면 함께 요청한(한 상자로 온) 항목 모두에서 반품 배송비를 빼지 않는다(ADR-0539 결정 5)
          if (i.buyerPaidShipping) await tx.execute(sql`update merch_order_item set return_fee = 0 where order_id = ${locked.orderId} and return_requested_at = ${locked.returnRequestedAt}`);
          const state = stateOf(updated, i.itemId, locked.orderId);
          return { resultRef: JSON.stringify(state), value: state };
        },
        replay: async (ref) => JSON.parse(ref) as PartnerItemState,
      }),
    );
  }

  /**
   * 반품 거절(I13). 거절 사유·근거를 DISPUTED로 남긴다. 같은 트랜잭션에서 CS에 분쟁 건을 요청한다.
   * 환급을 만든 항목(결제사가 거절했어도)과 CS가 인정한 반품은 되돌릴 수 없어 409다.
   */
  async rejectArrival(
    once: IdempotencyRequest,
    i: { promoterId: string; itemId: string; reasonCode: 'DAMAGED_BY_BUYER' | 'VALUE_LOST_BY_USE'; evidence: string; nowMs: number },
  ): Promise<PartnerItemState> {
    return this.db.transaction((tx) =>
      this.#idem.run(tx, once, {
        execute: async () => {
          const locked = await this.#locked(tx, i.promoterId, i.itemId);
          if (!locked) throw orderNotFound();
          const started = rowsOf(await tx.execute(sql`select 1 from merch_refund where order_id = ${locked.orderId} and ${i.itemId}::uuid = any(item_ids) and (kind = 'RETURN' or status in ('REQUESTED', 'CANCEL_PENDING')) limit 1`)).length > 0;
          assertArrivalRejectionAllowed(locked, started || !!locked.returnAcceptedAt);
          const updated = rowsOf(
            await tx.execute(sql`
              update merch_order_item set status = 'DISPUTED',
                return_received_at = coalesce(return_received_at, ${new Date(i.nowMs)}),
                reject_reason = ${JSON.stringify({ reasonCode: i.reasonCode, evidence: i.evidence, rejectedAt: new Date(i.nowMs).toISOString() })}
              where id = ${i.itemId}
              returning status, tracking_no, return_received_at, event_id, xmin::text::bigint as version`),
          )[0]!;
          await writeOutbox(tx, this.clock, [caseRequestOutbox({ eventKey: uuidv7(this.clock), kind: 'DISPUTE', sourceId: i.itemId, category: MERCH_RETURN_CASE, followUp: false, createdAtMs: i.nowMs, eventId: updated.event_id as string | null })]);
          const state = stateOf(updated, i.itemId, locked.orderId);
          return { resultRef: JSON.stringify(state), value: state };
        },
        replay: async (ref) => JSON.parse(ref) as PartnerItemState,
      }),
    );
  }

  /**
   * 현장 수령(교환권 확인). 주문과 그 항목을 잠그고, PAID 현장 수령 주문의 READY 항목만 PICKED_UP으로 옮긴다.
   * 이미 수령한 항목이 섞여 있으면 남은 READY만 옮기고, 옮길 것이 없으면 409다.
   */
  async pickup(once: IdempotencyRequest, i: { promoterId: string; orderId: string; nowMs: number }): Promise<PartnerPickupResult> {
    return this.db.transaction((tx) =>
      this.#idem.run(tx, once, {
        execute: async () => {
          const orders = rowsOf(
            await tx.execute(sql`select id, promoter_id, fulfillment, status from merch_order where id = ${i.orderId} for update`),
          );
          const order = orders[0];
          if (!order || s(order.promoter_id) !== i.promoterId || s(order.fulfillment) !== 'PICKUP') throw orderNotFound();
          const all = rowsOf(
            await tx.execute(sql`
              select i.*, i.xmin::text::bigint as version from merch_order_item i
              where i.order_id = ${i.orderId} and i.fulfillment = 'PICKUP' order by i.id for update of i`),
          ).map(itemOf);
          if (all.length === 0) throw orderNotFound();
          if (s(order.status) !== 'PAID') throw merchItemStateConflict();
          // 취소·환급된 항목은 교환권 대상이 아니다. 남은 항목이 모두 이미 수령됐으면 409다
          const items = all.filter((x) => x.status !== 'CANCELLED' && x.status !== 'REFUNDED');
          if (items.length === 0) throw merchItemStateConflict();
          if (!items.some((x) => x.status === 'READY')) throw merchItemStateConflict();
          if (items.some((x) => x.status !== 'READY' && x.status !== 'PICKED_UP')) throw merchItemStateConflict();
          const ready = items.filter((x) => x.status === 'READY').map((x) => x.itemId);
          if (ready.length > 0) {
            await tx.execute(sql`update merch_order_item set status = 'PICKED_UP', picked_up_at = ${new Date(i.nowMs)} where id = any(${sql.param(ready)}::uuid[]) and status = 'READY'`);
          }
          const result: PartnerPickupResult = {
            orderId: i.orderId,
            pickedUpAt: new Date(i.nowMs).toISOString(),
            items: items.map((x) => ({ itemId: x.itemId, productName: x.productName, optionSummary: optionSummaryOf(x), quantity: x.quantity, status: 'PICKED_UP' as const })),
          };
          return { resultRef: JSON.stringify(result), value: result };
        },
        replay: async (ref) => JSON.parse(ref) as PartnerPickupResult,
      }),
    );
  }

  /**
   * 송장 묶음 등록(I3 대량). 줄마다 따로 보고, 받을 수 있는 줄만 쓴다. 실패한 줄은 까닭과 함께 돌려준다.
   * 같은 송장이 이미 붙어 있으면 쓰지 않고 성공으로 센다(다시 올린 파일이 멱등 키가 달라도 결과가 같다).
   */
  async importShipments(once: IdempotencyRequest, i: { promoterId: string; rows: readonly ShipmentImportRow[]; nowMs: number }): Promise<ShipmentImportResult> {
    return this.db.transaction((tx) =>
      this.#idem.run(tx, once, {
        execute: async () => {
          const { result, writes } = planShipmentImport(i.rows, await this.#targetsOf(tx, i.promoterId, i.rows, 'lock'));
          await this.#writeTracking(tx, writes, i.nowMs);
          return { resultRef: JSON.stringify(result), value: result };
        },
        replay: async (ref) => JSON.parse(ref) as ShipmentImportResult,
      }),
    );
  }

  async previewShipments(i: { promoterId: string; rows: readonly ShipmentImportRow[] }): Promise<ShipmentImportResult> {
    return this.db.transaction(async (tx) => planShipmentImport(i.rows, await this.#targetsOf(tx, i.promoterId, i.rows, 'read')).result);
  }

  /** 파일의 줄들이 가리키는 항목. 한 파일의 줄은 모두 주문 번호이거나 모두 항목 번호다 */
  async #targetsOf(tx: DbTransaction, promoterId: string, rows: readonly ShipmentImportRow[], mode: 'lock' | 'read'): Promise<ShippableItem[]> {
    const ids = [...new Set(rows.flatMap(({ target }) => (target.id === null ? [] : [target.id])))];
    if (ids.length === 0) return [];
    const isByOrder = rows[0]!.target.by === 'order';
    return this.#shippable(tx, promoterId, isByOrder ? sql`o.order_number = any(${sql.param(ids)}::text[])` : sql`i.id = any(${sql.param(ids)}::uuid[])`, mode);
  }

  /** 소속 파트너의 결제된 주문의 항목. 늘 ID 순서로 잠가 두 요청이 서로 엇갈려 잠그지 않는다 */
  async #shippable(tx: DbTransaction, promoterId: string, where: SQL, mode: 'lock' | 'read'): Promise<(ShippableItem & { version: number })[]> {
    const rows = rowsOf(
      await tx.execute(sql`
        select i.id, i.order_id, i.fulfillment, i.status, i.tracking_no, i.xmin::text::bigint as version, o.order_number
        from merch_order_item i join merch_order o on o.id = i.order_id
        where i.promoter_id = ${promoterId} and o.promoter_id = ${promoterId} and o.status = 'PAID' and ${where}
        order by i.id ${mode === 'lock' ? sql`for update of i` : sql``}`),
    );
    return rows.map((r) => ({
      itemId: s(r.id),
      orderId: s(r.order_id),
      orderNumber: (r.order_number as string | null) ?? legacyOrderNumberOf(s(r.order_id)),
      fulfillment: s(r.fulfillment) as ShippableItem['fulfillment'],
      status: s(r.status) as ShippableItem['status'],
      tracking: (r.tracking_no as string | null) ?? null,
      version: n(r.version),
    }));
  }

  /** 이미 잠근 항목에 송장을 쓰고 READY면 SHIPPED로 옮긴다. 예치 주문이면 다음 바퀴에 결제사에도 알린다(ADR-0632) */
  async #writeTracking(tx: DbTransaction, writes: readonly TrackingWrite[], nowMs: number): Promise<void> {
    if (writes.length === 0) return;
    await tx.execute(sql`
      update merch_order_item i set tracking_no = w.tracking,
        shipped_at = coalesce(i.shipped_at, ${new Date(nowMs)}),
        status = case when i.status = 'READY' then 'SHIPPED' else i.status end
      from unnest(${sql.param(writes.map((w) => w.itemId))}::uuid[], ${sql.param(writes.map((w) => w.tracking))}::text[]) as w(id, tracking)
      where i.id = w.id and i.status in ('READY', 'SHIPPED')`);
    const orderIds = [...new Set(writes.map((w) => w.orderId))];
    await tx.execute(sql`update merch_order set escrow_next_at = null where id = any(${sql.param(orderIds)}::uuid[]) and pg_store = 'ESCROW' and escrow_next_at is not null`);
  }

  /** 소속 파트너의 PAID 주문 항목 하나를 잠그고 읽는다. 없거나 다른 테넌트면 undefined */
  async #locked(tx: DbTransaction, promoterId: string, itemId: string): Promise<(ShopItemLock & { orderId: string; version: number }) | undefined> {
    const rows = rowsOf(
      await tx.execute(sql`
        select i.id, i.order_id, i.promoter_id, i.fulfillment, i.status, i.ticket_linked, i.return_requested_at, i.return_accepted_at, i.xmin::text::bigint as version
        from merch_order_item i join merch_order o on o.id = i.order_id
        where i.id = ${itemId} and i.promoter_id = ${promoterId} and o.promoter_id = ${promoterId} and o.status = 'PAID'
        for update of i`),
    );
    const r = rows[0];
    if (!r) return undefined;
    return {
      orderId: s(r.order_id),
      version: n(r.version),
      fulfillment: s(r.fulfillment) as ShopItemLock['fulfillment'],
      status: s(r.status) as ShopItemLock['status'],
      ticketLinked: r.ticket_linked === true,
      returnRequestedAt: r.return_requested_at ? d(r.return_requested_at) : null,
      returnAcceptedAt: r.return_accepted_at ? d(r.return_accepted_at) : null,
    };
  }
}

interface ShopItemLock {
  fulfillment: 'DELIVERY' | 'PICKUP' | 'WALLET';
  status: PartnerItemState['status'];
  ticketLinked: boolean;
  returnRequestedAt: Date | null;
  returnAcceptedAt: Date | null;
}
