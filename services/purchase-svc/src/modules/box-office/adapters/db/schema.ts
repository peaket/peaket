// 매표소 판매 표(ADR-0648, docs/features/box-office.md §5.1, docs/data.md walkup_*). 온라인 주문 표(purchase_order)는 계정·구매 세션·동의가 꼭 있어야 해서 따로 둔다.
// 좌석의 이중 판매는 seat_sale의 활성 유일 인덱스(seat_sale_taken_key)가 온라인과 함께 막는다.
import type { RefundFeeBand } from '@peaket/validation/refund-fee';
import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** 회차마다 한 행: 파트너가 켰는가와 매표소 상태 */
export const walkupWindow = pgTable(
  'walkup_window',
  {
    eventId: uuid('event_id').primaryKey(),
    enabled: boolean('enabled').notNull(),
    status: text('status').notNull(),
    updatedAt: at('updated_at').notNull(),
    // 끝나지 않은 판매가 남았다고 파트너와 CS에 알린 시각(ADR-0690)
    unsettledReportedAt: at('unsettled_reported_at'),
  },
  (t) => [check('walkup_window_status_check', sql`${t.status} in ('READY', 'OPEN', 'CLOSED')`)],
);

export const walkupSale = pgTable(
  'walkup_sale',
  {
    // 결제 원장(payment-svc)의 주문 ID이고 seat_sale.order_id다
    id: uuid('id').primaryKey(),
    eventId: uuid('event_id').notNull(),
    // 회차가 끝나고 1년 뒤 정비가 비운다(0073). 그 전에는 꼭 있다
    sellerAccountId: uuid('seller_account_id'),
    deviceId: text('device_id').notNull(),
    status: text('status').notNull(),
    amount: integer('amount').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    holdExpiresAt: at('hold_expires_at').notNull(),
    createdAt: at('created_at').notNull(),
    collectingAt: at('collecting_at'),
    stopRequestedAt: at('stop_requested_at'),
    // 단말기가 마지막으로 카드를 거절한 시각. 거절은 판매를 끝내지 않는다
    cardDeclinedAt: at('card_declined_at'),
    soldAt: at('sold_at'),
    printedAt: at('printed_at'),
    issueGeneration: integer('issue_generation').notNull().default(1),
    // 실행기가 다음에 볼 시각. 할 일이 없으면 비운다
    nextCheckAt: at('next_check_at'),
    checkAttempts: integer('check_attempts').notNull().default(0),
    canceledAt: at('canceled_at'),
    cancellationId: uuid('cancellation_id'),
    cancelReason: text('cancel_reason'),
    refundAmount: integer('refund_amount'),
    refundStatus: text('refund_status'),
    // 결제사에 보내는 시도 번호. 거절된 환불을 운영자가 다시 보내면 1 오른다(ADR-0690)
    refundAttempt: integer('refund_attempt').notNull().default(0),
    // 결제사가 거절한 시각(환불 상태가 FAILED인 동안만)과 CS 처리함이 그 건을 받은 시각
    refundFailedAt: at('refund_failed_at'),
    refundCaseOpenedAt: at('refund_case_opened_at'),
    // 마지막으로 쓴 운영 결제 도구의 승인 번호. 같은 승인을 두 번 하지 않는다
    refundOpApprovalId: uuid('refund_op_approval_id'),
    // 팔 때 적용되던 판매자의 취소 공제율 구간(0063, ADR-0695). 비었으면 기본 공제표다
    refundFees: jsonb('refund_fees').$type<RefundFeeBand[]>(),
  },
  (t) => [
    uniqueIndex('walkup_sale_idempotency_key').on(t.eventId, t.sellerAccountId, t.idempotencyKey),
    // 담당자 한 명이 결제 전에 잡아 둘 수 있는 판매는 하나다
    uniqueIndex('walkup_sale_held_key').on(t.eventId, t.sellerAccountId).where(sql`${t.status} = 'HELD'`),
    index('walkup_sale_event_idx').on(t.eventId, t.createdAt),
    index('walkup_sale_due_idx').on(t.nextCheckAt).where(sql`${t.nextCheckAt} is not null`),
    uniqueIndex('walkup_sale_cancellation_key').on(t.cancellationId).where(sql`${t.cancellationId} is not null`),
    index('walkup_sale_refund_failed_idx').on(t.refundFailedAt).where(sql`${t.refundFailedAt} is not null`),
    check('walkup_sale_status_check', sql`${t.status} in ('HELD', 'COLLECTING', 'SOLD', 'RELEASED', 'CANCELED')`),
    check('walkup_sale_amount_check', sql`${t.amount} > 0`),
    check('walkup_sale_sold_check', sql`${t.status} not in ('SOLD', 'CANCELED') or ${t.soldAt} is not null`),
    check('walkup_sale_cancel_check', sql`(${t.status} = 'CANCELED') = (${t.cancellationId} is not null and ${t.cancelReason} is not null and ${t.refundAmount} is not null and ${t.refundStatus} is not null)`),
    check('walkup_sale_cancel_reason_check', sql`${t.cancelReason} in ('MISTAKE', 'CUSTOMER', 'EVENT_CANCELLED', 'EVENT_POSTPONED')`),
    check('walkup_sale_refund_check', sql`${t.refundStatus} in ('PENDING', 'DONE', 'FAILED') and ${t.refundAmount} between 0 and ${t.amount}`),
    check('walkup_sale_refund_fees_check', sql`jsonb_typeof(${t.refundFees}) = 'array'`),
  ],
);

export const walkupSaleItem = pgTable(
  'walkup_sale_item',
  {
    saleId: uuid('sale_id')
      .notNull()
      .references(() => walkupSale.id),
    seatId: uuid('seat_id').notNull(),
    seatIndex: integer('seat_index').notNull(),
    sectionId: text('section_id').notNull(),
    sectionIndex: integer('section_index').notNull(),
    seatOffset: integer('seat_offset').notNull(),
    tierId: text('tier_id').notNull(),
    tierName: text('tier_name').notNull(),
    seatLabel: text('seat_label').notNull(),
    gateZone: text('gate_zone').notNull(),
    unitPrice: integer('unit_price').notNull(),
    ticketId: uuid('ticket_id'),
  },
  (t) => [
    primaryKey({ name: 'walkup_sale_item_pkey', columns: [t.saleId, t.seatId] }),
    // 불변식 검사가 표에서 판매를 찾는다
    index('walkup_sale_item_ticket_idx').on(t.ticketId).where(sql`${t.ticketId} is not null`),
    check('walkup_sale_item_price_check', sql`${t.unitPrice} >= 0`),
  ],
);

/** 감사 기록. 앱 역할은 넣기만 한다(db/roles.sql) */
export const walkupSaleEvent = pgTable(
  'walkup_sale_event',
  {
    id: uuid('id').primaryKey(),
    eventId: uuid('event_id').notNull(),
    // 켜기·열기·닫기는 판매가 없다
    saleId: uuid('sale_id'),
    kind: text('kind').notNull(),
    // 실행기가 한 일은 비운다. 직원이 한 일은 회차가 끝나고 1년 뒤 정비가 비운다(0073)
    actorAccountId: uuid('actor_account_id'),
    deviceId: text('device_id'),
    amount: integer('amount'),
    // 까닭 코드와 담당자가 적은 짧은 글(100자 [가정], 개인정보 금지)
    detail: text('detail'),
    occurredAt: at('occurred_at').notNull(),
  },
  (t) => [
    index('walkup_sale_event_event_idx').on(t.eventId, t.occurredAt),
    check('walkup_sale_event_kind_check', sql`${t.kind} in ('ENABLED', 'DISABLED', 'OPENED', 'CLOSED', 'HELD', 'COLLECTING', 'STOP_REQUESTED', 'SOLD', 'RELEASED', 'TICKETS_ISSUED', 'PRINTED', 'REISSUED', 'CANCELED', 'REFUND_DONE', 'REFUND_FAILED', 'REFUND_RESENT', 'REFUND_CONFIRMED')`),
    check('walkup_sale_event_detail_check', sql`char_length(${t.detail}) <= 200`),
  ],
);
