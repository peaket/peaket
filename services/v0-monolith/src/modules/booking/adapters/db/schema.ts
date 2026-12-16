// 주문 v0 표(docs/features/payment.md §13 표). drizzle-kit generate가 이 정의로 migrations/의 SQL을 만든다.
import { sql } from 'drizzle-orm';
import { check, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/** 회차의 좌석 등급별 가격(원) */
export const v0Price = pgTable(
  'v0_price',
  {
    eventId: text('event_id').notNull(),
    grade: text('grade').notNull(),
    price: integer('price').notNull(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.grade] }), check('v0_price_price_check', sql`${t.price} between 1 and 100000000`)],
);

/** 주문 하나. 홀드 하나에 주문 하나(hold_id 유일). 주문 ID는 결제사 주문 ID로도 쓴다 */
export const v0Order = pgTable(
  'v0_order',
  {
    orderId: uuid('order_id').primaryKey(),
    eventId: text('event_id').notNull(),
    accountId: text('account_id').notNull(),
    holdId: uuid('hold_id').notNull().unique('v0_order_hold_id_unique'),
    /** 주문 좌석 ID를 홀드에 적힌 순서로 둔다(주문 좌석 표의 line_no와 같은 순서) */
    seatIds: text('seat_ids').array().notNull(),
    /** 서버가 등급 가격을 더한 금액(원). 클라이언트가 보낸 금액은 쓰지 않는다 */
    amount: integer('amount').notNull(),
    orderName: text('order_name').notNull(),
    /** CREATED → PAYING → APPROVED → CONFIRMED, PAYING → CREATED·FAILED */
    status: text('status').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [
    check('v0_order_status_check', sql`${t.status} in ('CREATED', 'PAYING', 'APPROVED', 'CONFIRMED', 'FAILED')`),
    check('v0_order_amount_check', sql`${t.amount} > 0`),
  ],
);

/** 주문의 좌석 */
export const v0OrderItem = pgTable(
  'v0_order_item',
  {
    orderId: uuid('order_id').notNull(),
    lineNo: integer('line_no').notNull(),
    seatId: text('seat_id').notNull(),
    grade: text('grade').notNull(),
    price: integer('price').notNull(),
    /** 발권한 뒤에만 채운다. null이면 아직 티켓이 없는 주문 좌석이다 */
    ticketId: uuid('ticket_id'),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.lineNo] })],
);

/** 주문 상태가 바뀐 이력(1부터 빈틈 없는 번호) */
export const v0OrderEvent = pgTable(
  'v0_order_event',
  {
    orderId: uuid('order_id').notNull(),
    /** 1부터 빈틈없이 이어지는 사건 번호. 주문 행을 바꾼 같은 트랜잭션에서만 정한다 */
    seq: integer('seq').notNull(),
    toStatus: text('to_status').notNull(),
    reason: text('reason').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.seq] })],
);
