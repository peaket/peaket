// 표마다 지금 이어진 입장 키와 마지막 입장·퇴장 시각. 월렛 목록과 상세가 함께 쓴다.
// scan_event는 scanner 모듈 소유라 이름으로만 읽는다.
import type { Database, DbTransaction } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { keyIdTextOf } from '../../domain/device-key.js';
import type { WalletGateFacts } from '../../domain/ticket.js';

const uuids = (ids: readonly string[]) => sql.join([...new Set(ids)].map((id) => sql`${id}::uuid`), sql`, `);

/** 회차 ID를 함께 걸어 scan_event 색인(event_id, ticket_id, …)의 앞 칸을 쓴다 */
export async function gateFactsOf(db: Database['db'] | DbTransaction, tickets: readonly { readonly id: string; readonly eventId: string }[]): Promise<ReadonlyMap<string, WalletGateFacts>> {
  if (tickets.length === 0) return new Map();
  const ticketIds = uuids(tickets.map((t) => t.id));
  const r = await db.execute(sql`
    select t.id as ticket_id, t.paper_issued_at, k.key_id, s.entered_at, s.exited_at
    from ticket t
    left join device_key k on k.ticket_id = t.id and k.revoked_at is null
    left join (
      select ticket_id,
             max(scanned_at_device) filter (where direction = 'IN') as entered_at,
             max(scanned_at_device) filter (where direction = 'OUT') as exited_at
      from scan_event
      where event_id in (${uuids(tickets.map((t) => t.eventId))}) and ticket_id in (${ticketIds}) and result = 'PASS' and method <> 'VERIFY'
      group by ticket_id
    ) s on s.ticket_id = t.id
    where t.id in (${ticketIds})`);
  const rows = r.rows as { ticket_id: string; paper_issued_at: Date | string | null; key_id: Buffer | null; entered_at: Date | string | null; exited_at: Date | string | null }[];
  return new Map(
    rows.map((row) => [
      row.ticket_id,
      {
        ...(row.key_id === null ? {} : { admissionKeyId: keyIdTextOf(new Uint8Array(row.key_id)) }),
        ...(row.paper_issued_at === null ? {} : { paperIssuedAtMs: new Date(row.paper_issued_at).getTime() }),
        ...(row.entered_at === null ? {} : { enteredAtMs: new Date(row.entered_at).getTime() }),
        ...(row.exited_at === null ? {} : { exitedAtMs: new Date(row.exited_at).getTime() }),
      },
    ]),
  );
}
