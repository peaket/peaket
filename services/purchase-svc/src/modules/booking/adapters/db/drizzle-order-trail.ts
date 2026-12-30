// 주문 이력 읽기(ADR-0679). 한 스냅샷에서 읽어 상태와 이력이 어긋나 보이지 않게 한다. 이름·연락처·결제 참조 칸은 읽지 않는다.
import type { Database, DbTransaction } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { OrderTrail, OrderTrailReader, OrderTrailRef, OrderTrailSeatUse } from '../../domain/order-trail.js';

/** 좌석 쓰임을 한 번에 주는 줄 수 [가정]. 인기 좌석은 잡았다 놓은 기록이 많다 */
const SEAT_USE_MAX = 200;
const STATEMENT_TIMEOUT_MS = 1_500;

type Time = Date | string;
const dateOf = (v: Time): Date => new Date(v);
const maybeDate = (v: Time | null): Date | null => (v === null ? null : new Date(v));

export class DrizzleOrderTrail implements OrderTrailReader {
  constructor(private readonly database: Database) {}

  find(ref: OrderTrailRef): Promise<OrderTrail | undefined> {
    return this.database.transaction((tx) => this.#find(tx, ref), { accessMode: 'read only', isolationLevel: 'repeatable read', statementTimeoutMs: STATEMENT_TIMEOUT_MS });
  }

  async #find(tx: DbTransaction, ref: OrderTrailRef): Promise<OrderTrail | undefined> {
    const by = 'orderId' in ref ? sql`id = ${ref.orderId}::uuid` : sql`booking_no = ${ref.bookingNo}`;
    const [o] = (await tx.execute(sql`
      select id::text as id, booking_no, account_id::text as account_id, event_id::text as event_id, status, amount, created_at, failure_reason
      from purchase_order where ${by}`)).rows as { id: string; booking_no: string | null; account_id: string; event_id: string; status: string; amount: number; created_at: Time; failure_reason: string | null }[];
    if (!o) return undefined;
    const seats = (await tx.execute(sql`
      select seat_id::text as "seatId", section_id as "sectionId", tier as "tierId", unit_price as "unitPrice", ticket_id::text as "ticketId"
      from order_item where order_id = ${o.id}::uuid order by line_no`)).rows as { seatId: string; sectionId: string; tierId: string; unitPrice: number; ticketId: string | null }[];
    const changes = (await tx.execute(sql`
      select seq, from_status, to_status, cause, actor, occurred_at from order_event where order_id = ${o.id}::uuid order by seq`)).rows as { seq: number; from_status: string | null; to_status: string; cause: string; actor: string; occurred_at: Time }[];
    const attempts = (await tx.execute(sql`
      select pg, status, created_at, accepted_at from payment_attempt where order_id = ${o.id}::uuid order by created_at, id`)).rows as { pg: string; status: string; created_at: Time; accepted_at: Time | null }[];
    const cancellations = (await tx.execute(sql`
      select ticket_id::text as ticket_id, status, reason, deduction_amount, refund_amount, created_at, status_changed_at
      from order_cancellation where order_id = ${o.id}::uuid order by created_at, id`)).rows as { ticket_id: string; status: string; reason: string; deduction_amount: number; refund_amount: number; created_at: Time; status_changed_at: Time }[];
    return {
      order: { orderId: o.id, bookingNo: o.booking_no, accountId: o.account_id, eventId: o.event_id, status: o.status, amount: o.amount, createdAt: dateOf(o.created_at), failureReason: o.failure_reason, seats },
      statusChanges: changes.map((c) => ({ seq: c.seq, fromStatus: c.from_status, toStatus: c.to_status, cause: c.cause, actor: c.actor, occurredAt: dateOf(c.occurred_at) })),
      paymentAttempts: attempts.map((a) => ({ pg: a.pg, status: a.status, createdAt: dateOf(a.created_at), acceptedAt: maybeDate(a.accepted_at) })),
      cancellations: cancellations.map((c) => ({
        ticketId: c.ticket_id,
        status: c.status,
        reason: c.reason,
        deductionAmount: c.deduction_amount,
        refundAmount: c.refund_amount,
        requestedAt: dateOf(c.created_at),
        statusChangedAt: dateOf(c.status_changed_at),
      })),
      seatUses: await this.#seatUses(tx, o.event_id, seats.map((s) => s.seatId)),
    };
  }

  /** 최근 것부터 끊어 읽고 시각 차례로 돌려준다. 잡은 시각을 모르는 옛 줄은 끝나는 시각을 쓴다 */
  async #seatUses(tx: DbTransaction, eventId: string, seatIds: readonly string[]): Promise<OrderTrailSeatUse[]> {
    const ids = sql`${sql.param([...seatIds])}::uuid[]`;
    const rows = (await tx.execute(sql`
      select * from (
        select seat_id::text as seat_id, 'HOLD' as kind, status, account_id::text as account_id, null::text as order_id, coalesce(held_at, expires_at) as at, expires_at
        from seat_hold where event_id = ${eventId}::uuid and seat_id = any(${ids})
        union all
        select seat_id::text, 'SALE', status, account_id::text, order_id::text, reserved_at, null
        from seat_sale where event_id = ${eventId}::uuid and seat_id = any(${ids}) and status <> 'RESERVED'
      ) u order by at desc limit ${SEAT_USE_MAX}`)).rows as { seat_id: string; kind: 'HOLD' | 'SALE'; status: string; account_id: string | null; order_id: string | null; at: Time; expires_at: Time | null }[];
    return rows.reverse().map((r) => ({ seatId: r.seat_id, kind: r.kind, status: r.status, accountId: r.account_id, orderId: r.order_id, at: dateOf(r.at), expiresAt: maybeDate(r.expires_at) }));
  }
}
