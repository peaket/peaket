// 발권·검표 v0 표(docs/features/offline-gate.md §13 표). drizzle-kit generate가 이 정의로 migrations/의 SQL을 만든다.
import { sql } from 'drizzle-orm';
import { check, pgTable, primaryKey, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

/** 티켓 하나. (주문, 좌석)마다 하나, 코드는 유일 */
export const v0Ticket = pgTable(
  'v0_ticket',
  {
    ticketId: uuid('ticket_id').primaryKey(),
    orderId: uuid('order_id').notNull(),
    eventId: text('event_id').notNull(),
    seatId: text('seat_id').notNull(),
    accountId: text('account_id').notNull(),
    /** 검표에 쓰는 22자 base64url 코드. 유일해야 하며 주문 응답의 티켓에 싣는다(검표 응답에는 싣지 않는다) */
    code: text('code').notNull(),
    /** 지금은 ISSUED 하나뿐이다. 입장 여부는 entered_at으로 가른다 */
    status: text('status').notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true, mode: 'date' }).notNull(),
    /** 처음 입장을 통과한 시각. 비어 있을 때만 채우므로 두 스캐너가 동시에 찍어도 통과는 하나다 */
    enteredAt: timestamp('entered_at', { withTimezone: true, mode: 'date' }),
    /** 입장을 판정한 검표 스태프 계정 */
    enteredBy: text('entered_by'),
  },
  (t) => [
    unique('v0_ticket_code_unique').on(t.code),
    unique('v0_ticket_order_seat_unique').on(t.orderId, t.seatId),
    check('v0_ticket_status_check', sql`${t.status} in ('ISSUED')`),
    check('v0_ticket_entered_check', sql`(${t.enteredAt} is null) = (${t.enteredBy} is null)`),
  ],
);

/** 그 회차를 검표하는 스태프 계정(요청마다 본다) */
export const v0GateStaff = pgTable(
  'v0_gate_staff',
  {
    eventId: text('event_id').notNull(),
    accountId: text('account_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.accountId] })],
);
