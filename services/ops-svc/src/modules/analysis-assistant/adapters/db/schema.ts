// 분석 도우미의 표(ops 0165, docs/data.md §2 analysis_*).
import { boolean, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const time = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const analysisConversation = pgTable('analysis_conversation', {
  id: uuid('id').primaryKey(),
  ownerId: uuid('owner_id').notNull(),
  lastAskedAt: time('last_asked_at').notNull(),
});

export const analysisQuestion = pgTable('analysis_question', {
  id: uuid('id').primaryKey(),
  conversationId: uuid('conversation_id').notNull(),
  askedBy: uuid('asked_by').notNull(),
  askedAt: time('asked_at').notNull(),
  eventId: uuid('event_id').notNull(),
  text: text('question_text').notNull(),
  status: text('status').notNull(),
  step: text('step'),
  isPilot: boolean('is_pilot').notNull(),
  aiVersion: text('ai_version').notNull(),
  /** 지표로 답했는지 AI가 쓴 SQL로 답했는지. 확인 담당자는 SQL 답만 본다 */
  route: text('route'),
  calculation: jsonb('calculation'),
  answer: jsonb('answer'),
  askBack: jsonb('ask_back'),
  cannot: jsonb('cannot_answer'),
  notes: jsonb('run_notes'),
  routerMicros: integer('router_cost_micros').notNull().default(0),
  sqlMicros: integer('sql_cost_micros').notNull().default(0),
  feedback: text('feedback'),
  expected: text('expected_answer'),
  expectedAt: time('expected_at'),
  expectedBy: uuid('expected_by'),
  verdict: text('verdict'),
  verdictAt: time('verdict_at'),
  verdictBy: uuid('verdict_by'),
  finishedAt: time('finished_at'),
});

export const analysisPin = pgTable('analysis_pin', {
  id: uuid('id').primaryKey(),
  ownerId: uuid('owner_id').notNull(),
  title: text('title').notNull(),
  calculation: jsonb('calculation').notNull(),
  block: jsonb('block').notNull(),
  needsCheck: boolean('needs_check').notNull(),
  createdAt: time('created_at').notNull(),
});

export const analysisSetting = pgTable('analysis_setting', {
  id: integer('id').primaryKey(),
  version: integer('version').notNull(),
  enabled: boolean('enabled').notNull(),
  sqlMode: text('sql_mode').notNull(),
  stoppedReason: text('stopped_reason'),
  pilotMembers: uuid('pilot_members').array().notNull(),
  reviewers: uuid('reviewers').array().notNull(),
  evaluation: jsonb('evaluation'),
  changedAt: time('changed_at'),
});
