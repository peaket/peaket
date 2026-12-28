// 탈퇴한 사람과 회차의 연결 저장소(purchase DB withdrawn_buyer, ADR-0633). 산 수는 남아 있는 purchase_quota.used를 읽는다:
// 탈퇴 뒤에 환불이 끝나 used가 줄면 이어지는 수도 함께 줄어든다.
import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { PriorPurchase, WithdrawnBuyerLink, WithdrawnBuyerStore } from '../../domain/withdrawn-buyer.js';

export class DrizzleWithdrawnBuyers implements WithdrawnBuyerStore {
  constructor(private readonly database: Database) {}

  async eventsBoughtBy(accountId: string): Promise<string[]> {
    const r = await this.database.db.execute<{ event_id: string }>(sql`
      select event_id::text as event_id from purchase_quota where account_id = ${accountId}::uuid and used > 0 order by event_id`);
    return r.rows.map((x) => x.event_id);
  }

  async link(i: { accountId: string; pids: readonly string[]; events: readonly WithdrawnBuyerLink[] }): Promise<void> {
    if (i.pids.length === 0 || i.events.length === 0) return;
    const events = JSON.stringify(i.events.map((e) => ({ event_id: e.eventId, delete_at: new Date(e.deleteAtMs).toISOString() })));
    await this.database.db.execute(sql`
      insert into withdrawn_buyer (event_id, pid, account_id, delete_at)
      select e.event_id, p.pid, ${i.accountId}::uuid, e.delete_at
      from jsonb_to_recordset(${events}::jsonb) as e(event_id uuid, delete_at timestamptz)
      cross join jsonb_array_elements_text(${JSON.stringify(i.pids)}::jsonb) as p(pid)
      on conflict (event_id, pid, account_id) do update set delete_at = excluded.delete_at`);
  }

  async priorPurchasesOf(eventId: string): Promise<PriorPurchase[]> {
    const r = await this.database.db.execute<{ pid: string; account_id: string; used: number }>(sql`
      select b.pid, b.account_id::text as account_id, q.used from withdrawn_buyer b
      join purchase_quota q on q.account_id = b.account_id and q.event_id = b.event_id
      where b.event_id = ${eventId}::uuid and q.used > 0`);
    return r.rows.map((x) => ({ pid: x.pid, accountId: x.account_id, used: Number(x.used) }));
  }

  async purge(nowMs: number): Promise<number> {
    const r = await this.database.db.execute(sql`
      delete from withdrawn_buyer b
      where b.delete_at <= ${new Date(nowMs).toISOString()}::timestamptz
        or not exists (select 1 from purchase_quota q where q.account_id = b.account_id and q.event_id = b.event_id and q.used > 0)`);
    return r.rowCount ?? 0;
  }
}
