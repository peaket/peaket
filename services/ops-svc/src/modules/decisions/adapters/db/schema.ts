// 결정 기록 표(docs/data.md §2 decision_record, ops 0062). 마이그레이션 SQL이 정본이고 이 정의는 같은 칸을 읽고 쓴다.
import { integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const decisionRecord = pgTable('decision_record', {
  id: uuid('id').primaryKey(),
  eventId: uuid('event_id').notNull(),
  triggerRule: text('trigger_rule').notNull(),
  triggerStage: text('trigger_stage').notNull(),
  fraudRuleTrialId: uuid('fraud_rule_trial_id'),
  kind: text('kind').notNull(),
  summary: text('summary').notNull(),
  decision: text('decision').notNull(),
  evidenceStrength: text('evidence_strength').notNull(),
  expectedEffect: jsonb('expected_effect').$type<{ metric: string; target: string; checkAfterEvents?: number }>().notNull(),
  revertCondition: text('revert_condition'),
  ref: text('ref'),
  partnerResponse: text('partner_response'),
  partnerNote: text('partner_note'),
  partnerRespondedAt: timestamp('partner_responded_at', { withTimezone: true, mode: 'date' }),
  status: text('status').notNull(),
  checkResult: text('check_result'),
  decidedBy: uuid('decided_by').notNull(),
  decidedAt: timestamp('decided_at', { withTimezone: true, mode: 'date' }).notNull(),
  version: integer('version').notNull(),
});
