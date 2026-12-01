// F-04-13 부정 예매 이용 제한 행 저장소 Drizzle 판(ops DB booking_restriction).
// 계정별 판을 이어 올리고, 같은 사건·같은 제한만 갱신하며, 재시도는 같은 행 ID로 멱등하게 쓴다(IR-13).
// F-04-15 화면용 사본(core-svc `sup:rst`)에 실을 사유 코드·시작·끝·소명 기한도 행에서 돌려준다.
import { sql } from 'drizzle-orm';
import type { Database } from '@peaket/platform';
import { FRAUD_RESTRICTION_REASON_CODE, type FraudRestrictionRows, type FraudRestrictionState } from '../../domain/ports.js';

/** booking_restriction 행 → 사본에 실을 값. 시각 칸은 timestamptz라 Date로 온다. */
const stateOf = (r: any): FraudRestrictionState => ({
  version: Number(r.version),
  reasonCode: String(r.reason_code ?? ''),
  startsAtMs: new Date(r.starts_at).getTime(),
  endsAtMs: new Date(r.ends_at).getTime(),
  appealDueAtMs: new Date(r.appeal_due_at).getTime(),
});

const RETURNING = sql`returning version, reason_code, starts_at, ends_at, appeal_due_at`;

export class DrizzleFraudRestrictions implements FraudRestrictionRows {
  constructor(private readonly database: Database) {}

  async restrict(i: { accountId: string; caseId: string; restrictionId: string; version: number; untilMs: number; actedBy: string }): Promise<FraudRestrictionState> {
    return this.database.transaction(async (tx) => {
      const existing = await tx.execute(sql`
        select id, version, status
        from booking_restriction
        where account_id = ${i.accountId}::uuid and fraud_case_id = ${i.caseId}::uuid
        order by version desc limit 1 for update
      `);
      const row = (existing as any).rows[0] as { id: string; version: string | number; status: string } | undefined;
      if (row?.status === 'ACTIVE') {
        if (row.id === i.restrictionId) {
          const updated = await tx.execute(sql`
            update booking_restriction set ends_at = ${new Date(i.untilMs)}, appeal_due_at = greatest(appeal_due_at, ${new Date(i.untilMs)}::timestamptz + interval '1 day')
            where id = ${row.id}::uuid
            ${RETURNING}
          `);
          return stateOf((updated as any).rows[0]);
        }
        const next = Number(row.version) + 1;
        const updated = await tx.execute(sql`
          update booking_restriction set id = ${i.restrictionId}::uuid, ends_at = ${new Date(i.untilMs)},
            appeal_due_at = ${new Date(i.untilMs)}::timestamptz + interval '1 day', version = ${next}, confirmed_by = ${i.actedBy}::uuid
          where id = ${row.id}::uuid
          ${RETURNING}
        `);
        return stateOf((updated as any).rows[0]);
      }
      const max = await tx.execute(sql`select coalesce(max(version), 0) as version from booking_restriction where account_id = ${i.accountId}::uuid`);
      const version = Math.max(Number((max as any).rows[0]?.version ?? 0) + 1, i.version);
      const inserted = await tx.execute(sql`
        insert into booking_restriction (id, account_id, reason_code, fraud_case_id, confirmed_by, starts_at, ends_at, appeal_due_at, status, version)
        values (${i.restrictionId}::uuid, ${i.accountId}::uuid, ${FRAUD_RESTRICTION_REASON_CODE}, ${i.caseId}::uuid, ${i.actedBy}::uuid, now(), ${new Date(i.untilMs)}, now() + interval '1 day', 'ACTIVE', ${version})
        on conflict (id) do update set ends_at = excluded.ends_at, appeal_due_at = excluded.appeal_due_at, status = 'ACTIVE', version = excluded.version
        ${RETURNING}
      `);
      return stateOf((inserted as any).rows[0]);
    });
  }

  async lift(i: { accountId: string; caseId: string; restrictionId: string; version: number; actedBy: string }): Promise<FraudRestrictionState> {
    const rows = await this.database.pool.query(
      `update booking_restriction set status = 'LIFTED', version = version + 1
       where id = $1 and account_id = $2 and fraud_case_id = $3 and status = 'ACTIVE'
       returning version, reason_code, starts_at, ends_at, appeal_due_at`,
      [i.restrictionId, i.accountId, i.caseId],
    );
    // 이미 풀린 행이면(재시도) 실린 값이 없다. 판은 요청 값을 그대로 돌려준다.
    return rows.rows[0] ? stateOf(rows.rows[0]) : { version: i.version };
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

  /** 소명 대상 제한 ID의 사건·계정(R-T32 ⑥). 없는 ID와 다른 사건의 ID는 구분하지 않는다 */
  async caseOfRestriction(restrictionId: string): Promise<{ caseId: string; accountId: string } | undefined> {
    const rows = await this.database.pool.query('select fraud_case_id, account_id from booking_restriction where id = $1 and reason_code = $2', [restrictionId, FRAUD_RESTRICTION_REASON_CODE]);
    const r = rows.rows[0] as { fraud_case_id: string; account_id: string } | undefined;
    return r ? { caseId: r.fraud_case_id, accountId: r.account_id } : undefined;
  }
}
