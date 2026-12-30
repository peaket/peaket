// 주문 내역 읽기(OrderHistoryReads, openapi GET /v1/orders·GET /v1/orders/{orderId}, docs/frontend.md §4.1, F-07-2).
// purchase_order·order_item·order_cancellation·compensation을 읽기만 한다(주문 상태 SQL 없음). 계정 묶음(대표+흡수)으로 좁히고 EXPIRED를 뺀다.
// 목록은 (created_at, id) 내림차순 키셋이고, 어댑터는 부르는 쪽이 준 limit(보통 limit+1)만큼 준다.
// 소문자 UUID가 아닌 주문 ID는 DB에 가지 않는다(drizzle-payment-status와 같은 규칙).
import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { OrderStatus } from '../../domain/order.js';
import type { OrderHistoryCancellationRow, OrderHistoryCompensation, OrderHistoryItemRow, OrderHistoryOrder, OrderHistoryOrderDetail } from '../../domain/order-history.js';
import type { OrderHistoryReads } from '../../domain/ports.js';

export interface DrizzleOrderHistoryOptions {
  /** purchase DB(purchase_order·order_item·order_cancellation) */
  database: Database;
}

/** 주문 ID는 소문자 UUID만 DB로 보낸다(대문자·다른 모양은 조회 없이 '없음'이다) */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** 화면에 보이는 취소 상태 넷(DB CHECK와 같다) */
const CANCELLATION_STATUSES = new Set(['REQUESTED', 'REFUND_PENDING', 'REFUNDED', 'VOIDED']);

interface OrderRow {
  id: string;
  account_id: string;
  event_id: string;
  status: string;
  amount: number;
  created_at: Date | string;
  failure_reason: string | null;
  booking_no: string | null;
}
interface ItemRow {
  order_id: string;
  line_no: number;
  seat_id: string;
  tier: string;
  unit_price: number;
  ticket_id: string | null;
}
interface CancellationRow {
  id: string;
  order_id: string;
  ticket_id: string | null;
  created_at: Date | string;
  deduction_amount: number;
  refund_amount: number;
  refund_due_at: Date | string | null;
  status: string;
  refund_account_required_at: Date | string | null;
}
interface CompensationRow {
  id: string;
  order_id: string;
  amount: number;
  status: string;
  account_last4: string | null;
}

const ORDER_COLUMNS = sql`o.id, o.account_id, o.event_id, o.status, o.amount, o.created_at, o.failure_reason, o.booking_no`;
const ITEM_COLUMNS = sql`order_id, line_no, seat_id, tier, unit_price, ticket_id`;
const CANCELLATION_COLUMNS = sql`id, order_id, ticket_id, created_at, deduction_amount, refund_amount, refund_due_at, status, refund_account_required_at`;
const COMPENSATION_COLUMNS = sql`id, order_id, amount, status, account_last4`;

const idsSql = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

/** 계정 묶음(대표+흡수)을 SQL의 IN 목록으로. 부르는 쪽이 빈 목록을 걸러 낸다 */
const accountIdsSql = idsSql;

const itemOf = (r: ItemRow): OrderHistoryItemRow => ({
  lineNo: Number(r.line_no),
  seatId: r.seat_id,
  tierId: r.tier,
  unitPrice: Number(r.unit_price),
  ticketId: r.ticket_id,
});

const cancellationOf = (r: CancellationRow): OrderHistoryCancellationRow => ({
  cancellationId: r.id,
  ticketId: r.ticket_id,
  requestedAt: new Date(r.created_at),
  deductionAmount: Number(r.deduction_amount),
  refundAmount: Number(r.refund_amount),
  refundDueAt: r.refund_due_at === null ? null : new Date(r.refund_due_at),
  status: CANCELLATION_STATUSES.has(r.status) ? (r.status as OrderHistoryCancellationRow['status']) : 'REQUESTED',
  refundAccountRequired: r.refund_account_required_at !== null,
});

const compensationOf = (r: CompensationRow): OrderHistoryCompensation => ({
  compensationId: r.id,
  orderId: r.order_id,
  amount: Number(r.amount),
  // DB의 CHECK가 네 값만 받는다
  status: r.status as OrderHistoryCompensation['status'],
  ...(r.account_last4 === null ? {} : { accountLast4: r.account_last4 }),
});

/**
 * 주문 내역 읽기의 Drizzle 구현.
 * 목록은 (created_at, id) 키셋으로 잘라 앞 페이지를 다시 훑지 않는다.
 * 계정은 묶음(대표+흡수) 전체로 좁히고 EXPIRED 주문은 뺀다: 화면이 보여 주는 내역과 같은 범위다.
 */
export class DrizzleOrderHistory implements OrderHistoryReads {
  constructor(private readonly o: DrizzleOrderHistoryOptions) {}

  async list(accountIds: readonly string[], o: { limit: number; before?: { createdAt: Date; orderId: string } }): Promise<readonly OrderHistoryOrder[]> {
    if (accountIds.length === 0) return [];
    const before = o.before ? sql` and (o.created_at, o.id) < (${o.before.createdAt.toISOString()}::timestamptz, ${o.before.orderId}::uuid)` : sql``;
    const result = await this.o.database.db.execute(sql`
      select ${ORDER_COLUMNS}
      from purchase_order o
      where o.account_id in (${accountIdsSql(accountIds)}) and o.status <> 'EXPIRED'${before}
      order by o.created_at desc, o.id desc
      limit ${o.limit}`);
    const rows = result.rows as unknown as OrderRow[];
    return this.#withLines(rows);
  }

  async find(orderId: string, accountIds: readonly string[]): Promise<OrderHistoryOrderDetail | undefined> {
    if (!UUID.test(orderId) || accountIds.length === 0) return undefined;
    // 주문 ID와 계정 묶음을 SQL에서 함께 건다(묶음 밖 주문 행을 메모리에 싣지 않는다, IR-02)
    const result = await this.o.database.db.execute(sql`
      select ${ORDER_COLUMNS}
      from purchase_order o
      where o.id = ${orderId}::uuid and o.account_id in (${accountIdsSql(accountIds)})`);
    const rows = result.rows as unknown as OrderRow[];
    const [[order], compensations] = await Promise.all([
      this.#withLines(rows),
      // 계정으로 먼저 좁혀 있는 색인(compensation_account_created_idx)을 쓴다. 한 주문에 건이 여럿이면 가장 늦은 것이다
      this.o.database.db.execute(sql`
        select ${COMPENSATION_COLUMNS} from compensation
        where account_id in (${accountIdsSql(accountIds)}) and order_id = ${orderId}::uuid
        order by created_at desc limit 1`),
    ]);
    if (!order) return undefined;
    const compensation = compensations.rows[0] as unknown as CompensationRow | undefined;
    return { ...order, compensation: compensation ? compensationOf(compensation) : null };
  }

  /** 주문 행들에 항목·취소 이력을 두 질의로 붙인다(한 주문씩 묻지 않는다, N+1 금지) */
  async #withLines(rows: readonly OrderRow[]): Promise<OrderHistoryOrder[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [items, cancellations] = await Promise.all([
      this.o.database.db.execute(sql`select ${ITEM_COLUMNS} from order_item where order_id in (${idsSql(ids)}) order by order_id, line_no`),
      this.o.database.db.execute(sql`select ${CANCELLATION_COLUMNS} from order_cancellation where order_id in (${idsSql(ids)}) order by created_at`),
    ]);
    const itemsByOrder = new Map<string, OrderHistoryItemRow[]>();
    for (const r of items.rows as unknown as ItemRow[]) {
      const list = itemsByOrder.get(r.order_id) ?? [];
      list.push(itemOf(r));
      itemsByOrder.set(r.order_id, list);
    }
    const cancellationsByOrder = new Map<string, OrderHistoryCancellationRow[]>();
    for (const r of cancellations.rows as unknown as CancellationRow[]) {
      const list = cancellationsByOrder.get(r.order_id) ?? [];
      list.push(cancellationOf(r));
      cancellationsByOrder.set(r.order_id, list);
    }
    return rows.map((r) => ({
      orderId: r.id,
      bookingNo: r.booking_no,
      accountId: r.account_id,
      eventId: r.event_id,
      status: r.status as OrderStatus,
      amount: Number(r.amount),
      createdAt: new Date(r.created_at),
      failureReason: r.failure_reason,
      items: itemsByOrder.get(r.id) ?? [],
      cancellations: cancellationsByOrder.get(r.id) ?? [],
    }));
  }
}
