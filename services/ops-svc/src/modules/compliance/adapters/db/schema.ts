// 법정 통보 표(F-07-11, docs/data.md §2 takedown_notice·takedown_notice_action, ops 0040).
// ops 논리 DB다. core-svc의 takedown_action과는 외래키 없이 noticeId만 맞춘다.
import { sql } from 'drizzle-orm';
import { boolean, check, customType, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({ dataType: () => 'bytea' });

export const takedownNotice = pgTable(
  'takedown_notice',
  {
    id: uuid('id').primaryKey(),
    requestedBy: text('requested_by').notNull(),
    idempotencyKey: uuid('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    requester: text('requester').notNull(),
    agencyName: text('agency_name').notNull(),
    receivedAt: at('received_at').notNull(),
    deadline: text('deadline').notNull(),
    dueAt: at('due_at').notNull(),
    reviewIds: jsonb('review_ids').$type<string[]>().notNull(),
    summary: text('summary').notNull().default(''),
    status: text('status').notNull().default('OPEN'),
    takenDownAt: at('taken_down_at'),
    withdrawnAt: at('withdrawn_at'),
    createdAt: at('created_at').notNull(),
    updatedAt: at('updated_at').notNull(),
  },
  (t) => [
    check('takedown_notice_status_check', sql`${t.status} in ('OPEN', 'TAKEN_DOWN', 'WITHDRAWN')`),
    check('takedown_notice_deadline_check', sql`${t.deadline} in ('H24', 'H10')`),
    check('takedown_notice_requester_check', sql`${t.requester} in ('AGENCY', 'POLICE')`),
    check('takedown_notice_agency_check', sql`char_length(${t.agencyName}) between 1 and 100`),
    check('takedown_notice_summary_check', sql`char_length(${t.summary}) <= 2000`),
    uniqueIndex('takedown_notice_requested_idempotency_uq').on(t.requestedBy, t.idempotencyKey),
    index('takedown_notice_status_due_idx').on(t.status, t.dueAt),
    index('takedown_notice_due_idx').on(t.dueAt),
  ],
);

export const takedownNoticeAction = pgTable(
  'takedown_notice_action',
  {
    id: uuid('id').primaryKey(),
    noticeId: uuid('notice_id').notNull(),
    action: text('action').notNull(),
    idempotencyKey: uuid('idempotency_key').notNull(),
    requestHash: bytea('request_hash').notNull(),
    reason: text('reason').notNull(),
    actorRef: uuid('actor_ref').notNull(),
    createdAt: at('created_at').notNull(),
  },
  (t) => [
    check('takedown_notice_action_action_check', sql`${t.action} in ('TAKEDOWN', 'WITHDRAWAL')`),
    check('takedown_notice_action_reason_check', sql`char_length(${t.reason}) between 1 and 2000`),
    uniqueIndex('takedown_notice_action_notice_action_key_uq').on(t.noticeId, t.action, t.idempotencyKey),
  ],
);

// 법정 자료 요청(F-07-11, FR-034, docs/data.md §2 data_request). 점검표·범위·추출·제출 대장.
// 대상자 식별값(subjects)은 FULL 역할에만 내보내고 감사 payload에는 싣지 않는다.
export const dataRequest = pgTable(
  'data_request',
  {
    id: uuid('id').primaryKey(),
    requestedBy: text('requested_by').notNull(),
    idempotencyKey: uuid('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    requester: text('requester').notNull(),
    agencyName: text('agency_name').notNull(),
    kind: text('kind').notNull(),
    receivedAt: at('received_at').notNull(),
    dueAt: at('due_at').notNull(),
    legalBasis: text('legal_basis').notNull(),
    purpose: text('purpose').notNull(),
    subjects: jsonb('subjects').$type<{ kind: string; value: string }[]>().notNull(),
    dataItems: jsonb('data_items').$type<string[]>().notNull(),
    periodFrom: at('period_from'),
    periodTo: at('period_to'),
    checklist: jsonb('checklist').$type<Record<string, boolean>>().notNull(),
    /** 허가서 없이 온 긴급 요청의 구분·확인과 폐기 요구 기록(ADR-0549). 보통 요청은 null */
    emergency: jsonb('emergency').$type<Record<string, unknown>>(),
    legalBasisChecked: boolean('legal_basis_checked').notNull(),
    note: text('note').notNull().default(''),
    status: text('status').notNull().default('RECEIVED'),
    refusalReason: text('refusal_reason'),
    extractionScope: jsonb('extraction_scope').$type<Record<string, unknown>>(),
    extractionRequestedBy: uuid('extraction_requested_by'),
    approvalExpiresAt: at('approval_expires_at'),
    submissionSha256: bytea('submission_sha256'),
    submittedAt: at('submitted_at'),
    retainUntil: at('retain_until'),
    /** 삭제 보류 근거 건 ID. 있으면 이 요청의 파일과 대상자 값을 지우지 않는다 */
    deleteHoldRef: uuid('delete_hold_ref'),
    /** 보존 끝으로 대상자 값을 지운 때. 그때 subjects는 빈 목록이다 */
    subjectsErasedAt: at('subjects_erased_at'),
    version: integer('version').notNull().default(1),
    createdAt: at('created_at').notNull(),
    updatedAt: at('updated_at').notNull(),
  },
  (t) => [
    check('data_request_status_check', sql`${t.status} in ('RECEIVED', 'REFUSED', 'PENDING_APPROVAL', 'APPROVED', 'EXTRACTED', 'SUBMITTED')`),
    check('data_request_requester_check', sql`${t.requester} in ('AGENCY', 'POLICE')`),
    check('data_request_kind_check', sql`${t.kind} in ('REPORT', 'CDR', 'SUBSCRIBER')`),
    check('data_request_agency_check', sql`char_length(${t.agencyName}) between 1 and 100`),
    check('data_request_legal_basis_check', sql`char_length(${t.legalBasis}) between 1 and 500`),
    check('data_request_purpose_check', sql`char_length(${t.purpose}) between 1 and 2000`),
    check('data_request_note_check', sql`char_length(${t.note}) <= 2000`),
    check('data_request_subjects_check', sql`jsonb_typeof(${t.subjects}) = 'array' and case when ${t.subjectsErasedAt} is null then jsonb_array_length(${t.subjects}) between 1 and 100 else jsonb_array_length(${t.subjects}) = 0 end`),
    check('data_request_data_items_check', sql`jsonb_typeof(${t.dataItems}) = 'array' and jsonb_array_length(${t.dataItems}) between 1 and 5`),
    check('data_request_version_check', sql`${t.version} > 0`),
    check('data_request_emergency_check', sql`${t.emergency} is null or (${t.kind} = 'CDR' and ${t.emergency} ->> 'basis' in ('LIFE_THREAT', 'OTHER'))`),
    uniqueIndex('data_request_requested_idempotency_uq').on(t.requestedBy, t.idempotencyKey),
    index('data_request_status_due_idx').on(t.status, t.dueAt),
    index('data_request_due_idx').on(t.dueAt),
  ],
);

export const dataRequestApproval = pgTable(
  'data_request_approval',
  {
    id: uuid('id').primaryKey(),
    requestId: uuid('request_id').notNull(),
    requesterId: uuid('requester_id'),
    deciderId: uuid('decider_id'),
    decision: text('decision').notNull(),
    reason: text('reason'),
    decidedAt: at('decided_at').notNull(),
  },
  (t) => [
    check('data_request_approval_decision_check', sql`${t.decision} in ('APPROVED', 'REJECTED_REVISE', 'REJECTED_DECLINE', 'EXPIRED')`),
    check('data_request_approval_separation_check', sql`${t.deciderId} is null or ${t.requesterId} is null or ${t.deciderId} <> ${t.requesterId}`),
    check('data_request_approval_reason_check', sql`${t.reason} is null or char_length(${t.reason}) between 1 and 2000`),
    index('data_request_approval_request_idx').on(t.requestId, t.decidedAt),
  ],
);

export const provisionLedger = pgTable(
  'provision_ledger',
  {
    id: uuid('id').primaryKey(),
    requestId: uuid('request_id').notNull(),
    submittedAt: at('submitted_at').notNull(),
    recipient: text('recipient').notNull(),
    channel: text('channel').notNull(),
    fileSha256: bytea('file_sha256').notNull(),
    retainUntil: at('retain_until'),
    createdAt: at('created_at').notNull(),
    // 진행 중인 수사·분쟁 건의 ID. 있으면 보존 끝이 지나도 지우지 않는다(0086)
    deleteHoldRef: uuid('delete_hold_ref'),
  },
  (t) => [
    check('provision_ledger_recipient_check', sql`char_length(${t.recipient}) between 1 and 200`),
    check('provision_ledger_channel_check', sql`char_length(${t.channel}) between 1 and 200`),
    uniqueIndex('provision_ledger_request_uq').on(t.requestId),
  ],
);

// 법정 원본·제출 파일 메타데이터. 바이트는 DB에 두지 않고 Blob 포트(운영 S3)에 둔다.
export const complianceDocument = pgTable(
  'compliance_document',
  {
    id: uuid('id').primaryKey(),
    ownerKind: text('owner_kind').notNull(),
    ownerId: uuid('owner_id').notNull(),
    kind: text('kind').notNull(),
    mediaType: text('media_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: bytea('sha256').notNull(),
    scanStatus: text('scan_status').notNull().default('PENDING'),
    originalName: text('original_name').notNull(),
    objectKey: text('object_key').notNull(),
    uploadedBy: text('uploaded_by').notNull(),
    uploadedAt: at('uploaded_at').notNull(),
    /** 삭제 보류 근거 건 ID. 있으면 보존 끝이 지나도 지우지 않는다(ops 0107) */
    deleteHoldRef: uuid('delete_hold_ref'),
  },
  (t) => [
    check('compliance_document_owner_check', sql`${t.ownerKind} in ('NOTICE', 'DATA_REQUEST')`),
    check('compliance_document_kind_check', sql`${t.kind} in ('OFFICIAL_LETTER', 'COURT_WARRANT', 'SUBMISSION_FILE', 'TAKEDOWN_REPORT')`),
    check('compliance_document_media_check', sql`${t.mediaType} in ('application/pdf', 'text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')`),
    check('compliance_document_scan_check', sql`${t.scanStatus} in ('PENDING', 'CLEAN', 'THREAT')`),
    check('compliance_document_size_check', sql`${t.sizeBytes} between 0 and 20971520`),
    check('compliance_document_name_check', sql`char_length(${t.originalName}) between 1 and 200`),
    index('compliance_document_owner_idx').on(t.ownerKind, t.ownerId),
    index('compliance_document_scan_idx').on(t.scanStatus),
  ],
);

// 보안 사고와 의무별 신고·통지 기록(FR-063, docs/data.md §2 security_incident·incident_filing).
export const securityIncident = pgTable(
  'security_incident',
  {
    id: uuid('id').primaryKey(),
    createdBy: text('created_by').notNull(),
    idempotencyKey: uuid('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    kind: text('kind').notNull(),
    awareAt: at('aware_at').notNull(),
    affectedCount: integer('affected_count'),
    sensitiveOrUnique: boolean('sensitive_or_unique').notNull(),
    externalAccess: boolean('external_access').notNull(),
    summary: text('summary').notNull().default(''),
    outageStartedAt: at('outage_started_at'),
    outageEndedAt: at('outage_ended_at'),
    decision: text('decision'),
    decisionReason: text('decision_reason'),
    decidedBy: uuid('decided_by'),
    decidedAt: at('decided_at'),
    decisionIdempotencyKey: uuid('decision_idempotency_key'),
    decisionRequestHash: text('decision_request_hash'),
    status: text('status').notNull().default('OPEN'),
    closureIdempotencyKey: uuid('closure_idempotency_key'),
    closureRequestHash: text('closure_request_hash'),
    closedAt: at('closed_at'),
    duties: jsonb('duties').$type<{ duty: string; dueAtMs: number | null }[]>().notNull(),
    version: integer('version').notNull().default(1),
    createdAt: at('created_at').notNull(),
    updatedAt: at('updated_at').notNull(),
  },
  (t) => [
    check('security_incident_kind_check', sql`${t.kind} in ('INTRUSION', 'PERSONAL_DATA', 'PERSONAL_DATA_POSSIBLE')`),
    check('security_incident_status_check', sql`${t.status} in ('OPEN', 'CLOSED')`),
    check('security_incident_decision_check', sql`${t.decision} is null or ${t.decision} in ('APPLICABLE', 'UNDECIDED', 'NOT_APPLICABLE')`),
    check('security_incident_summary_check', sql`char_length(${t.summary}) <= 2000`),
    check('security_incident_affected_check', sql`${t.affectedCount} is null or ${t.affectedCount} >= 0`),
    check('security_incident_version_check', sql`${t.version} > 0`),
    uniqueIndex('security_incident_created_idempotency_uq').on(t.createdBy, t.idempotencyKey),
    index('security_incident_status_idx').on(t.status),
  ],
);

export const incidentFiling = pgTable(
  'incident_filing',
  {
    id: uuid('id').primaryKey(),
    incidentId: uuid('incident_id').notNull(),
    duty: text('duty').notNull(),
    dueAt: at('due_at'),
    channel: text('channel').notNull(),
    doneAt: at('done_at').notNull(),
    summary: text('summary').notNull(),
    createdAt: at('created_at').notNull(),
  },
  (t) => [
    check('incident_filing_duty_check', sql`${t.duty} in ('KISA_REPORT_24H', 'ADDITIONAL_24H', 'USER_NOTICE', 'RELIEF_14D', 'SUBJECT_NOTICE_72H', 'PIPC_REPORT_72H', 'POSSIBILITY_NOTICE_72H', 'NOT_LEAKED_NOTICE')`),
    check('incident_filing_channel_check', sql`char_length(${t.channel}) between 1 and 200`),
    check('incident_filing_summary_check', sql`char_length(${t.summary}) between 1 and 2000`),
    index('incident_filing_incident_idx').on(t.incidentId, t.doneAt),
  ],
);

// 접속기록 정기 점검과 이상 건(FR-064, docs/data.md §2 access_review·access_finding).
export const accessReview = pgTable(
  'access_review',
  {
    id: uuid('id').primaryKey(),
    period: text('period').notNull(),
    windowFrom: at('window_from').notNull(),
    windowTo: at('window_to').notNull(),
    reviewer: uuid('reviewer').notNull(),
    dueAt: at('due_at').notNull(),
    completedAt: at('completed_at'),
    version: integer('version').notNull().default(1),
    createdAt: at('created_at').notNull(),
    updatedAt: at('updated_at').notNull(),
  },
  (t) => [
    check('access_review_period_check', sql`${t.period} ~ '^\\d{4}-(0[1-9]|1[0-2])$'`),
    check('access_review_version_check', sql`${t.version} > 0`),
    uniqueIndex('access_review_period_uq').on(t.period),
    index('access_review_due_idx').on(t.dueAt),
  ],
);

export const accessFinding = pgTable(
  'access_finding',
  {
    id: uuid('id').primaryKey(),
    reviewId: uuid('review_id').notNull(),
    rule: text('rule').notNull(),
    subjectAccountId: uuid('subject_account_id').notNull(),
    detectedAt: at('detected_at').notNull(),
    reason: text('reason'),
    action: text('action'),
    selfReviewDemo: boolean('self_review_demo').notNull().default(false),
    closedBy: uuid('closed_by'),
    closedAt: at('closed_at'),
    version: integer('version').notNull().default(1),
    createdAt: at('created_at').notNull(),
    updatedAt: at('updated_at').notNull(),
  },
  (t) => [
    check('access_finding_rule_check', sql`${t.rule} in ('REPEAT_DOWNLOAD', 'BULK_DOWNLOAD', 'OFF_HOURS', 'OUTSIDE_IP', 'OUT_OF_SCOPE', 'INV_CASE_VOLUME', 'INV_EXPORT_VOLUME', 'MANUAL_REVIEW')`),
    check('access_finding_action_check', sql`${t.action} is null or ${t.action} in ('NONE', 'REPORTED', 'RECALLED', 'DELETED', 'ACCESS_REVOKED', 'INCIDENT')`),
    check('access_finding_reason_check', sql`${t.reason} is null or char_length(${t.reason}) between 1 and 2000`),
    check('access_finding_version_check', sql`${t.version} > 0`),
    index('access_finding_review_idx').on(t.reviewId),
    index('access_finding_subject_idx').on(t.subjectAccountId, t.closedAt),
  ],
);
