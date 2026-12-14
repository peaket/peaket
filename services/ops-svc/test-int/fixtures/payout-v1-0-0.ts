// v1.0.0의 지급 승인 저장소와 감사 원본 대조 두 문장(F-06-3-s2b2 계획 §5, ADR-0465). 새 판과 함께 돌거나 되돌린 앞 판을 시험이 그대로 부르려고 둔다.
// 손으로 흉내 내지 않고 태그에서 옮겼다(커밋 a665f4e9f5a9):
//   - V1PayoutApprovalStore: git show v1.0.0:services/ops-svc/src/modules/payouts/adapters/db/drizzle-store.ts (blob c65db3c57189)
//     바꾼 것은 가져오기 경로, 클래스 이름, implements 줄(그 뒤에 포트에 생긴 expiry·listByBatch·wasReleased는 v1.0.0에 없다) 셋뿐이다.
//   - V1AuditChain: git show v1.0.0:services/ops-svc/src/modules/audit/checkpoint.ts (blob d77527c42e01)의 DrizzleAuditChain.sourceMatches 가운데
//     지급 두 갈래(PAYOUT_APPROVAL_REQUESTED 등 다섯 종류와 PAYOUT_PORTONE_EXECUTION). DB를 부르는 칸 이름만 다르고, 나머지 갈래는 지금 클래스로 넘긴다.
// type-escape: 'as unknown as Row[]'는 태그 원문 그대로다(F-06-3-s2b2). 제품 코드가 아니므로 고치지 않는다. 판 B(옛 표 삭제)가 이 파일을 지운다.
import { sql } from 'drizzle-orm';
import type { Database } from '@peaket/platform';
import { appendAuditIn, type AuditRecord } from '../../src/modules/audit/audit.js';
import { DrizzleAuditChain, type AuditChainEntry } from '../../src/modules/audit/checkpoint.js';
import type { PayoutApprovalRecord } from '../../src/modules/payouts/domain/payout-approval.js';
import type { PayoutApprovalStore } from '../../src/modules/payouts/domain/ports.js';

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

export class V1PayoutApprovalStore implements Pick<PayoutApprovalStore, 'insert' | 'find' | 'findActiveByBatch' | 'save' | 'list'> {
  constructor(private readonly db: Database) {}

  async insert(r: PayoutApprovalRecord, audit?: AuditRecord) {
    await this.db.transaction(async (tx) => {
      // (1) 옛 표 그림자 쓰기. AFTER INSERT 트리거가 공용 승인·투표·자식 표를 같은 트랜잭션에 만든다.
      await tx.execute(sql`
        insert into payout_approval
          (id, batch_id, pg, pg_store, payout_date, amount, statement_count, status, requester_id, requester_role,
           approver_id, reason_text, failure, created_at, updated_at, approved_at, executed_at, version, payee_digest)
        values (${r.approvalId}::uuid, ${r.batchId}::uuid, ${r.pg}, ${r.pgStore}, ${r.payoutDate}::date, ${r.amount},
                ${r.statementCount}, ${r.status}, ${r.requesterId}::uuid, ${r.requesterRole}, ${r.approverId}::uuid,
                ${r.reasonText}, ${r.failure}, ${r.createdAt}, ${r.updatedAt}, ${r.approvedAt}, ${r.executedAt},
                ${r.version}, ${r.payeeDigest ?? null})`);
      // (2) 트리거가 만든 공용 행을 같은 값으로 확인·보정한다. 다른 kind를 덮지 않도록 kind를 조건에 둔다.
      const request = await tx.execute(sql`
        update approval_request
           set target_ref = ${r.batchId}, amount = ${r.amount}, reason_code = 'PAYOUT_BATCH',
               reason_text = ${r.reasonText}, requested_by = ${r.requesterId}::uuid,
               requester_role = ${r.requesterRole}, required_approvals = 2, status = ${r.status},
               close_reason = null, due_at = ops_payout_approval_due_at(${r.payoutDate}::date),
               approver_id = ${r.approverId}::uuid, updated_at = ${r.updatedAt}, version = ${r.version}
         where id = ${r.approvalId}::uuid and kind = 'PAYOUT_BATCH'`);
      if ((request.rowCount ?? 0) !== 1) throw new Error(`지급 승인 공용 행을 확인하지 못했다: ${r.approvalId}`);
      // (3) 지급 고유 값(자식 표)도 같은 값으로 확정한다.
      await tx.execute(sql`
        insert into payout_batch_approval
          (approval_id, batch_id, pg, pg_store, payout_date, statement_count, payee_digest, failure, approved_at, executed_at)
        values (${r.approvalId}::uuid, ${r.batchId}::uuid, ${r.pg}, ${r.pgStore}, ${r.payoutDate}::date,
                ${r.statementCount}, ${r.payeeDigest ?? null}, ${r.failure}, ${r.approvedAt}, ${r.executedAt})
        on conflict (approval_id) do update set
          batch_id = excluded.batch_id, pg = excluded.pg, pg_store = excluded.pg_store,
          payout_date = excluded.payout_date, statement_count = excluded.statement_count,
          payee_digest = excluded.payee_digest, failure = excluded.failure,
          approved_at = excluded.approved_at, executed_at = excluded.executed_at`);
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
      // (1) 옛 표의 version CAS가 유일한 동시성 문이다. 0행이면 409(호출자가 false를 409로 닫는다).
      const updated = await tx.execute(sql`
        update payout_approval
           set status = ${r.status}, approver_id = ${r.approverId}::uuid, failure = ${r.failure},
               updated_at = ${r.updatedAt}, approved_at = ${r.approvedAt}, executed_at = ${r.executedAt},
               version = ${r.version}
         where id = ${r.approvalId}::uuid and version = ${r.version - 1}`);
      if ((updated.rowCount ?? 0) === 0) return false;
      // (2) 트리거가 공용 표를 같은 판으로 올렸는지 확인하고, 공용 전용 칸(close_reason)을 확정한다.
      //     두 번째 CAS를 겹치지 않는다: 트리거가 이미 version을 r.version으로 올렸기 때문이다(계획 §4.1).
      const shared = await tx.execute(sql`
        update approval_request
           set status = ${r.status},
               close_reason = case
                 when ${r.status} in ('FAILED', 'EXPIRED') then ${r.failure}
                 when ${r.status} = 'REJECTED' then ${r.reasonText}
                 else null
               end,
               approver_id = ${r.approverId}::uuid, updated_at = ${r.updatedAt}, version = ${r.version}
         where id = ${r.approvalId}::uuid and kind = 'PAYOUT_BATCH' and version = ${r.version}`);
      if ((shared.rowCount ?? 0) !== 1) throw new Error(`지급 승인 공용 판이 맞지 않는다: ${r.approvalId}`);
      // (3) 지급 고유 값(자식 표)을 확정한다. failure·approved_at·executed_at은 옛 값을 그대로 보존한다.
      const detail = await tx.execute(sql`
        update payout_batch_approval
           set pg = ${r.pg}, pg_store = ${r.pgStore}, payout_date = ${r.payoutDate}::date,
               statement_count = ${r.statementCount}, payee_digest = ${r.payeeDigest ?? null},
               failure = ${r.failure}, approved_at = ${r.approvedAt}, executed_at = ${r.executedAt}
         where approval_id = ${r.approvalId}::uuid`);
      if ((detail.rowCount ?? 0) !== 1) throw new Error(`지급 승인 자식 행이 없다: ${r.approvalId}`);
      // (4) 승인 전이는 승인자 투표를 한 표 남긴다. 트리거가 같은 표를 이미 넣었으면 아무것도 하지 않는다.
      if (r.status === 'EXECUTING' && r.approverId && r.approvedAt) {
        await tx.execute(sql`
          insert into approval_vote (request_id, approver_id, requester_id, approved_at, reason)
          values (${r.approvalId}::uuid, ${r.approverId}::uuid, ${r.requesterId}::uuid, ${r.approvedAt}, null)
          on conflict (request_id, approver_id) do nothing`);
      }
      // (5) 상태·공용 표·감사를 같은 트랜잭션에 쓴다. 감사 append가 실패하면 모두 되돌아간다(OPSV-01).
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
        order by r.created_at desc
        limit ${filter.limit}`)
    ).rows as unknown as Row[];
    return rows
      .map(toRecord)
      .filter((r) => !filter.awaitingApprover || ((r.status === 'PENDING_APPROVAL' || r.status === 'FAILED') && r.requesterId !== filter.awaitingApprover));
  }
}

/** v1.0.0의 원본 대조. 되돌린 뒤나 함께 도는 동안 v1.0.0 리더가 체크포인트를 검증할 때 쓰는 판단이다 */
export class V1AuditChain extends DrizzleAuditChain {
  constructor(private readonly v1: Database) {
    super(v1);
  }

  override async sourceMatches(entry: AuditChainEntry): Promise<boolean> {
    const record = entry.record;
    if (!record) return false;
    const p = record.payload;
    const id = record.recordId;
    switch (record.recordType) {
      case 'PAYOUT_APPROVAL_REQUESTED':
      case 'PAYOUT_BATCH_EXECUTING':
      case 'PAYOUT_BATCH_DONE':
      case 'PAYOUT_BATCH_FAILED':
      case 'PAYOUT_APPROVAL_REJECTED': {
        const [row] = (await this.v1.db.execute(sql`
          select batch_id, pg, pg_store, payout_date, amount, statement_count, requester_id from payout_approval where id = ${id}::uuid`)).rows as {
          batch_id: string;
          pg: string;
          pg_store: string;
          payout_date: string;
          amount: number | string;
          statement_count: number | string;
          requester_id: string;
        }[];
        if (!row) return false;
        return (
          row.batch_id === p.batchId &&
          row.pg === p.pg &&
          row.pg_store === p.pgStore &&
          row.payout_date === p.payoutDate &&
          Number(row.amount) === Number(p.amount) &&
          Number(row.statement_count) === Number(p.statementCount) &&
          row.requester_id === p.requesterId
        );
      }
      case 'PAYOUT_PORTONE_EXECUTION': {
        const [row] = (await this.v1.db.execute(sql`
          select amount from payout_approval where batch_id = ${String(p.batchId)}::uuid limit 1`)).rows as { amount: number | string }[];
        return !row || Number(row.amount) === Number(p.amount);
      }
      default:
        return super.sourceMatches(entry);
    }
  }
}
