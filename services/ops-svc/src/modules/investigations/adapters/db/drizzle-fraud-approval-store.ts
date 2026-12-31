// F-04-13 FRAUD_ACTION 승인 저장소 Drizzle 판(ops DB, 마이그레이션 0037).
// 승인 요청·사건 상태·판·회원 변경·ACTION_REQUESTED 기록·감사 기록·멱등 기록을 한 트랜잭션에 쓴다(IR-04·IR-07).
import { sql } from 'drizzle-orm';
import { IdempotencyStore, systemClock, type Database, type DbTransaction } from '@peaket/platform';
import { appendAuditIn } from '../../../audit/index.js';
import type { CaseAuditRecord, FraudApprovalRecord, FraudApprovalStore, IdempotentWrite } from '../../domain/ports.js';
import { FraudApprovalConflictError, FraudCaseConflictError } from '../../domain/ports.js';
import type { FraudCaseEventRecord, FraudCaseRecord } from '../../domain/investigation.js';

const ms = (v: Date | string | null | undefined): number | null => (v === null || v === undefined ? null : v instanceof Date ? v.getTime() : Date.parse(v));

/**
 * 조치 요청 사건(ACTION_REQUESTED) detail의 제한 끝. 요청은 ISO 글 `restrictionEndsAt`으로 남긴다(FraudActions.request).
 * 옛 꼴 `restrictionEndsAtMs`(숫자)도 읽는다. 없거나 읽지 못하면 null(실행이 요청 + 1년 상한을 쓴다)
 */
function restrictionEndsOf(detail: { restrictionEndsAt?: unknown; restrictionEndsAtMs?: unknown }): number | null {
  if (typeof detail.restrictionEndsAtMs === 'number' && Number.isFinite(detail.restrictionEndsAtMs)) return detail.restrictionEndsAtMs;
  if (typeof detail.restrictionEndsAt !== 'string') return null;
  const at = Date.parse(detail.restrictionEndsAt);
  return Number.isFinite(at) ? at : null;
}

const recordOf = (r: any, scope: any, approvals: readonly string[], approvedAtMs: number | null): FraudApprovalRecord => ({
  approvalId: r.id,
  caseId: r.target_ref,
  eventId: scope.eventId ?? '',
  action: r.fraud_action,
  accountIds: scope.accountIds,
  targets: scope.targets,
  restrictionEndsAtMs: scope.restrictionEndsAtMs,
  reason: r.reason_text,
  requestedBy: r.requested_by,
  requesterRole: r.requester_role,
  dueAtMs: ms(r.due_at) ?? 0,
  status: r.status,
  requestedAtMs: ms(r.created_at) ?? 0,
  approverId: r.approver_id ?? null,
  approvedAtMs,
  closeReason: r.close_reason ?? null,
  approvals,
  executionDueAtMs: ms(r.execution_due_at),
});

export class DrizzleFraudApprovalStore implements FraudApprovalStore {
  readonly #idem = new IdempotencyStore({ clock: systemClock });

  constructor(private readonly database: Database) {}

  async request(
    i: FraudApprovalRecord,
    o: {
      idem?: IdempotentWrite;
      result?: unknown;
      audit?: CaseAuditRecord;
      events: readonly FraudCaseEventRecord[];
      caseStatus?: string;
      caseNext?: FraudCaseRecord;
      expectedVersion?: number;
    },
  ): Promise<{ replayed: boolean }> {
    const requestedAtMs = i.requestedAtMs ?? i.nowMs ?? Date.now();
    const write = async (tx: DbTransaction): Promise<void> => {
      await tx.execute(sql`
        insert into approval_request (id, kind, target_ref, fraud_action, reason_code, reason_text, requested_by, requester_role, required_approvals, status, due_at, created_at, updated_at, version)
        values (${i.approvalId}::uuid, 'FRAUD_ACTION', ${i.caseId}, ${i.action}, 'FRAUD_ACTION', ${i.reason}, ${i.requestedBy}::uuid, ${i.requesterRole ?? ''}, 2, 'PENDING_APPROVAL', ${new Date(i.dueAtMs)}, ${new Date(requestedAtMs)}, ${new Date(requestedAtMs)}, 1)
      `);
      await this.#writeCase(tx, i.caseId, o.caseNext, o.expectedVersion, o.caseStatus, i.approvalId, o.events, o.audit);
    };
    if (!o.idem) {
      try {
        await this.database.transaction(write);
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw new FraudApprovalConflictError('열린 승인 업무가 있습니다');
        throw e;
      }
      return { replayed: false };
    }
    const resultRef = JSON.stringify(o.result ?? { approvalId: i.approvalId });
    let replayed = false;
    try {
      await this.database.transaction((tx) =>
        this.#idem.run<void>(tx, o.idem!, {
          execute: async () => {
            await write(tx);
            return { resultRef, value: undefined };
          },
          replay: async () => {
            replayed = true;
          },
        }),
      );
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new FraudApprovalConflictError('열린 승인 업무가 있습니다');
      throw e;
    }
    return { replayed };
  }

  async get(approvalId: string): Promise<FraudApprovalRecord | null> {
    const rows = await this.database.pool.query('select * from approval_request where id = $1 and kind = $2', [approvalId, 'FRAUD_ACTION']);
    const r = rows.rows[0];
    if (!r) return null;
    const scopeRows = await this.database.pool.query(
      "select detail from fraud_case_event where case_id = $1 and kind = 'ACTION_REQUESTED' and detail->>'approvalId' = $2 order by seq desc limit 1",
      [r.target_ref, approvalId],
    );
    const detail = scopeRows.rows[0]?.detail ?? {};
    const votes = await this.database.pool.query('select approver_id, approved_at from approval_vote where request_id = $1 order by approved_at', [approvalId]);
    return recordOf(
      r,
      {
        eventId: detail.eventId ?? '',
        accountIds: Array.isArray(detail.accountIds) ? detail.accountIds : [],
        targets: Array.isArray(detail.targets) ? detail.targets : [],
        restrictionEndsAtMs: restrictionEndsOf(detail),
      },
      votes.rows.map((v: any) => v.approver_id),
      votes.rows[0]?.approved_at ? ms(votes.rows[0].approved_at) : null,
    );
  }

  async list(q: { status?: readonly string[]; requesterId?: string; awaitingApprover?: string; limit: number }): Promise<FraudApprovalRecord[]> {
    const rows = await this.database.pool.query(
      `select * from approval_request
       where kind = 'FRAUD_ACTION'
         and ($1::text[] is null or status = any($1))
         and ($2::text is null or requested_by = $2::uuid)
         and ($3::text is null or not exists (select 1 from approval_vote v where v.request_id = approval_request.id and v.approver_id = $3::uuid))
       order by created_at desc, id desc limit $4`,
      [q.status ?? null, q.requesterId ?? null, q.awaitingApprover ?? null, q.limit],
    );
    const out: FraudApprovalRecord[] = [];
    for (const r of rows.rows) {
      const found = await this.get(r.id);
      if (found) out.push(found);
    }
    return out;
  }

  // 기한은 밀리초까지만 쓰므로(request) 앞 쪽 마지막 행의 기한을 그대로 견줘도 빠지는 행이 없다
  async listDue(q: Parameters<FraudApprovalStore['listDue']>[0]): Promise<FraudApprovalRecord[]> {
    const rows = await this.database.pool.query(
      `select id from approval_request
       where kind = 'FRAUD_ACTION' and status = any($1) and due_at <= $2
         and ($3::timestamptz is null or (due_at, id) > ($3::timestamptz, $4::uuid))
       order by due_at, id limit $5`,
      [q.status, new Date(q.dueToMs), q.after ? new Date(q.after.dueAtMs) : null, q.after?.approvalId ?? null, q.limit],
    );
    const out: FraudApprovalRecord[] = [];
    for (const r of rows.rows) {
      const found = await this.get(r.id);
      if (found) out.push(found);
    }
    return out;
  }

  async setStatus(i: {
    approvalId: string;
    status: FraudApprovalRecord['status'];
    approverId?: string | null;
    reason?: string | null;
    closeReason?: string | null;
    nowMs: number;
    from?: readonly FraudApprovalRecord['status'][];
    executionDueAtMs?: number | null;
    case?: { next: FraudCaseRecord; expectedVersion: number; events: readonly FraudCaseEventRecord[]; audit?: CaseAuditRecord };
  }): Promise<{ ok: boolean }> {
    try {
      await this.database.transaction(async (tx) => {
        const fromClause = i.from === undefined ? sql`true` : sql`status in (${sql.join(i.from.map((s) => sql`${s}`), sql`, `)})`;
        // 처리 기한(ops 0060)은 넘긴 때만 바꾼다(비교 뒤 바꾸기 한 문장, ADR-0422 결정 1)
        const executionDue =
          i.executionDueAtMs === undefined ? sql`` : sql`, execution_due_at = ${i.executionDueAtMs === null ? null : new Date(i.executionDueAtMs)}::timestamptz`;
        const changed = await tx.execute(sql`
          update approval_request set status = ${i.status}, close_reason = coalesce(${i.closeReason ?? null}, close_reason),
            approver_id = coalesce(${i.approverId ?? null}::uuid, approver_id), updated_at = ${new Date(i.nowMs)}, version = version + 1${executionDue}
          where id = ${i.approvalId}::uuid and ${fromClause}
          returning id
        `);
        if ((changed as any).rows.length === 0) throw new FraudCaseConflictError();
        // 승인 표: 바로 끝나면 DONE, 두 곳 반영을 기다리면 EXECUTING에서 남긴다(ADR-0422 결정 1)
        if ((i.status === 'DONE' || i.status === 'EXECUTING') && i.approverId && i.reason) {
          await tx.execute(sql`
            insert into approval_vote (request_id, approver_id, requester_id, approved_at, reason)
            select ${i.approvalId}::uuid, ${i.approverId}::uuid, requested_by, ${new Date(i.nowMs)}, ${i.reason} from approval_request
            where id = ${i.approvalId}::uuid and requested_by <> ${i.approverId}::uuid
            on conflict do nothing
          `);
        }
        if (i.case) await this.#writeCase(tx, i.case.next.caseId, i.case.next, i.case.expectedVersion, i.case.next.status, i.approvalId, i.case.events, i.case.audit);
      });
      return { ok: true };
    } catch (e) {
      if (e instanceof FraudCaseConflictError) return { ok: false };
      throw e;
    }
  }

  async waitingExecutions(limit: number): Promise<FraudApprovalRecord[]> {
    // 부분 인덱스 approval_request_execution_due_idx(WHERE status = 'EXECUTING', ops 0060)를 탄다
    const rows = await this.database.pool.query(
      "select id from approval_request where kind = 'FRAUD_ACTION' and status = 'EXECUTING' and execution_due_at is not null order by execution_due_at, id limit $1",
      [limit],
    );
    const out: FraudApprovalRecord[] = [];
    for (const r of rows.rows) {
      const found = await this.get(r.id);
      if (found) out.push(found);
    }
    return out;
  }

  async #writeCase(
    tx: DbTransaction,
    caseId: string,
    next: FraudCaseRecord | undefined,
    expectedVersion: number | undefined,
    caseStatus: string | undefined,
    approvalId: string,
    events: readonly FraudCaseEventRecord[],
    audit?: CaseAuditRecord,
  ): Promise<void> {
    if (next) {
      const updated = await tx.execute(sql`
        update fraud_case set status = ${next.status}, approval_id = ${next.approvalId}::uuid, outcome_label = ${next.outcomeLabel},
          investigator_opinion = ${next.investigatorOpinion}, cancel_deadline_at = ${new Date(next.cancelDeadlineAtMs)}, appeal_due_at = ${next.appealDueAtMs === null ? null : new Date(next.appealDueAtMs)},
          assignee_id = ${next.assigneeId}::uuid, reason_category = ${next.reasonCategory}, closed_at = ${next.closedAtMs === null ? null : new Date(next.closedAtMs)}, version = ${next.version}
        where id = ${next.caseId}::uuid and version = ${expectedVersion ?? next.version - 1}
        returning id
      `);
      if ((updated as any).rows.length === 0) throw new FraudCaseConflictError();
      for (const m of next.members) {
        await tx.execute(sql`
          update fraud_cluster_member set appeal_result = ${m.appealResult}, appeal_due_at = ${m.appealDueAtMs === null ? null : new Date(m.appealDueAtMs)},
            lock_expires_at = ${m.lockExpiresAtMs === null ? null : new Date(m.lockExpiresAtMs)},
            action_notified_at = ${m.actionNotifiedAtMs === undefined || m.actionNotifiedAtMs === null ? null : new Date(m.actionNotifiedAtMs)},
            objection_result = ${m.objectionResult ?? 'NONE'},
            objection_received_at = ${m.objectionReceivedAtMs === undefined || m.objectionReceivedAtMs === null ? null : new Date(m.objectionReceivedAtMs)},
            objection_decided_at = ${m.objectionDecidedAtMs === undefined || m.objectionDecidedAtMs === null ? null : new Date(m.objectionDecidedAtMs)},
            objection_decision_reason = ${m.objectionDecisionReason ?? null}
          where cluster_id = ${next.clusterId}::uuid and account_id = ${m.accountId}::uuid
        `);
      }
    } else if (caseStatus !== undefined) {
      await tx.execute(sql`
        update fraud_case set status = ${caseStatus}, approval_id = ${approvalId}::uuid, version = version + 1
        where id = ${caseId}::uuid
      `);
    }
    for (const e of events) {
      await tx.execute(sql`
        insert into fraud_case_event (case_id, seq, kind, actor_id, note, detail, occurred_at)
        values (${caseId}::uuid, ${e.seq}, ${e.kind}, ${e.actorId === null ? null : sql`${e.actorId}::uuid`}, ${e.note}, ${JSON.stringify({
          ...(e.detail ?? {}),
          approvalId,
        })}::jsonb, ${new Date(e.occurredAtMs)})
      `);
    }
    if (audit) await appendAuditIn(tx, audit);
  }

  async recordSummaryView(i: { approvalId: string; adminAccountId: string; nowMs: number }): Promise<number> {
    await this.database.pool.query('insert into approval_summary_view (approval_id, admin_account_id, first_viewed_at) values ($1, $2, $3) on conflict do nothing', [i.approvalId, i.adminAccountId, new Date(i.nowMs)]);
    const row = await this.database.pool.query('select first_viewed_at from approval_summary_view where approval_id = $1 and admin_account_id = $2', [i.approvalId, i.adminAccountId]);
    return ms(row.rows[0]?.first_viewed_at) ?? i.nowMs;
  }

  async summaryViewedAt(i: { approvalId: string; adminAccountId: string }): Promise<number | null> {
    const row = await this.database.pool.query('select first_viewed_at from approval_summary_view where approval_id = $1 and admin_account_id = $2', [i.approvalId, i.adminAccountId]);
    return ms(row.rows[0]?.first_viewed_at ?? null);
  }
}
