// 대기실 공지 템플릿 표(F-03-5 OPS-410, docs/data.md §2 notice_template·notice_template_approval, ops 0044).
// ops 논리 DB다. 명령 7의 templateId(slug)는 unique이고, 승인 기록은 내부 UUID(template_id)로 잇는다(외래키 없음).
import { sql } from 'drizzle-orm';
import { bigserial, boolean, check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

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

// 알림 템플릿 판·사건(SCR-073, docs/data.md §2 notification_template·notification_template_event, ADR-0391).
// 문안은 코드에 있고 여기에는 해시·스냅숏·상태·사건만 둔다. (kind, locale)마다 ACTIVE는 하나다(부분 유일 인덱스).
export const notificationTemplate = pgTable(
  'notification_template',
  {
    id: uuid('id').primaryKey(),
    kind: text('kind').notNull(),
    locale: text('locale').notNull(),
    version: integer('version').notNull(),
    status: text('status').notNull().default('DRAFT'),
    templateCode: text('template_code').notNull(),
    channelId: text('channel_id').notNull(),
    categoryCode: text('category_code'),
    messageType: text('message_type').notNull().default('BA'),
    emphasizeType: text('emphasize_type').notNull().default('NONE'),
    buttons: jsonb('buttons').$type<readonly Readonly<Record<string, unknown>>[]>().notNull(),
    securityFlag: boolean('security_flag').notNull().default(false),
    contentSha256: text('content_sha256').notNull(),
    gitSha: text('git_sha').notNull(),
    bodySnapshot: text('body_snapshot').notNull(),
    fallbackBodySnapshot: text('fallback_body_snapshot').notNull(),
    provider: text('provider'),
    providerTemplateId: text('provider_template_id'),
    providerStatus: text('provider_status'),
    rejectReasonCode: text('reject_reason_code'),
    reviewChecklistVersion: text('review_checklist_version'),
    reviewedBy: text('reviewed_by'),
    submittedBy: text('submitted_by'),
    activatedBy: text('activated_by'),
    createdAt: at('created_at').notNull(),
    reviewedAt: at('reviewed_at'),
    submittedAt: at('submitted_at'),
    providerDecidedAt: at('provider_decided_at'),
    activatedAt: at('activated_at'),
    retiredAt: at('retired_at'),
  },
  (t) => [
    check('notification_template_locale_check', sql`${t.locale} in ('ko', 'en', 'ja', 'zh')`),
    check('notification_template_version_check', sql`${t.version} > 0`),
    check(
      'notification_template_status_check',
      sql`${t.status} in ('DRAFT', 'IN_REVIEW', 'READY', 'SUBMITTED', 'APPROVED', 'REJECTED', 'ACTIVE', 'RETIRED', 'SUSPENDED')`,
    ),
    check('notification_template_message_type_check', sql`${t.messageType} in ('BA', 'EX', 'AD', 'MI')`),
    check('notification_template_emphasize_type_check', sql`${t.emphasizeType} in ('NONE', 'TEXT', 'IMAGE', 'ITEM_LIST')`),
    check('notification_template_kind_check', sql`char_length(${t.kind}) between 1 and 64`),
    check('notification_template_content_sha256_check', sql`${t.contentSha256} ~ '^[a-f0-9]{64}$'`),
    check(
      'notification_template_provider_status_check',
      sql`${t.providerStatus} is null or ${t.providerStatus} in ('PENDING', 'INSPECTING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'DELETED', 'UNKNOWN')`,
    ),
    check(
      'notification_template_reject_reason_check',
      sql`${t.rejectReasonCode} is null or ${t.rejectReasonCode} in ('CONTENT_PROHIBITED', 'AD_UNDECLARED', 'VARIABLE_INVALID', 'LINK_INVALID', 'LENGTH', 'DUPLICATE', 'PROVIDER_TEMPORARY', 'OTHER')`,
    ),
    uniqueIndex('notification_template_version_uq').on(t.kind, t.locale, t.version),
    uniqueIndex('notification_template_provider_code_uq').on(t.provider, t.templateCode),
    uniqueIndex('notification_template_provider_id_uq').on(t.provider, t.providerTemplateId).where(sql`${t.providerTemplateId} is not null`),
    uniqueIndex('notification_template_active_uq').on(t.kind, t.locale).where(sql`${t.status} = 'ACTIVE'`),
    index('notification_template_status_created_idx').on(t.status, t.createdAt),
  ],
);

export const notificationTemplateEvent = pgTable(
  'notification_template_event',
  {
    // 같은 시각에 들어간 사건(검토 요청·승인)의 차례를 지키는 내부 번호. 응답에는 싣지 않는다
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    id: uuid('id').primaryKey(),
    templateId: uuid('template_id').notNull(),
    event: text('event').notNull(),
    actorId: text('actor_id'),
    reasonCode: text('reason_code'),
    note: text('note'),
    contentSha256: text('content_sha256'),
    createdAt: at('created_at').notNull(),
  },
  (t) => [
    check(
      'notification_template_event_event_check',
      sql`${t.event} in ('REGISTERED', 'REVIEW_REQUESTED', 'REVIEW_APPROVED', 'REVIEW_REJECTED', 'SUBMITTED', 'PROVIDER_APPROVED', 'PROVIDER_REJECTED', 'ACTIVATED', 'RETIRED', 'SUSPENDED')`,
    ),
    check('notification_template_event_note_check', sql`${t.note} is null or char_length(${t.note}) between 1 and 1000`),
    check('notification_template_event_sha256_check', sql`${t.contentSha256} is null or ${t.contentSha256} ~ '^[a-f0-9]{64}$'`),
    index('notification_template_event_template_seq_idx').on(t.templateId, t.seq),
  ],
);
