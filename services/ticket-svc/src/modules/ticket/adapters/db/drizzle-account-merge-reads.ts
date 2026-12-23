// 계정 병합 확인의 ticket DB 읽기(I-T31). ticket·entry_close를 읽기만 한다. 질의와 인덱스는 docs/data.md §5.1 '계정 병합 확인' 두 줄.
// - absorbedTicketIds: 보유자(ticket_wallet_idx)와 결제자(ticket_payer_account_idx, 0025) 두 인덱스를 각각 타는 union.
// - entryCandidates: 보유자 인덱스로 두 계정의 표를 찾고 회차 마감 행을 붙인다. 마감을 모를 때의 대체값은 SQL에 두지 않는다(도메인 ownershipFrozen 몫).
import type { Database } from '@peaket/platform';
import { ENTRY_OPENS_EARLIEST_MS } from '../../domain/entry-time.js';
import { type AccountMergeReads, MERGE_WINDOW_EXCLUDED_STATUSES, type MergeEntryCandidate } from '../../domain/account-merge.js';
import { timesOfRow } from './event-entry-time.js';

const ABSORBED_TICKETS_SQL = `select id from ticket where account_id = $1::uuid
  union select id from ticket where payer_account_id = $1::uuid
  order by id limit $2`;

const ENTRY_CANDIDATES_SQL = `select t.account_id, t.event_id, coalesce(e.starts_at, min(t.event_starts_at)) as event_starts_at, e.entry_opens_at, c.closed_at
  from ticket t left join entry_close c on c.event_id = t.event_id left join event_entry_time e on e.event_id = t.event_id
  where t.account_id = any($1::uuid[]) and t.status <> all($3::text[])
    and coalesce(e.entry_opens_at, coalesce(e.starts_at, t.event_starts_at) - $4::interval, '-infinity') <= $2
    and (c.closed_at is null or c.closed_at > $2 or c.closed_at <= coalesce(e.entry_opens_at, coalesce(e.starts_at, t.event_starts_at) - $4::interval, '-infinity'))
  group by t.account_id, t.event_id, e.starts_at, e.entry_opens_at, c.closed_at`;

const EXCLUDED_STATUSES = [...MERGE_WINDOW_EXCLUDED_STATUSES];

interface CandidateRow {
  account_id: string;
  event_id: string;
  event_starts_at: Date | string | null;
  entry_opens_at: Date | string | null;
  closed_at: Date | string | null;
}

export class DrizzleAccountMergeReads implements AccountMergeReads {
  constructor(private readonly database: Database) {}

  async absorbedTicketIds(i: { readonly accountId: string; readonly limit: number }): Promise<readonly string[]> {
    const r = await this.database.pool.query<{ id: string }>(ABSORBED_TICKETS_SQL, [i.accountId, i.limit]);
    return r.rows.map((row) => row.id);
  }

  async entryCandidates(i: { readonly accountIds: readonly string[]; readonly nowMs: number }): Promise<readonly MergeEntryCandidate[]> {
    if (i.accountIds.length === 0) return [];
    const r = await this.database.pool.query<CandidateRow>(ENTRY_CANDIDATES_SQL, [i.accountIds, new Date(i.nowMs), EXCLUDED_STATUSES, `${ENTRY_OPENS_EARLIEST_MS} milliseconds`]);
    return r.rows.map((row) => ({
      accountId: row.account_id,
      eventId: row.event_id,
      ...timesOfRow(row),
      ...(row.closed_at === null ? {} : { entryClosesAtMs: new Date(row.closed_at).getTime() }),
    }));
  }
}
