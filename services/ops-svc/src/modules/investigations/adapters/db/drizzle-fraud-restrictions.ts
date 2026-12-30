// F-04-13 부정 예매 이용 제한 행 저장소 Drizzle 판(ops DB booking_restriction).
// 계정별 판을 이어 올리고, 같은 사건·같은 제한만 갱신하며, 재시도는 같은 행 ID로 멱등하게 쓴다(IR-13).
// F-04-15 화면용 사본(core-svc `sup:rst`)에 실을 사유 코드·시작·끝·소명 기한도 행에서 돌려준다.
// F-06-4 잔여(ADR-0415, ops 0057): 제한을 걸고 풀 때 같은 트랜잭션에 queue·purchase 보낼 사본 둘(booking_restriction_dispatch)을 넣는다.
// 계정·받는 곳마다 한 행이고 판이 같거나 클 때만 바꿔 넣는다. 잡기는 앱 시계($now)로 FOR UPDATE SKIP LOCKED, 결과 적기는 판이 그대로일 때만 한다.
// F-06-4 남은 몫(ADR-0422, ops 0060): 행에 쓴 승인(approval_id)을 적어 마무리·다시 실행이 그 승인의 행을 찾는다.
// 보낼 사본 행의 반영 실패 경보 열쇠(failed_alert_key)는 결과 적기만 바꾸고, 새 판을 넣어도 그대로 둔다.
// 겹친 제한(ADR-0422 결정 7, 구현 리뷰 IR-02): 계정 제한 행을 쓰는 트랜잭션은 첫 문장으로 계정 잠금(pg_advisory_xact_lock)을 잡고, 판은 그 계정 모든 행의 가장 큰 판 + 1(풀기 포함)이다.
// 보낼 사본에는 쓰기 뒤의 효력 제한(끝나지 않은 ACTIVE 가운데 끝이 가장 늦은 것, 같으면 FRAUD, 그다음 판)을 방금 쓴 행의 판으로 싣고, 없으면 방금 쓴 행의 LIFTED다.
// 다시 세우기·다시 넣기(requeue)는 효력 제한을 계정의 가장 큰 판으로(올리지 않고) 넣는다.
import { sql, type SQL } from 'drizzle-orm';
import type { Database, DbTransaction } from '@peaket/platform';
import {
  FRAUD_RESTRICTION_REASON_CODE,
  bookingRestrictionLockKey,
  type AccountRestrictionCopy,
  type FraudRestrictionOutbox,
  type FraudRestrictionRows,
  type FraudRestrictionState,
  type RestrictionCopyTarget,
  type RestrictionDispatchRow,
  type RestrictionDispatchState,
  type RestrictionRowOfApproval,
} from '../../domain/ports.js';
import { ABUSE_RESTRICTION_REASON_CODE, type AbuseRestrictionRows, type ActiveRestrictionReader, type ActiveRestrictionRow } from '../../domain/abuse-restriction.js';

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
/** 효력 제한 차례: 끝이 가장 늦은 것, 같으면 사유 FRAUD, 그다음 판이 큰 것(ADR-0422 결정 7) */
const EFFECTIVE_ORDER = sql`ends_at desc, (reason_code = ${FRAUD_RESTRICTION_REASON_CODE}) desc, version desc`;

/** 그 계정의 제한 행 쓰기를 차례 세우는 트랜잭션 잠금. 트랜잭션의 첫 문장으로 잡는다(ADR-0422 결정 7 '잠금 열쇠') */
async function lockAccount(tx: Executor, accountId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${bookingRestrictionLockKey(accountId)}, 0))`);
}

/** 그 계정 모든 행(사유·상태 무관)과 보낼 사본의 가장 큰 판. 가장 큰 판의 행이 보존 끝에 먼저 지워져도 판이 뒤로 가지 않는다. 행이 없으면 0 */
async function accountMaxVersion(ex: Executor, accountId: string): Promise<number> {
  return Number(
    rowsOf(
      await ex.execute(sql`
        select greatest((select max(version) from booking_restriction where account_id = ${accountId}::uuid),
          (select max(version) from booking_restriction_dispatch where account_id = ${accountId}::uuid), 0) as version`),
    )[0]?.version ?? 0,
  );
}

/** 그 계정의 효력 제한 행(끝 > 지금인 ACTIVE 가운데 EFFECTIVE_ORDER 첫째). 없으면 undefined */
async function effectiveOf(ex: Executor, accountId: string, nowMs: number): Promise<any | undefined> {
  return rowsOf(
    await ex.execute(sql`
      select ${ROW_COLUMNS} from booking_restriction
       where account_id = ${accountId}::uuid and status = 'ACTIVE' and ends_at > ${new Date(nowMs)}::timestamptz
       order by ${EFFECTIVE_ORDER} limit 1`),
  )[0];
}

/** 쓰기 뒤의 계정 사본을 보낼 사본 둘에 넣는다: 효력 제한이 있으면 그 제한 ACTIVE·그 끝, 없으면 기준 행의 LIFTED·지금. 판은 version(ADR-0422 결정 7) */
async function enqueueAccountCopy(ex: Executor, v: { accountId: string; restrictionId: string; version: number; nowMs: number }): Promise<void> {
  const eff = await effectiveOf(ex, v.accountId, v.nowMs);
  await enqueueCopies(
    ex,
    eff
      ? { accountId: v.accountId, restrictionId: eff.id, state: 'ACTIVE', endsAt: new Date(eff.ends_at), version: v.version, nowMs: v.nowMs }
      : { accountId: v.accountId, restrictionId: v.restrictionId, state: 'LIFTED', endsAt: new Date(v.nowMs), version: v.version, nowMs: v.nowMs },
  );
}

export class DrizzleFraudRestrictions implements FraudRestrictionRows, FraudRestrictionOutbox, AbuseRestrictionRows, ActiveRestrictionReader {
  constructor(private readonly database: Database) {}

  // 차례는 booking_restriction_active_idx(ops 0154)를 거꾸로 읽는다
  async activeRestrictions({ nowMs, after, limit }: Parameters<ActiveRestrictionReader['activeRestrictions']>[0]): Promise<readonly ActiveRestrictionRow[]> {
    const older = after === undefined ? sql`` : sql`and (starts_at, id) < (${new Date(after.startsAtMs)}::timestamptz, ${after.restrictionId}::uuid)`;
    const { rows } = await this.database.db.execute(sql`
      select id::text as id, account_id::text as account_id, reason_code, starts_at, ends_at, appeal_due_at
      from booking_restriction
      where status = 'ACTIVE' and ends_at > ${new Date(nowMs)}::timestamptz ${older}
      order by starts_at desc, id desc
      limit ${limit}`);
    return (rows as { id: string; account_id: string; reason_code: string; starts_at: Date | string; ends_at: Date | string; appeal_due_at: Date | string }[]).map((r) => ({
      restrictionId: r.id,
      accountId: r.account_id,
      reasonCode: r.reason_code,
      startsAtMs: new Date(r.starts_at).getTime(),
      endsAtMs: new Date(r.ends_at).getTime(),
      appealDueAtMs: new Date(r.appeal_due_at).getTime(),
    }));
  }

  /** restrict가 줄 판(쓰지 않는다). identity를 행보다 먼저 부를 때 같은 판을 싣는다(ADR-0422 결정 1) */
  async previewVersion(i: { accountId: string; caseId: string; restrictionId: string; version: number }): Promise<number> {
    const existing = rowsOf(
      await this.database.db.execute(sql`
        select id, version, status from booking_restriction
         where account_id = ${i.accountId}::uuid and fraud_case_id = ${i.caseId}::uuid
         order by version desc limit 1`),
    )[0] as { id: string; version: string | number; status: string } | undefined;
    // 같은 제한 ID의 다시 쓰기(재시도)는 판을 그대로 둔다. 그 밖(새 걸기·다시 걸기)은 계정의 가장 큰 판 + 1(ADR-0422 결정 7)
    if (existing?.status === 'ACTIVE' && existing.id === i.restrictionId) return Number(existing.version);
    const max = rowsOf(await this.database.db.execute(sql`select coalesce(max(version), 0) as version from booking_restriction where account_id = ${i.accountId}::uuid`))[0];
    return Math.max(Number(max?.version ?? 0) + 1, i.version);
  }

  async restrict(i: { accountId: string; caseId: string; restrictionId: string; version: number; untilMs: number; actedBy: string; nowMs?: number; approvalId?: string }): Promise<FraudRestrictionState> {
    const nowMs = i.nowMs ?? Date.now();
    return this.database.transaction(async (tx) => {
      await lockAccount(tx, i.accountId);
      const row = await this.#restrictIn(tx, i);
      // 제한 행과 같은 트랜잭션에 보낼 사본 둘(ADR-0415). 함께 커밋되거나 함께 없다. 싣는 것은 계정의 효력 제한(ADR-0422 결정 7)
      await enqueueAccountCopy(tx, { accountId: row.account_id, restrictionId: row.id, version: Number(row.version), nowMs });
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
      // 다시 걸기: 계정의 가장 큰 판 + 1(미리 본 판과 큰 쪽, ADR-0422 결정 7)
      const next = Math.max((await accountMaxVersion(tx, i.accountId)) + 1, i.version);
      const updated = await tx.execute(sql`
        update booking_restriction set id = ${i.restrictionId}::uuid, ends_at = ${new Date(i.untilMs)},
          appeal_due_at = ${new Date(i.untilMs)}::timestamptz + interval '1 day', version = ${next}, confirmed_by = ${i.actedBy}::uuid,
          approval_id = coalesce(${approval}::uuid, approval_id)
        where id = ${row.id}::uuid
        ${RETURNING}
      `);
      return rowsOf(updated)[0];
    }
    const version = Math.max((await accountMaxVersion(tx, i.accountId)) + 1, i.version);
    const inserted = await tx.execute(sql`
      insert into booking_restriction (id, account_id, reason_code, fraud_case_id, confirmed_by, starts_at, ends_at, appeal_due_at, status, version, approval_id)
      values (${i.restrictionId}::uuid, ${i.accountId}::uuid, ${FRAUD_RESTRICTION_REASON_CODE}, ${i.caseId}::uuid, ${i.actedBy}::uuid, now(), ${new Date(i.untilMs)}, now() + interval '1 day', 'ACTIVE', ${version}, ${approval}::uuid)
      on conflict (id) do update set ends_at = excluded.ends_at, appeal_due_at = excluded.appeal_due_at, status = 'ACTIVE', ended_at = null, version = excluded.version,
        approval_id = coalesce(excluded.approval_id, booking_restriction.approval_id)
      ${RETURNING}
    `);
    return rowsOf(inserted)[0];
  }

  async lift(i: { accountId: string; caseId: string; restrictionId: string; version: number; actedBy: string; nowMs?: number; approvalId?: string }): Promise<FraudRestrictionState> {
    const nowMs = i.nowMs ?? Date.now();
    return this.database.transaction(async (tx) => {
      await lockAccount(tx, i.accountId);
      // 풀기도 계정의 가장 큰 판 + 1이다(행 판 + 1이 아니다, ADR-0422 결정 7)
      const next = (await accountMaxVersion(tx, i.accountId)) + 1;
      const rows = rowsOf(
        await tx.execute(sql`
          update booking_restriction set status = 'LIFTED', ended_at = ${new Date(nowMs)}::timestamptz, version = ${next}, approval_id = coalesce(${i.approvalId ?? null}::uuid, approval_id)
          where id = ${i.restrictionId}::uuid and account_id = ${i.accountId}::uuid and fraud_case_id = ${i.caseId}::uuid and status = 'ACTIVE'
          ${RETURNING}
        `),
      );
      // 이미 풀린 행이면(재시도) 실린 값이 없다. 판은 요청 값을 그대로 돌려주고 보낼 사본도 더하지 않는다(앞선 풀기가 넣었다)
      if (!rows[0]) return { version: i.version };
      // 같은 트랜잭션에 계정 사본 둘: 남은 효력 제한이 있으면 그 제한 ACTIVE, 없으면 이 행의 LIFTED(끝 시각 = 푼 시각). 판은 이 행의 판
      await enqueueAccountCopy(tx, { accountId: rows[0].account_id, restrictionId: rows[0].id, version: next, nowMs });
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

  /**
   * 사유 ABUSE 행(판 = 계정의 가장 큰 판 + 1, 시각은 앱 시계)과 보낼 사본 둘을 계정 잠금 안 한 트랜잭션에 쓴다. 사건이 없어 fraud_case_id는 비운다.
   * 같은 잠금 안에서 그 계정에 끝나지 않은 ACTIVE 행(사유 무관)이 있으면 쓰지 않고 undefined다(ADR-0422 결정 4·7)
   */
  async restrictAbuse(i: { accountId: string; restrictionId: string; startsAtMs: number; endsAtMs: number; appealDueAtMs: number; confirmedBy: string; approvalId: string; nowMs: number }): Promise<RestrictionRowOfApproval | undefined> {
    return this.database.transaction(async (tx) => {
      await lockAccount(tx, i.accountId);
      if (await effectiveOf(tx, i.accountId, i.nowMs)) return undefined;
      const version = (await accountMaxVersion(tx, i.accountId)) + 1;
      const inserted = rowsOf(
        await tx.execute(sql`
          insert into booking_restriction (id, account_id, reason_code, fraud_case_id, confirmed_by, starts_at, ends_at, appeal_due_at, status, version, approval_id)
          values (${i.restrictionId}::uuid, ${i.accountId}::uuid, ${ABUSE_RESTRICTION_REASON_CODE}, null, ${i.confirmedBy}::uuid, ${new Date(i.startsAtMs)}::timestamptz,
                  ${new Date(i.endsAtMs)}::timestamptz, ${new Date(i.appealDueAtMs)}::timestamptz, 'ACTIVE', ${version}, ${i.approvalId}::uuid)
          returning ${ROW_COLUMNS}`),
      )[0];
      await enqueueAccountCopy(tx, { accountId: i.accountId, restrictionId: inserted.id, version, nowMs: i.nowMs });
      return ofApproval(inserted);
    });
  }

  /**
   * 계정 잠금 안에서 ACTIVE 행을 LIFTED(판 = 계정의 가장 큰 판 + 1)로 바꾸고 계정 사본(남은 효력 제한, 없으면 이 행의 LIFTED·끝 = 푼 시각)을
   * 보낼 사본 둘에 넣는다(ADR-0422 결정 7). ACTIVE가 아니면 undefined
   */
  async liftRestriction(i: { restrictionId: string; approvalId: string; nowMs: number }): Promise<RestrictionRowOfApproval | undefined> {
    const accountId = await this.#accountOf(i.restrictionId);
    if (!accountId) return undefined;
    return this.database.transaction(async (tx) => {
      await lockAccount(tx, accountId);
      const next = (await accountMaxVersion(tx, accountId)) + 1;
      const row = rowsOf(
        await tx.execute(sql`
          update booking_restriction set status = 'LIFTED', ended_at = ${new Date(i.nowMs)}::timestamptz, version = ${next}, approval_id = ${i.approvalId}::uuid
           where id = ${i.restrictionId}::uuid and status = 'ACTIVE'
          returning ${ROW_COLUMNS}`),
      )[0];
      if (!row) return undefined;
      await enqueueAccountCopy(tx, { accountId, restrictionId: row.id, version: next, nowMs: i.nowMs });
      return ofApproval(row);
    });
  }

  /** 제한 행의 계정(행의 계정은 바뀌지 않아 잠금 앞에서 읽는다). 없으면 undefined */
  async #accountOf(restrictionId: string): Promise<string | undefined> {
    if (!UUID.test(restrictionId)) return undefined;
    return rowsOf(await this.database.db.execute(sql`select account_id from booking_restriction where id = ${restrictionId}::uuid`))[0]?.account_id;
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

  /**
   * 다시 실행(T16)의 다시 넣기(ADR-0422 결정 1·7): 그 행을 다시 쓰지 않고 계정 잠금 안에서 그 계정의 지금 효력 제한(없으면 그 행의 LIFTED·끝 = 지금)을
   * 계정의 가장 큰 판(올리지 않음)으로 보낼 사본 둘에 넣는다. 돌려주는 판은 그 사본의 판이다
   */
  async requeue(restrictionId: string, nowMs: number): Promise<FraudRestrictionState | undefined> {
    const accountId = await this.#accountOf(restrictionId);
    if (!accountId) return undefined;
    return this.database.transaction(async (tx) => {
      await lockAccount(tx, accountId);
      const row = rowsOf(await tx.execute(sql`select ${ROW_COLUMNS} from booking_restriction where id = ${restrictionId}::uuid`))[0];
      if (!row) return undefined;
      const version = await accountMaxVersion(tx, accountId);
      await enqueueAccountCopy(tx, { accountId, restrictionId: row.id, version, nowMs });
      return { ...stateOf(row), version };
    });
  }

  /** 그 계정의 지금 사본: 효력 제한(ACTIVE), 없으면 restrictionId 행의 LIFTED. 판은 계정의 가장 큰 판(ADR-0422 결정 7). 둘 다 없으면 undefined */
  async accountCopyOf(i: { accountId: string; restrictionId: string; nowMs: number }): Promise<AccountRestrictionCopy | undefined> {
    if (!UUID.test(i.accountId)) return undefined;
    const db = this.database.db;
    const eff = await effectiveOf(db, i.accountId, i.nowMs);
    const row = eff ?? (UUID.test(i.restrictionId) ? rowsOf(await db.execute(sql`select ${ROW_COLUMNS} from booking_restriction where id = ${i.restrictionId}::uuid`))[0] : undefined);
    if (!row) return undefined;
    const s = stateOf(row);
    return {
      restrictionId: row.id,
      reasonCode: s.reasonCode ?? FRAUD_RESTRICTION_REASON_CODE,
      state: eff ? 'ACTIVE' : 'LIFTED',
      startsAtMs: s.startsAtMs ?? i.nowMs,
      endsAtMs: s.endsAtMs ?? i.nowMs,
      appealDueAtMs: s.appealDueAtMs ?? i.nowMs,
      version: await accountMaxVersion(db, i.accountId),
    };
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
   * 10분 다시 세우기(Q-T59 ⑤, ADR-0422 결정 7): 끝나지 않은 ACTIVE 제한이 있는 계정마다 효력 제한을 그 계정의 가장 큰 판(올리지 않음)으로 다시 넣는다.
   * 반영된 행과 판이 작은 행은 PENDING·시도 0·지금으로, 다시 보내는 중인 같은 판의 행은 시도 수·미룬 시각을 그대로 둔다. 더 큰 판의 행은 건드리지 않는다.
   * 제한 행을 쓰지 않아 계정 잠금을 잡지 않는다(보낼 사본의 판 비교가 늦은 작은 판을 막는다)
   */
  async rearmActive(nowMs: number): Promise<number> {
    const at = new Date(nowMs);
    const out = await this.database.db.execute(sql`
      with effective as (
        select distinct on (account_id) id, account_id, ends_at
          from booking_restriction
         where status = 'ACTIVE' and ends_at > ${at}::timestamptz
         order by account_id, ${EFFECTIVE_ORDER}),
      latest as (
        select e.id, e.account_id, e.ends_at, m.version
          from effective e
          join lateral (select max(b.version) as version from booking_restriction b where b.account_id = e.account_id) m on true)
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
