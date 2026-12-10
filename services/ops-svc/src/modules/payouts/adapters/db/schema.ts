// 지급 승인 업무 Drizzle 스키마(ops DB payout_batch_approval).
// F-06-3-s2b 1단계: 지급 승인의 정본은 공용 승인 표(approval_request kind PAYOUT_BATCH·approval_vote)이고,
// 이 표는 지급 고유 값(묶음·결제사·지급일·지문·실패 사유·승인·실행 시각)만 둔다. 옛 payout_approval은
// N-1 호환·되돌리기용 그림자라 새 코드의 Drizzle 표로 두지 않는다(쓰기는 drizzle-store의 raw SQL).
// 정본: docs/data.md payout_batch_approval, docs/features/settlement.md §5.1·§10, ops 마이그레이션 0061.
import { sql } from 'drizzle-orm';
import { check, date, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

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
