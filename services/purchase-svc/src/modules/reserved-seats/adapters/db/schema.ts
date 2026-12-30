// 유보석과 초대권의 표(ADR-0710·0712, docs/features/reserved-seats.md §9, docs/data.md seat_reservation·invitation·seat_reservation_event).
// 유보와 판매가 겹치지 않게 막는 것은 seat_sale의 활성 유일 인덱스(seat_sale_taken_key)다. 유보 중인 좌석은 그 표에도 한 줄이 있다.
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const seatReservation = pgTable(
  'seat_reservation',
  {
    // seat_sale.order_id이고 좌석 저장소의 holdId다
    id: uuid('id').primaryKey(),
    eventId: uuid('event_id').notNull(),
    seatId: uuid('seat_id').notNull(),
    // 유보할 때의 자리. 배치가 바뀌어도 이 값으로 푼다
    seatIndex: integer('seat_index').notNull(),
    sectionId: text('section_id').notNull(),
    sectionIndex: integer('section_index').notNull(),
    seatOffset: integer('seat_offset').notNull(),
    tierId: text('tier_id').notNull(),
    tierName: text('tier_name').notNull(),
    seatLabel: text('seat_label').notNull(),
    gateZone: text('gate_zone').notNull(),
    reason: text('reason').notNull(),
    note: text('note'),
    releaseAt: at('release_at'),
    status: text('status').notNull(),
    // 좌석 저장소와 어긋나기 시작한 시각. 맞으면 비운다
    unsyncedSince: at('unsynced_since'),
    syncAt: at('sync_at'),
    createdBy: uuid('created_by').notNull(),
    createdAt: at('created_at').notNull(),
    releasedAt: at('released_at'),
    releaseCause: text('release_cause'),
  },
  (t) => [
    uniqueIndex('seat_reservation_active_key').on(t.eventId, t.seatId).where(sql`${t.status} <> 'RELEASED'`),
    index('seat_reservation_due_idx').on(t.releaseAt).where(sql`${t.status} = 'HELD' and ${t.releaseAt} is not null`),
    index('seat_reservation_unsynced_idx').on(t.syncAt).where(sql`${t.unsyncedSince} is not null`),
    index('seat_reservation_placing_idx').on(t.createdAt).where(sql`${t.status} = 'PLACING'`),
    check('seat_reservation_status_check', sql`${t.status} in ('PLACING', 'HELD', 'RELEASED')`),
    check('seat_reservation_reason_check', sql`${t.reason} in ('PROMOTER', 'ON_SITE', 'GUEST', 'GROUP', 'OBSTRUCTED_VIEW', 'EQUIPMENT', 'OTHER_OUTLET', 'OTHER')`),
    check('seat_reservation_note_check', sql`char_length(${t.note}) between 1 and 200`),
    check('seat_reservation_release_check', sql`(${t.status} = 'RELEASED') = (${t.releasedAt} is not null and ${t.releaseCause} is not null)`),
    check('seat_reservation_cause_check', sql`${t.releaseCause} in ('PARTNER', 'SCHEDULED', 'BOX_OFFICE', 'NOT_PLACED')`),
  ],
);

export const invitation = pgTable(
  'invitation',
  {
    // ticket-svc에는 주문 번호로 넘긴다
    id: uuid('id').primaryKey(),
    eventId: uuid('event_id').notNull(),
    reservationId: uuid('reservation_id').notNull().references(() => seatReservation.id),
    // 개인정보. 회차가 끝나고 1개월 뒤 비운다
    recipientName: text('recipient_name'),
    recipientPhoneLast4: text('recipient_phone_last4'),
    personalDataUntil: at('personal_data_until').notNull(),
    status: text('status').notNull(),
    issueGeneration: integer('issue_generation').notNull().default(1),
    ticketId: uuid('ticket_id'),
    nextCheckAt: at('next_check_at'),
    checkAttempts: integer('check_attempts').notNull().default(0),
    issuedBy: uuid('issued_by').notNull(),
    createdAt: at('created_at').notNull(),
    // 첫 표를 만든 시각. 하루 발행 수를 이것으로 센다
    issuedAt: at('issued_at'),
    printedAt: at('printed_at'),
    endedAt: at('ended_at'),
  },
  (t) => [
    uniqueIndex('invitation_active_key').on(t.reservationId).where(sql`${t.status} in ('ISSUING', 'ISSUED')`),
    index('invitation_event_idx').on(t.eventId, t.createdAt),
    index('invitation_due_idx').on(t.nextCheckAt).where(sql`${t.nextCheckAt} is not null`),
    index('invitation_personal_data_idx').on(t.personalDataUntil).where(sql`${t.recipientName} is not null`),
    index('invitation_issued_idx').on(t.issuedAt).where(sql`${t.issuedAt} is not null`),
    index('invitation_ended_idx').on(t.endedAt).where(sql`${t.endedAt} is not null`),
    check('invitation_status_check', sql`${t.status} in ('ISSUING', 'ISSUED', 'RECLAIMED', 'EVENT_CANCELLED')`),
    check('invitation_ticket_check', sql`${t.status} <> 'ISSUED' or (${t.ticketId} is not null and ${t.issuedAt} is not null)`),
    check('invitation_ended_check', sql`(${t.status} in ('RECLAIMED', 'EVENT_CANCELLED')) = (${t.endedAt} is not null)`),
    check('invitation_recipient_check', sql`char_length(${t.recipientName}) between 1 and 40 and (${t.recipientPhoneLast4} is null or (${t.recipientName} is not null and ${t.recipientPhoneLast4} ~ '^[0-9]{4}$'))`),
  ],
);

/** 바뀐 기록. 더하기만 한다. 이름과 번호는 싣지 않는다 */
export const seatReservationEvent = pgTable(
  'seat_reservation_event',
  {
    id: uuid('id').primaryKey(),
    eventId: uuid('event_id').notNull(),
    kind: text('kind').notNull(),
    // 바뀐 유보 줄. 초대권의 일이면 비우고 invitation_id를 적는다
    reservationIds: uuid('reservation_ids').array().notNull(),
    invitationId: uuid('invitation_id'),
    actorAccountId: uuid('actor_account_id'),
    deviceId: text('device_id'),
    detail: text('detail'),
    occurredAt: at('occurred_at').notNull(),
  },
  (t) => [
    index('seat_reservation_event_event_idx').on(t.eventId, t.occurredAt),
    check('seat_reservation_event_kind_check', sql`${t.kind} in ('RESERVED', 'RELEASED', 'RESCHEDULED', 'INVITED', 'TICKET_ISSUED', 'PRINTED', 'REISSUED', 'RECLAIMED', 'EVENT_CANCELLED', 'PERSONAL_DATA_CLEARED')`),
    check('seat_reservation_event_detail_check', sql`char_length(${t.detail}) <= 200`),
  ],
);
