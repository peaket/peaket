// kopis 모듈 표(docs/data.md kopis_report, ADR-0433 결정 4). 스키마 원본은 migrations/0076_kopis_report.sql이다.
import { sql } from 'drizzle-orm';
import { check, date, index, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const kopisReport = pgTable(
  'kopis_report',
  {
    reportDate: date('report_date', { mode: 'string' }).notNull(),
    eventId: uuid('event_id').notNull(),
    payloadHash: text('payload_hash').notNull(),
    status: text('status').notNull(),
    attempts: integer('attempts').notNull().default(0),
    sentAt: at('sent_at'),
    firstFailedAt: at('first_failed_at'),
    lastError: text('last_error'),
    overdueRaisedAt: at('overdue_raised_at'),
    onsaleDeferredSince: at('onsale_deferred_since'),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'kopis_report_pk', columns: [t.reportDate, t.eventId] }),
    index('kopis_report_event_idx').on(t.eventId, t.reportDate.desc()),
    check('kopis_report_status_check', sql`${t.status} in ('SENT', 'FAILED', 'RETRYING')`),
    check('kopis_report_attempts_check', sql`${t.attempts} >= 0`),
  ],
);
