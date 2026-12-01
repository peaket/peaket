// F-04-15 support 표(core DB appeal·inquiry·inquiry_message, docs/data.md).
// migrations/0056_support_appeal.sql·0061_support_inquiry.sql이 정본 SQL이다.
import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

export const appeal = pgTable(
  'appeal',
  {
    id: uuid('id').primaryKey(),
    accountId: uuid('account_id').notNull(),
    kind: text('kind').notNull(),
    targetId: text('target_id').notNull(),
    body: text('body').notNull(),
    status: text('status').notNull().default('SUBMITTED'),
    result: text('result'),
    caseId: uuid('case_id'),
    submittedAt: timestamp('submitted_at', { withTimezone: true, mode: 'date' }).notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true, mode: 'date' }),
  },
  (t) => [
    check('appeal_kind_check', sql`${t.kind} in ('RESTRICTION', 'RECLAIM', 'FRAUD_CASE')`),
    check('appeal_status_check', sql`${t.status} in ('SUBMITTED', 'DECIDED', 'INVALID')`),
    check('appeal_result_check', sql`${t.result} is null or ${t.result} in ('LIFTED', 'KEPT', 'NOT_RECLAIMED', 'RECLAIMED', 'ACCEPTED', 'REJECTED')`),
    check('appeal_body_length_check', sql`char_length(${t.body}) <= 2000`),
    index('appeal_account_submitted_idx').on(t.accountId, t.submittedAt),
    index('appeal_target_id_idx').on(t.targetId),
  ],
);

export const inquiry = pgTable(
  'inquiry',
  {
    id: uuid('id').primaryKey(),
    number: text('number').notNull(),
    accountId: uuid('account_id').notNull(),
    category: text('category').notNull(),
    orderRef: text('order_ref'),
    title: text('title').notNull(),
    status: text('status').notNull().default('RECEIVED'),
    caseId: uuid('case_id'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
    answeredAt: timestamp('answered_at', { withTimezone: true, mode: 'date' }),
    fanViewedAt: timestamp('fan_viewed_at', { withTimezone: true, mode: 'date' }),
    closedAt: timestamp('closed_at', { withTimezone: true, mode: 'date' }),
    purgeAt: timestamp('purge_at', { withTimezone: true, mode: 'date' }),
  },
  (t) => [
    unique('inquiry_number_key').on(t.number),
    check('inquiry_number_check', sql`${t.number} ~ '^Q-[0-9]{4}-[0-9]{4}$'`),
    check(
      'inquiry_category_check',
      sql`${t.category} in ('BOOKING_PAYMENT', 'CANCEL_REFUND', 'TRANSFER', 'ENTRY', 'ACCOUNT', 'AUTOMATED_DECISION', 'SELLER_DISPUTE', 'MINOR_CONTRACT_CANCEL', 'MERCH', 'MODERATION_APPEAL', 'RESALE_POST_REPORT', 'OTHER')`,
    ),
    check('inquiry_status_check', sql`${t.status} in ('RECEIVED', 'IN_PROGRESS', 'ANSWERED', 'CLOSED')`),
    check('inquiry_title_length_check', sql`char_length(${t.title}) between 5 and 50`),
    check('inquiry_closed_check', sql`(${t.status} = 'CLOSED') = (${t.closedAt} is not null)`),
    check('inquiry_purge_check', sql`(${t.status} = 'CLOSED') = (${t.purgeAt} is not null)`),
    check('inquiry_purge_after_check', sql`${t.purgeAt} is null or ${t.purgeAt} > ${t.closedAt}`),
    index('inquiry_account_created_idx').on(t.accountId, t.createdAt),
  ],
);

export const inquiryMessage = pgTable(
  'inquiry_message',
  {
    id: uuid('id').primaryKey(),
    inquiryId: uuid('inquiry_id')
      .notNull()
      .references(() => inquiry.id, { onDelete: 'cascade' }),
    authorKind: text('author_kind').notNull(),
    kind: text('kind').notNull(),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [
    check('inquiry_message_author_check', sql`${t.authorKind} in ('FAN', 'AGENT', 'SYSTEM')`),
    check('inquiry_message_kind_check', sql`${t.kind} in ('MESSAGE', 'PROGRESS', 'ANSWER')`),
    check('inquiry_message_body_length_check', sql`char_length(${t.body}) between 1 and 2000`),
    check(
      'inquiry_message_role_check',
      sql`(${t.authorKind} = 'FAN' and ${t.kind} = 'MESSAGE' and char_length(${t.body}) between 10 and 2000)
        or (${t.authorKind} = 'AGENT' and ${t.kind} in ('PROGRESS', 'ANSWER'))
        or ${t.authorKind} = 'SYSTEM'`,
    ),
    index('inquiry_message_inquiry_created_idx').on(t.inquiryId, t.createdAt, t.id),
  ],
);
