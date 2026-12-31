// 지급 승인 업무 Drizzle 저장소(ops DB).
// 정본은 공용 승인 표(approval_request kind PAYOUT_BATCH·approval_vote)와 지급 고유 값 표 payout_batch_approval이다.
// 쓰기 차례는 approval_request → payout_batch_approval → 투표 → 감사다. 앞 판과 함께 도는 동안 뒤 표의 트리거가
// 앞 표를 읽어 옛 승인 표를 맞추므로(ops 0069), 차례를 바꾸거나 뒤 표 갱신을 건너뛰지 않는다.
// 정본: docs/features/settlement.md §5.1·§10, docs/data.md '지급 승인 공용 경로', docs/devops.md §7.1, ADR-0345, ADR-0465.
import { sql } from 'drizzle-orm';
import type { Database } from '@peaket/platform';
import { appendAuditIn, type AuditRecord } from '../../../audit/audit.js';
import type { PayoutApprovalStore } from '../../domain/ports.js';
import type { PayoutApprovalRecord } from '../../domain/payout-approval.js';
import { DrizzleExpiryLedger } from './drizzle-expiry-ledger.js';

/** 공용 승인 표와 지급 고유 값 표를 approval_id로 이은 한 행(pg의 snake_case) */
interface Row {
  id: string;
  target_ref: string;
  amount: number | string;
  reason_text: string;
  status: string;
  requested_by: string;
  requester_role: string;
  approver_id: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  version: number | string;
  batch_id: string;
  pg: string;
  pg_store: string;
  payout_date: string;
  statement_count: number | string;
  payee_digest: string | null;
  failure: string | null;
  approved_at: Date | string | null;
  executed_at: Date | string | null;
}

const date = (v: Date | string | null): Date | null => (v === null ? null : new Date(v));
const payoutDate = (v: string): string => (typeof v === 'string' ? v.slice(0, 10) : new Date(v).toISOString().slice(0, 10));

const toRecord = (r: Row): PayoutApprovalRecord => ({
  approvalId: r.id,
  batchId: r.batch_id,
  pg: r.pg as PayoutApprovalRecord['pg'],
  pgStore: r.pg_store as PayoutApprovalRecord['pgStore'],
  payoutDate: payoutDate(r.payout_date),
  amount: Number(r.amount),
  statementCount: Number(r.statement_count),
  payeeDigest: r.payee_digest,
  status: r.status as PayoutApprovalRecord['status'],
  requesterId: r.requested_by,
  requesterRole: r.requester_role,
  approverId: r.approver_id,
  reasonText: r.reason_text,
  failure: r.failure,
  createdAt: new Date(r.created_at),
  updatedAt: new Date(r.updated_at),
  approvedAt: date(r.approved_at),
  executedAt: date(r.executed_at),
  version: Number(r.version),
});

/** 목록·상세·내부 사실·만료가 같은 모양으로 읽는다. 자식 표가 없는 다른 승인 종류는 inner join에서 빠진다 */
const SELECT = sql`
  select r.id, r.target_ref, r.amount, r.reason_text, r.status, r.requested_by, r.requester_role,
         r.approver_id, r.created_at, r.updated_at, r.version,
         d.batch_id, d.pg, d.pg_store, d.payout_date::text as payout_date, d.statement_count,
         d.payee_digest, d.failure, d.approved_at, d.executed_at
    from approval_request r
    join payout_batch_approval d on d.approval_id = r.id`;

export class DrizzlePayoutApprovalStore implements PayoutApprovalStore {
  readonly expiry: DrizzleExpiryLedger;

  constructor(private readonly db: Database) {
    this.expiry = new DrizzleExpiryLedger(db);
  }

  async insert(r: PayoutApprovalRecord, audit?: AuditRecord) {
    await this.db.transaction(async (tx) => {
      // 같은 ID가 이미 있으면 덮지 않고 기본 키에서 실패한다(다른 종류의 승인이나 끝난 승인을 되살리지 않는다)
      await tx.execute(sql`
        insert into approval_request
          (id, kind, target_ref, amount, reason_code, reason_text, requested_by, requester_role, required_approvals,
           status, close_reason, due_at, approver_id, created_at, updated_at, version)
        values (${r.approvalId}::uuid, 'PAYOUT_BATCH', ${r.batchId}, ${r.amount}, 'PAYOUT_BATCH', ${r.reasonText},
                ${r.requesterId}::uuid, ${r.requesterRole}, 2, ${r.status}, null,
                ops_payout_approval_due_at(${r.payoutDate}::date), ${r.approverId}::uuid, ${r.createdAt}, ${r.updatedAt}, ${r.version})`);
      await tx.execute(sql`
        insert into payout_batch_approval
          (approval_id, batch_id, pg, pg_store, payout_date, statement_count, payee_digest, failure, approved_at, executed_at)
        values (${r.approvalId}::uuid, ${r.batchId}::uuid, ${r.pg}, ${r.pgStore}, ${r.payoutDate}::date,
                ${r.statementCount}, ${r.payeeDigest ?? null}, ${r.failure}, ${r.approvedAt}, ${r.executedAt})`);
      if (audit) await appendAuditIn(tx, audit);
    });
  }

  async find(approvalId: string) {
    const rows = (
      await this.db.db.execute(sql`${SELECT} where r.kind = 'PAYOUT_BATCH' and r.id = ${approvalId}::uuid limit 1`)
    ).rows as unknown as Row[];
    const row = rows[0];
    return row ? toRecord(row) : undefined;
  }

  async findActiveByBatch(batchId: string) {
    const rows = (
      await this.db.db.execute(sql`
        ${SELECT}
        where r.kind = 'PAYOUT_BATCH' and r.target_ref = ${batchId}
          and r.status in ('PENDING_APPROVAL', 'APPROVED', 'EXECUTING')
        limit 1`)
    ).rows as unknown as Row[];
    const row = rows[0];
    return row ? toRecord(row) : undefined;
  }

  async save(r: PayoutApprovalRecord, audit?: AuditRecord): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      // (1) version 조건부 갱신이 유일한 동시성 문이다. 0행이면 투표·감사 없이 끝낸다(호출자가 false를 409로 닫는다).
      const updated = await tx.execute(sql`
        update approval_request
           set status = ${r.status},
               close_reason = case
                 when ${r.status} in ('FAILED', 'EXPIRED') then ${r.failure}
                 when ${r.status} = 'REJECTED' then ${r.reasonText}
                 else null
               end,
               approver_id = ${r.approverId}::uuid, updated_at = ${r.updatedAt}, version = ${r.version}
         where id = ${r.approvalId}::uuid and kind = 'PAYOUT_BATCH' and version = ${r.version - 1}`);
      if ((updated.rowCount ?? 0) === 0) return false;
      // (2) 상태만 바뀌어도 지급 고유 값 행을 꼭 갱신한다. 옛 표를 따라 쓰는 트리거가 이 표에 걸려 있다.
      const detail = await tx.execute(sql`
        update payout_batch_approval
           set pg = ${r.pg}, pg_store = ${r.pgStore}, payout_date = ${r.payoutDate}::date,
               statement_count = ${r.statementCount}, payee_digest = ${r.payeeDigest ?? null},
               failure = ${r.failure}, approved_at = ${r.approvedAt}, executed_at = ${r.executedAt}
         where approval_id = ${r.approvalId}::uuid`);
      if ((detail.rowCount ?? 0) !== 1) throw new Error(`지급 승인 자식 행이 없다: ${r.approvalId}`);
      // (3) 승인 전이마다 그 승인자의 투표를 남긴다. 같은 사람이 실패 뒤 다시 승인한 때만 이미 있다.
      if (r.status === 'EXECUTING' && r.approverId && r.approvedAt) {
        await tx.execute(sql`
          insert into approval_vote (request_id, approver_id, requester_id, approved_at, reason)
          values (${r.approvalId}::uuid, ${r.approverId}::uuid, ${r.requesterId}::uuid, ${r.approvedAt}, null)
          on conflict (request_id, approver_id) do nothing`);
      }
      // (4) 상태·투표·감사를 같은 트랜잭션에 쓴다. 감사 append가 실패하면 모두 되돌아간다(OPSV-01).
      if (audit) await appendAuditIn(tx, audit);
      return true;
    });
  }

  async list(filter: { status?: readonly string[] | undefined; requesterId?: string | undefined; awaitingApprover?: string | undefined; limit: number }) {
    const statuses = filter.status && filter.status.length > 0 ? sql`and r.status in (${sql.join(filter.status.map((s) => sql`${s}`), sql`, `)})` : sql``;
    const requester = filter.requesterId ? sql`and r.requested_by = ${filter.requesterId}::uuid` : sql``;
    const rows = (
      await this.db.db.execute(sql`
        ${SELECT}
        where r.kind = 'PAYOUT_BATCH' ${statuses} ${requester}
        order by r.created_at desc, r.id desc
        limit ${filter.limit}`)
    ).rows as unknown as Row[];
    return rows
      .map(toRecord)
      .filter((r) => !filter.awaitingApprover || ((r.status === 'PENDING_APPROVAL' || r.status === 'FAILED') && r.requesterId !== filter.awaitingApprover));
  }

  async listByBatch(batchId: string) {
    // 자식 표의 batch_id로 찾는다(payout_batch_approval_batch_idx). target_ref가 같은 다른 종류의 승인은 자식 행이 없어 빠진다
    const rows = (
      await this.db.db.execute(sql`${SELECT} where r.kind = 'PAYOUT_BATCH' and d.batch_id = ${batchId}::uuid order by r.created_at desc, r.id desc`)
    ).rows as unknown as Row[];
    return rows.map(toRecord);
  }

  async wasReleased(batchId: string) {
    const rows = (
      await this.db.db.execute(sql`
        select 1 from payout_batch_approval d join approval_request r on r.id = d.approval_id
         where d.batch_id = ${batchId}::uuid and r.kind = 'PAYOUT_BATCH' and r.status = 'REJECTED' limit 1`)
    ).rows;
    return rows.length > 0;
  }
}
