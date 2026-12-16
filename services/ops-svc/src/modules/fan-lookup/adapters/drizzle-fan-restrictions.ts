// 팬 조회(SCR-066, F-06-5)의 예매 제한 읽기. ops DB booking_restriction에서 계정 묶음의 지금 ACTIVE 제한을 읽는다.
// 계정이 여럿인 까닭: 병합된 계정 묶음이 같은 제한을 공유하므로, 어느 한 계정으로 찾아도 같은 답을 주게 한다.
import type { Database } from '@peaket/platform';
import type { FanBookingRestriction } from '../domain/fan-lookup.js';

interface Row {
  reason_code: string;
  starts_at: Date | string;
  ends_at: Date | string;
  appeal_due_at: Date | string;
}

export interface FanRestrictionReader {
  activeOf(accountIds: readonly string[]): Promise<FanBookingRestriction | null>;
}

export class DrizzleFanRestrictions implements FanRestrictionReader {
  constructor(private readonly database: Database) {}

  async activeOf(accountIds: readonly string[]): Promise<FanBookingRestriction | null> {
    if (accountIds.length === 0) return null;
    // 아직 안 끝난 ACTIVE 제한 가운데 판(version)이 가장 큰 것 하나만 본다. 제한을 새로 걸거나 풀면 판이 올라간다.
    const rows = await this.database.pool.query(
      `select reason_code, starts_at, ends_at, appeal_due_at
       from booking_restriction
       where account_id = any($1::uuid[]) and status = 'ACTIVE' and ends_at > now()
       order by version desc limit 1`,
      [accountIds],
    );
    const row = rows.rows[0] as Row | undefined;
    if (!row) return null;
    return {
      reasonCode: row.reason_code,
      startsAt: new Date(row.starts_at).toISOString(),
      endsAt: new Date(row.ends_at).toISOString(),
      appealDueAt: new Date(row.appeal_due_at).toISOString(),
    };
  }
}
