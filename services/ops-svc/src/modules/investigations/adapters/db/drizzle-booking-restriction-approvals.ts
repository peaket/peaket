// BOOKING_RESTRICTION 승인 업무(남용 제한 확인·소명 풀기)의 Drizzle 판(ops DB approval_request·approval_vote, F-06-4 남은 몫 2026-12-04, ADR-0422 결정 4).
// kind BOOKING_RESTRICTION, reason_code ABUSE_FLAG(걸기 확인, target_ref = 남용 표시 건 ID)·APPEAL(소명 풀기, target_ref = 소명 ID), target_account_id = 계정,
// 요청자는 시스템(requester_role system)이나 현장 확인 건을 넘긴 CS 담당자(ADR-0532), 승인 인원은 cs_lead 1인(required_approvals 1, docs/data.md approval_request). 처리 기한은 execution_due_at(ops 0060).
// 승인 ID는 갈래·대상이 정해 같은 건·소명에 둘 생기지 않는다(ON CONFLICT DO NOTHING). 상태는 from일 때만 바꾸고 판을 1 올린다(비교 뒤 바꾸기).
import { sql } from 'drizzle-orm';
import type { Database, DbTransaction } from '@peaket/platform';
import type { BookingRestrictionApproval, BookingRestrictionApprovalStore, BookingRestrictionReason } from '../../domain/abuse-restriction.js';
import type { FraudApprovalStatus } from '../../domain/fraud-action.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ms = (v: Date | string | null | undefined): number | null => (v === null || v === undefined ? null : new Date(v).getTime());
const COLUMNS = sql`id, reason_code, target_ref, target_account_id, reason_text, requested_by, requester_role, status, due_at, execution_due_at, approver_id, close_reason, created_at, updated_at, version`;

interface Row {
  id: string;
  reason_code: string;
  target_ref: string;
  target_account_id: string;
  reason_text: string;
  requested_by: string;
  requester_role: string;
  status: string;
  due_at: Date | string;
  execution_due_at: Date | string | null;
  approver_id: string | null;
  close_reason: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  version: number | string;
}

const recordOf = (r: Row): BookingRestrictionApproval => ({
  approvalId: r.id,
  reasonCode: r.reason_code as BookingRestrictionReason,
  targetRef: r.target_ref,
  targetAccountId: r.target_account_id,
  reasonText: r.reason_text,
  requestedBy: r.requested_by,
  requesterRole: r.requester_role,
  status: r.status as FraudApprovalStatus,
  dueAtMs: ms(r.due_at) ?? 0,
  executionDueAtMs: ms(r.execution_due_at),
  approverId: r.approver_id,
  closeReason: r.close_reason,
  createdAtMs: ms(r.created_at) ?? 0,
  updatedAtMs: ms(r.updated_at) ?? 0,
  version: Number(r.version),
});
const rowsOf = (r: unknown): Row[] => (r as { rows: Row[] }).rows;

export class DrizzleBookingRestrictionApprovals implements BookingRestrictionApprovalStore {
  constructor(private readonly database: Database) {}

  async insert(r: BookingRestrictionApproval, tx?: unknown): Promise<boolean> {
    // type-escape: 포트가 드라이버 형을 모르게 tx를 unknown으로 받는다. 넘기는 쪽은 같은 DB의 cs_case 저장소뿐이다 ADR-0532
    const executor = (tx as DbTransaction | undefined) ?? this.database.db;
    const out = await executor.execute(sql`
      insert into approval_request (id, kind, target_ref, target_account_id, reason_code, reason_text, requested_by, requester_role, required_approvals, status, due_at,
                                    execution_due_at, approver_id, close_reason, created_at, updated_at, version)
      values (${r.approvalId}::uuid, 'BOOKING_RESTRICTION', ${r.targetRef}, ${r.targetAccountId}::uuid, ${r.reasonCode}, ${r.reasonText}, ${r.requestedBy}::uuid, ${r.requesterRole}, 1, ${r.status},
              ${new Date(r.dueAtMs)}::timestamptz, ${r.executionDueAtMs === null ? null : new Date(r.executionDueAtMs)}::timestamptz, ${r.approverId}::uuid, ${r.closeReason},
              ${new Date(r.createdAtMs)}::timestamptz, ${new Date(r.updatedAtMs)}::timestamptz, ${r.version})
      on conflict (id) do nothing`);
    return Number((out as { rowCount?: number | null }).rowCount ?? 0) > 0;
  }

  async get(approvalId: string): Promise<BookingRestrictionApproval | null> {
    if (!UUID.test(approvalId)) return null;
    const rows = rowsOf(await this.database.db.execute(sql`select ${COLUMNS} from approval_request where id = ${approvalId}::uuid and kind = 'BOOKING_RESTRICTION'`));
    return rows[0] ? recordOf(rows[0]) : null;
  }

  async list(q: Parameters<BookingRestrictionApprovalStore['list']>[0]): Promise<BookingRestrictionApproval[]> {
    const status = q.status && q.status.length > 0 ? sql`and status in (${sql.join(q.status.map((s) => sql`${s}`), sql`, `)})` : sql``;
    const requester = q.requesterId === undefined ? sql`` : sql`and requested_by = ${q.requesterId}::uuid`;
    const rows = rowsOf(await this.database.db.execute(sql`select ${COLUMNS} from approval_request where kind = 'BOOKING_RESTRICTION' ${status} ${requester} order by created_at desc, id desc limit ${q.limit}`));
    return rows.map(recordOf);
  }

  async setStatus(i: Parameters<BookingRestrictionApprovalStore['setStatus']>[0]): Promise<boolean> {
    return this.database.transaction(async (tx) => {
      const executionDue = i.executionDueAtMs === undefined ? sql`` : sql`, execution_due_at = ${i.executionDueAtMs === null ? null : new Date(i.executionDueAtMs)}::timestamptz`;
      const updated = rowsOf(
        await tx.execute(sql`
          update approval_request set status = ${i.status}, approver_id = coalesce(${i.approverId ?? null}::uuid, approver_id),
            close_reason = coalesce(${i.closeReason ?? null}, close_reason), updated_at = ${new Date(i.nowMs)}::timestamptz, version = version + 1${executionDue}
          where id = ${i.approvalId}::uuid and kind = 'BOOKING_RESTRICTION' and status in (${sql.join(i.from.map((s) => sql`${s}`), sql`, `)})
          returning id`),
      );
      if (updated.length === 0) return false;
      if (i.approverId && i.reason) {
        await tx.execute(sql`
          insert into approval_vote (request_id, approver_id, requester_id, approved_at, reason)
          select id, ${i.approverId}::uuid, requested_by, ${new Date(i.nowMs)}::timestamptz, ${i.reason} from approval_request
           where id = ${i.approvalId}::uuid and requested_by <> ${i.approverId}::uuid
          on conflict do nothing`);
      }
      return true;
    });
  }

  async waitingExecutions(limit: number): Promise<BookingRestrictionApproval[]> {
    // 부분 인덱스 approval_request_execution_due_idx(WHERE status = 'EXECUTING', ops 0060)를 탄다
    const rows = rowsOf(
      await this.database.db.execute(sql`
        select ${COLUMNS} from approval_request
         where kind = 'BOOKING_RESTRICTION' and status = 'EXECUTING' and execution_due_at is not null
         order by execution_due_at, id limit ${limit}`),
    );
    return rows.map(recordOf);
  }
}
