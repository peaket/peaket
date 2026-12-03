// 수요 예측 줄(docs/data.md demand_forecast, ops 0059, ADR-0416). CHECK·색인은 마이그레이션이 정본이다.
import { integer, numeric, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const demandForecast = pgTable('demand_forecast', {
  id: uuid('id').primaryKey(),
  eventId: uuid('event_id').notNull(),
  computedAt: timestamp('computed_at', { withTimezone: true, mode: 'date' }).notNull(),
  trigger: text('trigger').notNull(),
  subscribers: integer('subscribers').notNull(),
  ratioMedian: numeric('ratio_median', { mode: 'number' }).notNull(),
  ratioUpper: numeric('ratio_upper', { mode: 'number' }).notNull(),
  sampleCount: integer('sample_count').notNull(),
  expectedMedian: integer('expected_median').notNull(),
  expectedUpper: integer('expected_upper').notNull(),
  suggestedScale: text('suggested_scale').notNull(),
});
