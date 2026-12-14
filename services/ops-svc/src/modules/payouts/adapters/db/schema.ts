// 지급 승인 업무 Drizzle 스키마(ops DB payout_batch_approval).
// F-06-3-s2b 1단계: 지급 승인의 정본은 공용 승인 표(approval_request kind PAYOUT_BATCH·approval_vote)이고,
// 이 표는 지급 고유 값(묶음·결제사·지급일·지문·실패 사유·승인·실행 시각)만 둔다. 옛 payout_approval은
// N-1 호환·되돌리기용 그림자라 새 코드의 Drizzle 표로 두지 않는다(쓰기는 drizzle-store의 raw SQL).
// 정본: docs/data.md payout_batch_approval, docs/features/settlement.md §5.1·§10, ops 마이그레이션 0061.
import { sql } from 'drizzle-orm';
import { boolean, check, date, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const payoutBatchApproval = pgTable(
  'payout_batch_approval',
  {
    /** 승인 업무 ID(approval_request.id). 다른 컨텍스트 스키마를 가져오지 않으려고 외래키는 마이그레이션이 건다 */
    approvalId: uuid('approval_id').primaryKey(),
    /** payment payout_batch.id. approval_request.target_ref와 같은 값 */
    batchId: uuid('batch_id').notNull(),
    pg: text('pg').notNull(),
    pgStore: text('pg_store').notNull(),
    payoutDate: date('payout_date', { mode: 'string' }).notNull(),
    statementCount: integer('statement_count').notNull(),
    /** payment가 묶음을 만들 때 계산한 지급 대상 지문(64자 소문자 16진). 옛 행은 없을 수 있다 */
    payeeDigest: text('payee_digest'),
    /** 화면 closeReason·감사 payload가 읽는 운영 메시지. 공용 close_reason과 섞지 않는다 */
    failure: text('failure'),
    approvedAt: at('approved_at'),
    executedAt: at('executed_at'),
  },
  (t) => [
    check('payout_batch_approval_pg_check', sql`${t.pg} in ('TOSS', 'PORTONE')`),
    check('payout_batch_approval_pg_store_check', sql`${t.pgStore} in ('STANDARD', 'ESCROW')`),
    check('payout_batch_approval_statement_count_check', sql`${t.statementCount} >= 0`),
    check('payout_batch_approval_payee_digest_check', sql`${t.payeeDigest} is null or ${t.payeeDigest} ~ '^[0-9a-f]{64}$'`),
    index('payout_batch_approval_batch_idx').on(t.batchId),
  ],
);

/** 지급 만료 시도 원장(0065, docs/data.md payout_expiry_attempt, ADR-0452). 묶음마다 한 행이고 시각은 모두 앱 시계 값이다 */
export const payoutExpiryAttempt = pgTable(
  'payout_expiry_attempt',
  {
    /** payment payout_batch.id */
    batchId: uuid('batch_id').primaryKey(),
    /** 승인 업무가 있으면 그 ID. 나중에 생기면 채운다(외래키 없음) */
    approvalId: uuid('approval_id'),
    pg: text('pg', { enum: ['TOSS', 'PORTONE'] }).notNull(),
    payoutDate: date('payout_date', { mode: 'string' }).notNull(),
    status: text('status', { enum: ['REQUESTED', 'CONFIRMED', 'REFUSED'] }).notNull(),
    attempts: integer('attempts').notNull(),
    requestedAt: at('requested_at').notNull(),
    lastAttemptAt: at('last_attempt_at').notNull(),
    /** 실패 이름만 둔다. 오류 원문은 넣지 않는다 */
    lastError: text('last_error', { enum: ['NO_RESPONSE', 'UNAVAILABLE', 'REJECTED', 'BAD_REPLY', 'NOTIFY_FAILED', 'ALERT_FAILED'] }),
    confirmedAt: at('confirmed_at'),
    postponedPayoutDate: date('postponed_payout_date', { mode: 'string' }),
    promoterIds: jsonb('promoter_ids').$type<string[]>(),
    notifyRequired: boolean('notify_required').notNull().default(false),
    notifyClaimedUntil: at('notify_claimed_until'),
    deliveredPromoterIds: jsonb('delivered_promoter_ids').$type<string[]>().notNull().default([]),
    alertedAt: at('alerted_at'),
    notifiedAt: at('notified_at'),
  },
  (t) => [
    check('payout_expiry_attempt_pg_check', sql`${t.pg} in ('TOSS', 'PORTONE')`),
    check('payout_expiry_attempt_status_check', sql`${t.status} in ('REQUESTED', 'CONFIRMED', 'REFUSED')`),
    check('payout_expiry_attempt_attempts_check', sql`${t.attempts} >= 1`),
    check('payout_expiry_attempt_last_error_check', sql`${t.lastError} is null or ${t.lastError} in ('NO_RESPONSE', 'UNAVAILABLE', 'REJECTED', 'BAD_REPLY', 'NOTIFY_FAILED', 'ALERT_FAILED')`),
    check('payout_expiry_attempt_confirmed_check', sql`${t.status} <> 'CONFIRMED' or (${t.confirmedAt} is not null and ${t.postponedPayoutDate} is not null and ${t.promoterIds} is not null)`),
    check('payout_expiry_attempt_lists_check', sql`jsonb_typeof(${t.deliveredPromoterIds}) = 'array' and (${t.promoterIds} is null or jsonb_typeof(${t.promoterIds}) = 'array')`),
    check('payout_expiry_attempt_notified_check', sql`${t.notifiedAt} is null or (${t.status} = 'CONFIRMED' and ${t.notifyRequired} and ${t.alertedAt} is not null)`),
  ],
);
