// F-04-13 부정 예매 이용 제한 행 저장소 Drizzle 판(ops DB booking_restriction).
// 계정별 판을 이어 올리고, 같은 사건·같은 제한만 갱신하며, 재시도는 같은 행 ID로 멱등하게 쓴다(IR-13).
// F-04-15 화면용 사본(core-svc `sup:rst`)에 실을 사유 코드·시작·끝·소명 기한도 행에서 돌려준다.
// F-06-4 잔여(ADR-0415, ops 0057): 제한을 걸고 풀 때 같은 트랜잭션에 queue·purchase 보낼 사본 둘(booking_restriction_dispatch)을 넣는다.
// 계정·받는 곳마다 한 행이고 판이 같거나 클 때만 바꿔 넣는다. 잡기는 앱 시계($now)로 FOR UPDATE SKIP LOCKED, 결과 적기는 판이 그대로일 때만 한다.
// F-06-4 남은 몫(ADR-0422, ops 0060): 행에 쓴 승인(approval_id)을 적어 마무리·다시 실행이 그 승인의 행을 찾는다.
// 보낼 사본 행의 반영 실패 경보 열쇠(failed_alert_key)는 결과 적기만 바꾸고, 새 판을 넣어도 그대로 둔다.
import { sql, type SQL } from 'drizzle-orm';
import type { Database, DbTransaction } from '@peaket/platform';
import {
  FRAUD_RESTRICTION_REASON_CODE,
  type FraudRestrictionOutbox,
  type FraudRestrictionRows,
  type FraudRestrictionState,
  type RestrictionCopyTarget,
  type RestrictionDispatchRow,
  type RestrictionDispatchState,
  type RestrictionRowOfApproval,
} from '../../domain/ports.js';
import { ABUSE_RESTRICTION_REASON_CODE, type AbuseRestrictionRows } from '../../domain/abuse-restriction.js';

/** booking_restriction 행 → 사본에 실을 값. 시각 칸은 timestamptz라 Date로 온다. */
const stateOf = (r: any): FraudRestrictionState => ({
  version: Number(r.version),
  reasonCode: String(r.reason_code ?? ''),
  startsAtMs: new Date(r.starts_at).getTime(),
  endsAtMs: new Date(r.ends_at).getTime(),
  appealDueAtMs: new Date(r.appeal_due_at).getTime(),
});

const RETURNING = sql`returning id, account_id, version, reason_code, starts_at, ends_at, appeal_due_at`;

type Executor = Pick<DbTransaction, 'execute'>;

interface DispatchDbRow {
  account_id: string;
  target: string;
  restriction_id: string;
  restriction_state: string;
  ends_at: Date | string;
  version: string | number;
  state: string;
  attempts: string | number;
  next_attempt_at: Date | string | null;
  claimed_until: Date | string | null;
  last_error: string | null;
  result: string | null;
  updated_at: Date | string;
  failed_alert_key: string | null;
}

const msOf = (v: Date | string | null): number | null => (v === null ? null : new Date(v).getTime());
const ts = (ms: number | null): SQL => (ms === null ? sql`null` : sql`${new Date(ms)}::timestamptz`);
const toDispatch = (r: DispatchDbRow): RestrictionDispatchRow => ({
  accountId: r.account_id,
  target: r.target as RestrictionCopyTarget,
  restrictionId: r.restriction_id,
  restrictionState: r.restriction_state as 'ACTIVE' | 'LIFTED',
  endsAtMs: new Date(r.ends_at).getTime(),
  version: Number(r.version),
  state: r.state as RestrictionDispatchState,
  attempts: Number(r.attempts),
  nextAttemptAtMs: msOf(r.next_attempt_at),
  claimedUntilMs: msOf(r.claimed_until),
  lastError: r.last_error,
  result: r.result,
  updatedAtMs: new Date(r.updated_at).getTime(),
  failedAlertKey: r.failed_alert_key ?? null,
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 한 계정 안의 받는 곳 차례(queue 먼저) */
const TARGET_ORDER = sql`array_position(array['QUEUE', 'PURCHASE']::text[], target)`;
const rowsOf = (r: unknown): any[] => (r as { rows: any[] }).rows;

/**
 * 두 받는 곳의 보낼 사본을 판이 같거나 클 때만 바꿔 넣는다(PENDING·시도 0·지금 보냄·잡음 풀림, ADR-0415).
 * 같은 판이면 다시 보낸다(받는 쪽은 그대로 둔다). 더 큰 판의 행은 건드리지 않는다.
 */
async function enqueueCopies(ex: Executor, v: { accountId: string; restrictionId: string; state: 'ACTIVE' | 'LIFTED'; endsAt: Date; version: number; nowMs: number }): Promise<void> {
  const at = new Date(v.nowMs);
  await ex.execute(sql`
    insert into booking_restriction_dispatch as d (account_id, target, restriction_id, restriction_state, ends_at, version, state, attempts, next_attempt_at, created_at, updated_at)
    select ${v.accountId}::uuid, t.target, ${v.restrictionId}::uuid, ${v.state}, ${v.endsAt}::timestamptz, ${v.version}, 'PENDING', 0, ${at}::timestamptz, ${at}::timestamptz, ${at}::timestamptz
      from (values ('QUEUE'), ('PURCHASE')) as t(target)
    on conflict (account_id, target) do update set
      restriction_id = excluded.restriction_id, restriction_state = excluded.restriction_state, ends_at = excluded.ends_at, version = excluded.version,
      state = 'PENDING', attempts = 0, next_attempt_at = excluded.next_attempt_at, claimed_until = null, last_error = null, result = null, updated_at = excluded.updated_at
    where d.version <= excluded.version`);
}

const ofApproval = (r: any): RestrictionRowOfApproval => ({ accountId: r.account_id, caseId: r.fraud_case_id ?? null, restrictionId: r.id, status: r.status, untilMs: new Date(r.ends_at).getTime(), ...stateOf(r) });
const ROW_COLUMNS = sql`id, account_id, fraud_case_id, reason_code, starts_at, ends_at, appeal_due_at, status, version`;

export class DrizzleFraudRestrictions implements FraudRestrictionRows, FraudRestrictionOutbox, AbuseRestrictionRows {
  constructor(private readonly database: Database) {}

  /** restrict가 줄 판(쓰지 않는다). identity를 행보다 먼저 부를 때 같은 판을 싣는다(ADR-0422 결정 1) */
  async previewVersion(i: { accountId: string; caseId: string; restrictionId: string; version: number }): Promise<number> {
    const existing = rowsOf(
      await this.database.db.execute(sql`
        select id, version, status from booking_restriction
         where account_id = ${i.accountId}::uuid and fraud_case_id = ${i.caseId}::uuid
         order by version desc limit 1`),
    )[0] as { id: string; version: string | number; status: string } | undefined;
    if (existing?.status === 'ACTIVE') return existing.id === i.restrictionId ? Number(existing.version) : Number(existing.version) + 1;
    const max = rowsOf(await this.database.db.execute(sql`select coalesce(max(version), 0) as version from booking_restriction where account_id = ${i.accountId}::uuid`))[0];
    return Math.max(Number(max?.version ?? 0) + 1, i.version);
  }

  async restrict(i: { accountId: string; caseId: string; restrictionId: string; version: number; untilMs: number; actedBy: string; nowMs?: number; approvalId?: string }): Promise<FraudRestrictionState> {
    const nowMs = i.nowMs ?? Date.now();
    return this.database.transaction(async (tx) => {
      const row = await this.#restrictIn(tx, i);
      // 제한 행과 같은 트랜잭션에 보낼 사본 둘(ADR-0415). 함께 커밋되거나 함께 없다
      await enqueueCopies(tx, { accountId: row.account_id, restrictionId: row.id, state: 'ACTIVE', endsAt: new Date(row.ends_at), version: Number(row.version), nowMs });
      return stateOf(row);
    });
  }

  async #restrictIn(tx: Executor, i: { accountId: string; caseId: string; restrictionId: string; version: number; untilMs: number; actedBy: string; approvalId?: string }): Promise<any> {
    const approval = i.approvalId === undefined ? null : i.approvalId;
    const existing = await tx.execute(sql`
      select id, version, status
      from booking_restriction
      where account_id = ${i.accountId}::uuid and fraud_case_id = ${i.caseId}::uuid
      order by version desc limit 1 for update
    `);
    const row = rowsOf(existing)[0] as { id: string; version: string | number; status: string } | undefined;
    if (row?.status === 'ACTIVE') {
      if (row.id === i.restrictionId) {
        const updated = await tx.execute(sql`
          update booking_restriction set ends_at = ${new Date(i.untilMs)}, appeal_due_at = greatest(appeal_due_at, ${new Date(i.untilMs)}::timestamptz + interval '1 day'),
            approval_id = coalesce(${approval}::uuid, approval_id)
          where id = ${row.id}::uuid
          ${RETURNING}
        `);
        return rowsOf(updated)[0];
      }
      const next = Number(row.version) + 1;
      const updated = await tx.execute(sql`
        update booking_restriction set id = ${i.restrictionId}::uuid, ends_at = ${new Date(i.untilMs)},
          appeal_due_at = ${new Date(i.untilMs)}::timestamptz + interval '1 day', version = ${next}, confirmed_by = ${i.actedBy}::uuid,
          approval_id = coalesce(${approval}::uuid, approval_id)
        where id = ${row.id}::uuid
        ${RETURNING}
      `);
      return rowsOf(updated)[0];
    }
    const max = await tx.execute(sql`select coalesce(max(version), 0) as version from booking_restriction where account_id = ${i.accountId}::uuid`);
    const version = Math.max(Number(rowsOf(max)[0]?.version ?? 0) + 1, i.version);
    const inserted = await tx.execute(sql`
      insert into booking_restriction (id, account_id, reason_code, fraud_case_id, confirmed_by, starts_at, ends_at, appeal_due_at, status, version, approval_id)
      values (${i.restrictionId}::uuid, ${i.accountId}::uuid, ${FRAUD_RESTRICTION_REASON_CODE}, ${i.caseId}::uuid, ${i.actedBy}::uuid, now(), ${new Date(i.untilMs)}, now() + interval '1 day', 'ACTIVE', ${version}, ${approval}::uuid)
      on conflict (id) do update set ends_at = excluded.ends_at, appeal_due_at = excluded.appeal_due_at, status = 'ACTIVE', version = excluded.version,
        approval_id = coalesce(excluded.approval_id, booking_restriction.approval_id)
      ${RETURNING}
    `);
    return rowsOf(inserted)[0];
  }

  async lift(i: { accountId: string; caseId: string; restrictionId: string; version: number; actedBy: string; nowMs?: number; approvalId?: string }): Promise<FraudRestrictionState> {
    const nowMs = i.nowMs ?? Date.now();
    return this.database.transaction(async (tx) => {
      const rows = rowsOf(
        await tx.execute(sql`
          update booking_restriction set status = 'LIFTED', version = version + 1, approval_id = coalesce(${i.approvalId ?? null}::uuid, approval_id)
          where id = ${i.restrictionId}::uuid and account_id = ${i.accountId}::uuid and fraud_case_id = ${i.caseId}::uuid and status = 'ACTIVE'
          ${RETURNING}
        `),
      );
      // 이미 풀린 행이면(재시도) 실린 값이 없다. 판은 요청 값을 그대로 돌려주고 보낼 사본도 더하지 않는다(앞선 풀기가 넣었다)
      if (!rows[0]) return { version: i.version };
      // 행을 LIFTED(판 +1)로 바꾸는 트랜잭션에 LIFTED 보낼 사본 둘(끝 시각 = 푼 시각, ADR-0415)
      await enqueueCopies(tx, { accountId: rows[0].account_id, restrictionId: rows[0].id, state: 'LIFTED', endsAt: new Date(nowMs), version: Number(rows[0].version), nowMs });
      return stateOf(rows[0]);
    });
  }

  async activeForCase(caseId: string): Promise<readonly ({ accountId: string; caseId: string; restrictionId: string; untilMs: number } & FraudRestrictionState)[]> {
    const rows = await this.database.pool.query(
      "select id, account_id, fraud_case_id, ends_at, reason_code, starts_at, appeal_due_at, version from booking_restriction where fraud_case_id = $1 and status = 'ACTIVE' and ends_at > now() order by version",
      [caseId],
    );
    return rows.rows.map((r: any) => ({ accountId: r.account_id, caseId: r.fraud_case_id, restrictionId: r.id, untilMs: new Date(r.ends_at).getTime(), ...stateOf(r) }));
  }

  /** 10분마다 다시 보내는 작업의 대상: 끝나지 않은 ACTIVE 제한 전부(Q-T59 ⑤, docs/data.md `q:rst`) */
  async listActive(nowMs: number): Promise<readonly ({ accountId: string; caseId: string; restrictionId: string; untilMs: number } & FraudRestrictionState)[]> {
    const rows = await this.database.pool.query(
      "select id, account_id, fraud_case_id, ends_at, reason_code, starts_at, appeal_due_at, version from booking_restriction where status = 'ACTIVE' and ends_at > $1 order by account_id, version",
      [new Date(nowMs)],
    );
    return rows.rows.map((r: any) => ({ accountId: r.account_id, caseId: r.fraud_case_id, restrictionId: r.id, untilMs: new Date(r.ends_at).getTime(), ...stateOf(r) }));
  }

  /** 승인 하나가 쓴 제한 행(ops 0060 approval_id, booking_restriction_approval_idx) */
  async rowsOfApproval(approvalId: string): Promise<readonly RestrictionRowOfApproval[]> {
    if (!UUID.test(approvalId)) return [];
    const rows = rowsOf(
      await this.database.db.execute(sql`
        select id, account_id, fraud_case_id, reason_code, starts_at, ends_at, appeal_due_at, status, version
          from booking_restriction where approval_id = ${approvalId}::uuid order by account_id`),
    );
    return rows.map(ofApproval);
  }

  // ---- 사람 확인 남용 제한(사유 ABUSE, ops 0060, ADR-0422 결정 4) ----

  /** 사유 ABUSE 행(판 = 계정의 가장 큰 판 + 1, 시각은 앱 시계)과 보낼 사본 둘을 한 트랜잭션에 쓴다. 사건이 없어 fraud_case_id는 비운다 */
  async restrictAbuse(i: { accountId: string; restrictionId: string; startsAtMs: number; endsAtMs: number; appealDueAtMs: number; confirmedBy: string; approvalId: string; nowMs: number }): Promise<RestrictionRowOfApproval> {
    return this.database.transaction(async (tx) => {
      // 같은 계정의 판이 겹치지 않게 계정 행들을 잡고 판을 정한다
      await tx.execute(sql`select id from booking_restriction where account_id = ${i.accountId}::uuid for update`);
      const max = rowsOf(await tx.execute(sql`select coalesce(max(version), 0) as version from booking_restriction where account_id = ${i.accountId}::uuid`))[0];
      const inserted = rowsOf(
        await tx.execute(sql`
          insert into booking_restriction (id, account_id, reason_code, fraud_case_id, confirmed_by, starts_at, ends_at, appeal_due_at, status, version, approval_id)
          values (${i.restrictionId}::uuid, ${i.accountId}::uuid, ${ABUSE_RESTRICTION_REASON_CODE}, null, ${i.confirmedBy}::uuid, ${new Date(i.startsAtMs)}::timestamptz,
                  ${new Date(i.endsAtMs)}::timestamptz, ${new Date(i.appealDueAtMs)}::timestamptz, 'ACTIVE', ${Number(max?.version ?? 0) + 1}, ${i.approvalId}::uuid)
          returning ${ROW_COLUMNS}`),
      )[0];
      await enqueueCopies(tx, { accountId: i.accountId, restrictionId: inserted.id, state: 'ACTIVE', endsAt: new Date(inserted.ends_at), version: Number(inserted.version), nowMs: i.nowMs });
      return ofApproval(inserted);
    });
  }

  /** ACTIVE 행을 LIFTED(판 +1)로 바꾸고 LIFTED 보낼 사본 둘(끝 시각 = 푼 시각)을 넣는다. ACTIVE가 아니면 undefined */
  async liftRestriction(i: { restrictionId: string; approvalId: string; nowMs: number }): Promise<RestrictionRowOfApproval | undefined> {
    if (!UUID.test(i.restrictionId)) return undefined;
    return this.database.transaction(async (tx) => {
      const row = rowsOf(
        await tx.execute(sql`
          update booking_restriction set status = 'LIFTED', version = version + 1, approval_id = ${i.approvalId}::uuid
           where id = ${i.restrictionId}::uuid and status = 'ACTIVE'
          returning ${ROW_COLUMNS}`),
      )[0];
      if (!row) return undefined;
      await enqueueCopies(tx, { accountId: row.account_id, restrictionId: row.id, state: 'LIFTED', endsAt: new Date(i.nowMs), version: Number(row.version), nowMs: i.nowMs });
      return ofApproval(row);
    });
  }

  async restrictionOf(restrictionId: string): Promise<RestrictionRowOfApproval | undefined> {
    if (!UUID.test(restrictionId)) return undefined;
    const row = rowsOf(await this.database.db.execute(sql`select ${ROW_COLUMNS} from booking_restriction where id = ${restrictionId}::uuid`))[0];
    return row ? ofApproval(row) : undefined;
  }

  /** 그 계정의 끝나지 않은 ACTIVE 제한(사유 무관, booking_restriction_account_status_idx) */
  async activeOfAccount(accountId: string, nowMs: number): Promise<readonly RestrictionRowOfApproval[]> {
    if (!UUID.test(accountId)) return [];
    const rows = rowsOf(
      await this.database.db.execute(sql`
        select ${ROW_COLUMNS} from booking_restriction
         where account_id = ${accountId}::uuid and status = 'ACTIVE' and ends_at > ${new Date(nowMs)}::timestamptz order by version`),
    );
    return rows.map(ofApproval);
  }

  /** 그 행의 지금 상태·판으로 보낼 사본 둘을 다시 넣는다(다시 실행 T16, ADR-0422 결정 1). 판은 올리지 않는다 */
  async requeue(restrictionId: string, nowMs: number): Promise<FraudRestrictionState | undefined> {
    if (!UUID.test(restrictionId)) return undefined;
    return this.database.transaction(async (tx) => {
      const row = rowsOf(
        await tx.execute(sql`select id, account_id, version, status, reason_code, starts_at, ends_at, appeal_due_at from booking_restriction where id = ${restrictionId}::uuid for update`),
      )[0];
      if (!row) return undefined;
      const active = row.status === 'ACTIVE';
      // 풀린 행의 끝 시각은 푼 때와 같이 지금이다(lift와 같다)
      await enqueueCopies(tx, { accountId: row.account_id, restrictionId: row.id, state: active ? 'ACTIVE' : 'LIFTED', endsAt: active ? new Date(row.ends_at) : new Date(nowMs), version: Number(row.version), nowMs });
      return stateOf(row);
    });
  }

  /** 소명 대상 제한 ID의 사건·계정(R-T32 ⑥). 없는 ID와 다른 사건의 ID는 구분하지 않는다 */
  async caseOfRestriction(restrictionId: string): Promise<{ caseId: string; accountId: string } | undefined> {
    const rows = await this.database.pool.query('select fraud_case_id, account_id from booking_restriction where id = $1 and reason_code = $2', [restrictionId, FRAUD_RESTRICTION_REASON_CODE]);
    const r = rows.rows[0] as { fraud_case_id: string; account_id: string } | undefined;
    return r ? { caseId: r.fraud_case_id, accountId: r.account_id } : undefined;
  }

  // ---- 보낼 사본(ops 0057, ADR-0415) ----

  async #claim(where: SQL, order: SQL, limit: number | null, nowMs: number, claimMs: number): Promise<RestrictionDispatchRow[]> {
    const rows = rowsOf(
      await this.database.db.execute(sql`
        with s as (
          select account_id, target from booking_restriction_dispatch
           where state <> 'APPLIED' and next_attempt_at is not null and (claimed_until is null or claimed_until < ${new Date(nowMs)}::timestamptz) and ${where}
           order by ${order} ${limit === null ? sql`` : sql`limit ${limit}`}
           for update skip locked)
        update booking_restriction_dispatch d set claimed_until = ${new Date(nowMs + claimMs)}::timestamptz
          from s
         where d.account_id = s.account_id and d.target = s.target
        returning d.*`),
    ) as DispatchDbRow[];
    return rows.map(toDispatch);
  }

  async claimDue(nowMs: number, limit: number, claimMs: number): Promise<RestrictionDispatchRow[]> {
    return this.#claim(sql`next_attempt_at <= ${new Date(nowMs)}::timestamptz`, sql`next_attempt_at, account_id, ${TARGET_ORDER}`, limit, nowMs, claimMs);
  }

  async claimAccount(accountId: string, nowMs: number, claimMs: number): Promise<RestrictionDispatchRow[]> {
    if (!UUID.test(accountId)) return [];
    return this.#claim(sql`account_id = ${accountId}::uuid`, TARGET_ORDER, null, nowMs, claimMs);
  }

  async saveDispatch(row: RestrictionDispatchRow): Promise<boolean> {
    const updated = await this.database.db.execute(sql`
      update booking_restriction_dispatch set
        state = ${row.state},
        attempts = ${row.attempts},
        next_attempt_at = ${ts(row.nextAttemptAtMs)},
        claimed_until = null,
        last_error = ${row.lastError},
        result = ${row.result},
        updated_at = ${new Date(row.updatedAtMs)}::timestamptz,
        failed_alert_key = ${row.failedAlertKey}
      where account_id = ${row.accountId}::uuid and target = ${row.target} and version = ${row.version} and restriction_state = ${row.restrictionState}
      returning account_id`);
    return rowsOf(updated).length > 0;
  }

  async dispatchRowsOf(accountId: string): Promise<RestrictionDispatchRow[]> {
    if (!UUID.test(accountId)) return [];
    const rows = rowsOf(await this.database.db.execute(sql`select * from booking_restriction_dispatch where account_id = ${accountId}::uuid order by ${TARGET_ORDER}`)) as DispatchDbRow[];
    return rows.map(toDispatch);
  }

  /**
   * 10분 다시 세우기(Q-T59 ⑤): 끝나지 않은 ACTIVE 제한(계정마다 가장 큰 판)을 같은 판으로 다시 넣는다.
   * 반영된 행과 판이 작은 행은 PENDING·시도 0·지금으로, 다시 보내는 중인 같은 판의 행은 시도 수·미룬 시각을 그대로 둔다. 더 큰 판의 행은 건드리지 않는다.
   */
  async rearmActive(nowMs: number): Promise<number> {
    const at = new Date(nowMs);
    const out = await this.database.db.execute(sql`
      with latest as (
        select distinct on (account_id) id, account_id, ends_at, version
          from booking_restriction
         where status = 'ACTIVE' and ends_at > ${at}::timestamptz
         order by account_id, version desc)
      insert into booking_restriction_dispatch as d (account_id, target, restriction_id, restriction_state, ends_at, version, state, attempts, next_attempt_at, created_at, updated_at)
      select l.account_id, t.target, l.id, 'ACTIVE', l.ends_at, l.version, 'PENDING', 0, ${at}::timestamptz, ${at}::timestamptz, ${at}::timestamptz
        from latest l cross join (values ('QUEUE'), ('PURCHASE')) as t(target)
      on conflict (account_id, target) do update set
        restriction_id = excluded.restriction_id, restriction_state = 'ACTIVE', ends_at = excluded.ends_at, version = excluded.version,
        state = case when d.state = 'APPLIED' or d.version < excluded.version then 'PENDING' else d.state end,
        attempts = case when d.state = 'APPLIED' or d.version < excluded.version then 0 else d.attempts end,
        next_attempt_at = case when d.state = 'APPLIED' or d.version < excluded.version or d.next_attempt_at is null then excluded.next_attempt_at else d.next_attempt_at end,
        claimed_until = case when d.state = 'APPLIED' or d.version < excluded.version then null else d.claimed_until end,
        last_error = case when d.state = 'APPLIED' or d.version < excluded.version then null else d.last_error end,
        result = case when d.state = 'APPLIED' or d.version < excluded.version then null else d.result end,
        updated_at = excluded.updated_at
      where d.version <= excluded.version`);
    return Number((out as { rowCount?: number | null }).rowCount ?? 0);
  }

  async backlog(): Promise<{ readonly pending: number; readonly failed: number }> {
    const rows = rowsOf(await this.database.db.execute(sql`select state, count(*)::int as n from booking_restriction_dispatch where state <> 'APPLIED' group by state`)) as Array<{ state: string; n: number }>;
    return { pending: Number(rows.find((r) => r.state === 'PENDING')?.n ?? 0), failed: Number(rows.find((r) => r.state === 'FAILED')?.n ?? 0) };
  }
}
