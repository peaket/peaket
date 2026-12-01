// 대기실 공지 템플릿 표(F-03-5 OPS-410, docs/data.md §2 notice_template·notice_template_approval, ops 0044).
// ops 논리 DB다. 명령 7의 templateId(slug)는 unique이고, 승인 기록은 내부 UUID(template_id)로 잇는다(외래키 없음).
import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const noticeTemplate = pgTable(
  'notice_template',
  {
    id: uuid('id').primaryKey(),
    templateId: text('template_id').notNull(),
    title: text('title').notNull(),
    texts: jsonb('texts').$type<Partial<Record<string, string>>>().notNull(),
    status: text('status').notNull().default('IN_REVIEW'),
    approvedBy: text('approved_by'),
    approvedRole: text('approved_role'),
    approvedAt: at('approved_at'),
    lastUsedAt: at('last_used_at'),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdByRole: text('created_by_role').notNull(),
    idempotencyKey: uuid('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    createdAt: at('created_at').notNull(),
    updatedAt: at('updated_at').notNull(),
  },
  (t) => [
    check('notice_template_status_check', sql`${t.status} in ('IN_REVIEW', 'APPROVED')`),
    check('notice_template_version_check', sql`${t.version} > 0`),
    check('notice_template_title_check', sql`char_length(${t.title}) between 1 and 60`),
    uniqueIndex('notice_template_template_id_uq').on(t.templateId),
    uniqueIndex('notice_template_created_idempotency_uq').on(t.createdBy, t.idempotencyKey),
    index('notice_template_status_created_idx').on(t.status, t.createdAt),
  ],
);

export const noticeTemplateApproval = pgTable(
  'notice_template_approval',
  {
    id: uuid('id').primaryKey(),
    templateId: uuid('template_id').notNull(),
    reviewedVersion: integer('reviewed_version').notNull(),
    approvedVersion: integer('approved_version').notNull(),
    approvedBy: text('approved_by').notNull(),
    approvedRole: text('approved_role').notNull(),
    approvedAt: at('approved_at').notNull(),
  },
  (t) => [
    check('notice_template_approval_versions_check', sql`${t.reviewedVersion} > 0 and ${t.approvedVersion} > ${t.reviewedVersion}`),
    index('notice_template_approval_template_at_idx').on(t.templateId, t.approvedAt),
  ],
);
