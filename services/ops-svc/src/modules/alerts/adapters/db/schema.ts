// 경보 기록 표(docs/data.md ops_alert_record, ops 0063). 마이그레이션 SQL이 정본이고 이 정의는 같은 칸을 읽고 쓴다.
import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const opsAlertRecord = pgTable('ops_alert_record', {
  id: uuid('id').primaryKey(),
  alertId: text('alert_id').notNull(),
  status: text('status').notNull(),
  severity: text('severity').notNull(),
  kind: text('kind').notNull(),
  eventId: uuid('event_id'),
  journey: text('journey'),
  dependency: text('dependency'),
  title: text('title').notNull(),
  runbookUrl: text('runbook_url'),
  dashboardUrl: text('dashboard_url'),
  exploreUrl: text('explore_url'),
  foldedUnder: text('folded_under'),
  startsAt: timestamp('starts_at', { withTimezone: true, mode: 'date' }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true, mode: 'date' }),
  receivedAt: timestamp('received_at', { withTimezone: true, mode: 'date' }).notNull(),
});
