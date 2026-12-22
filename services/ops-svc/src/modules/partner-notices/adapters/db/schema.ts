// 파트너 긴급 공지 표(F-03-5 OPS-410, docs/data.md §2 partner_notice, ops 0045·0073).
// (sent_by, idempotency_key)가 멱등 범위다. 발송 이력은 지우지 않고, recipient_count와 전달 칸 둘만 나중에 바뀐다.
import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const partnerNotice = pgTable(
  'partner_notice',
  {
    id: uuid('id').primaryKey(),
    targetKind: text('target_kind').notNull(),
    eventId: uuid('event_id'),
    phase: text('phase').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    channels: jsonb('channels').$type<string[]>().notNull(),
    sentBy: text('sent_by').notNull(),
    sentByRole: text('sent_by_role').notNull(),
    sentAt: at('sent_at').notNull(),
    recipientCount: integer('recipient_count'),
    deliveryStatus: text('delivery_status').notNull().default('PENDING'),
    /** 넘기는 고리가 이 행을 다음에 볼 시각. 비어 있으면 바로 본다 */
    deliveryNextAt: at('delivery_next_at'),
    version: integer('version').notNull().default(1),
    idempotencyKey: uuid('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    createdAt: at('created_at').notNull(),
  },
  (t) => [
    check('partner_notice_target_check', sql`${t.targetKind} in ('ALL', 'EVENT')`),
    check('partner_notice_event_check', sql`(${t.targetKind} = 'ALL' and ${t.eventId} is null) or (${t.targetKind} = 'EVENT' and ${t.eventId} is not null)`),
    check('partner_notice_phase_check', sql`${t.phase} in ('OCCURRED', 'ONGOING', 'RESOLVED')`),
    check('partner_notice_title_check', sql`char_length(${t.title}) between 1 and 40`),
    check('partner_notice_body_check', sql`char_length(${t.body}) between 1 and 500`),
    check('partner_notice_channels_check', sql`jsonb_typeof(${t.channels}) = 'array' and jsonb_array_length(${t.channels}) >= 1`),
    check('partner_notice_recipient_check', sql`${t.recipientCount} is null or ${t.recipientCount} >= 0`),
    check('partner_notice_delivery_status_check', sql`${t.deliveryStatus} in ('PENDING', 'DELIVERED', 'NOT_DELIVERED')`),
    check('partner_notice_version_check', sql`${t.version} > 0`),
    uniqueIndex('partner_notice_sent_idempotency_uq').on(t.sentBy, t.idempotencyKey),
    index('partner_notice_sent_at_idx').on(t.sentAt),
    index('partner_notice_event_sent_idx').on(t.eventId, t.sentAt),
    index('partner_notice_delivery_due_idx').on(t.deliveryNextAt.asc().nullsFirst(), t.sentAt).where(sql`${t.deliveryStatus} = 'PENDING'`),
  ],
);
