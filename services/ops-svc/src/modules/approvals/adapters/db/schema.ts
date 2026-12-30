// 승인 업무 Drizzle 스키마(ops DB approval_request·approval_vote·promoter_contract_change, BAT-615, ADR-0320).
import { sql } from 'drizzle-orm';
import { bigint, check, index, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const amount = (name: string) => bigint(name, { mode: 'number' });

export const approvalRequest = pgTable(
  'approval_request',
  {
    id: uuid('id').primaryKey(),
    kind: text('kind').notNull(),
    targetRef: text('target_ref').notNull(),
    /** 결제자 계정(F-06-3, 0038). 응답·감사·로그에 싣지 않는다 */
    targetAccountId: uuid('target_account_id'),
    /** 양도 회수 승인 시점의 보유자(F-06-3, 0039) */
    expectedHolderAccountId: uuid('expected_holder_account_id'),
    /** 재량 면제의 여러 주문(F-06-3, 0038) */
    relatedOrderIds: jsonb('related_order_ids').$type<string[]>(),
    fraudAction: text('fraud_action'),
    requestedRole: text('requested_role'),
    amount: amount('amount'),
    reasonCode: text('reason_code'),
    reasonText: text('reason_text').notNull().default(''),
    evidenceChecked: text('evidence_checked'),
    requestedBy: uuid('requested_by').notNull(),
    requesterRole: text('requester_role').notNull().default(''),
    requiredApprovals: integer('required_approvals').notNull().default(2),
    status: text('status').notNull().default('PENDING_APPROVAL'),
    closeReason: text('close_reason'),
    dueAt: at('due_at'),
    /** 양도 회수의 소명 기한(요청 + 1일, F-06-3) */
    appealNotBefore: at('appeal_not_before'),
    /** 양도 회수의 입장 시작(F-06-3) */
    entryStartsAt: at('entry_starts_at'),
    /** 1영업일 상위 알림을 한 번만 열기 위한 시각(F-06-3) */
    escalatedAt: at('escalated_at'),
    approverId: uuid('approver_id'),
    createdAt: at('created_at').notNull(),
    updatedAt: at('updated_at').notNull(),
    version: integer('version').notNull().default(1),
    /** 양도 회수의 예고와 소명(ops 0126, ADR-0623). 다른 종류와 옛 업무는 비어 있다 */
    reclaimEventId: uuid('reclaim_event_id'),
    reclaimSeatLabel: text('reclaim_seat_label'),
    reclaimNoticeState: text('reclaim_notice_state'),
    reclaimAppealId: uuid('reclaim_appeal_id'),
    reclaimAppealSubmittedAt: at('reclaim_appeal_submitted_at'),
  },
  (t) => [
    check('approval_request_status_check', sql`${t.status} in ('REQUESTED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'ESCALATED', 'EXECUTING', 'DONE', 'FAILED', 'WITHDRAWN', 'EXPIRED')`),
    check('approval_request_required_approvals_check', sql`${t.requiredApprovals} between 1 and 3`),
    index('approval_request_status_idx').on(t.status, t.createdAt),
    index('approval_request_target_account_idx').on(t.kind, t.targetAccountId, t.createdAt),
    check('approval_request_reclaim_notice_state_check', sql`${t.reclaimNoticeState} is null or ${t.reclaimNoticeState} in ('NONE', 'SENDING', 'OPEN', 'CLOSED')`),
    check('approval_request_reclaim_appeal_check', sql`(${t.reclaimAppealId} is null) = (${t.reclaimAppealSubmittedAt} is null)`),
    index('approval_request_reclaim_notice_idx').on(t.createdAt).where(sql`${t.reclaimNoticeState} in ('NONE', 'SENDING', 'OPEN')`),
  ],
);

export const approvalVote = pgTable(
  'approval_vote',
  {
    requestId: uuid('request_id').notNull().references(() => approvalRequest.id),
    approverId: uuid('approver_id').notNull(),
    requesterId: uuid('requester_id').notNull(),
    approvedAt: at('approved_at').notNull(),
    reason: text('reason'),
  },
  (t) => [primaryKey({ columns: [t.requestId, t.approverId] }), check('approval_vote_not_requester_check', sql`${t.approverId} <> ${t.requesterId}`)],
);

/** 운영 결제 도구 승인 업무의 도구 값(FEAT-payment-ops-tools-2026-12-18, ADR-0477 결정 1). 원문·사유 글·개인정보는 두지 않는다 */
export const paymentOpsAction = pgTable(
  'payment_ops_action',
  {
    approvalId: uuid('approval_id')
      .primaryKey()
      .references(() => approvalRequest.id),
    action: text('action').notNull(),
    domain: text('domain').notNull(),
    targetId: uuid('target_id').notNull(),
    orderId: uuid('order_id').notNull(),
    cancellationId: text('cancellation_id').notNull(),
    attempt: smallint('attempt').notNull(),
    amount: integer('amount').notNull(),
    pg: text('pg').notNull(),
    status: text('status').notNull(),
    precheck: jsonb('precheck').$type<Record<string, unknown>>().notNull(),
    result: jsonb('result').$type<Record<string, unknown> | null>(),
    resultCode: text('result_code'),
    createdAt: at('created_at').notNull(),
    updatedAt: at('updated_at').notNull(),
    executedAt: at('executed_at'),
  },
  (t) => [
    check('payment_ops_action_action_check', sql`${t.action} in ('REFUND_RESEND', 'RECORD_PG_REFUND')`),
    check('payment_ops_action_domain_check', sql`${t.domain} in ('TICKET', 'GOODS', 'WALKUP')`),
    check('payment_ops_action_attempt_check', sql`${t.attempt} between 0 and 3`),
    check('payment_ops_action_amount_check', sql`${t.amount} > 0`),
    check('payment_ops_action_pg_check', sql`${t.pg} in ('TOSS', 'PORTONE', 'SIMULATOR')`),
    check('payment_ops_action_status_check', sql`${t.status} in ('PENDING_APPROVAL', 'EXECUTING', 'DONE', 'FAILED', 'REJECTED')`),
    uniqueIndex('payment_ops_action_open_uq')
      .on(t.domain, t.targetId, t.cancellationId, t.attempt)
      .where(sql`${t.status} in ('PENDING_APPROVAL', 'EXECUTING', 'FAILED')`),
  ],
);

export const promoterContractChange = pgTable('promoter_contract_change', {
  approvalId: uuid('approval_id')
    .primaryKey()
    .references(() => approvalRequest.id),
  promoterId: uuid('promoter_id').notNull(),
  currentCommissionRateBp: integer('current_commission_rate_bp').notNull(),
  currentGuaranteeRateBp: integer('current_guarantee_rate_bp').notNull(),
  currentGuaranteeKind: text('current_guarantee_kind').notNull(),
  currentValidFrom: at('current_valid_from').notNull(),
  requestedCommissionRateBp: integer('requested_commission_rate_bp'),
  requestedGuaranteeRateBp: integer('requested_guarantee_rate_bp'),
  requestedGuaranteeKind: text('requested_guarantee_kind'),
  reasonText: text('reason_text').notNull(),
  createdAt: at('created_at').notNull(),
});
