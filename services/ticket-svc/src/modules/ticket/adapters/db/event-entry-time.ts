// 회차 시각 표(event_entry_time, 마이그레이션 0031, ADR-0541) 읽기·쓰기.
import type { Database, DbTransaction } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { type EventTimes, refreshedTimes } from '../../domain/entry-time.js';
import type { EntryTimeStore } from '../../domain/ports.js';

type Db = Database['db'] | DbTransaction;
type At = Date | string | null;

const msOf = (v: At | undefined): number | undefined => (v === null || v === undefined ? undefined : new Date(v).getTime());
const dateOf = (ms: number | undefined): Date | null => (ms === undefined ? null : new Date(ms));

/** 조회 결과의 두 칸(event_starts_at·entry_opens_at) → EventTimes */
export function timesOfRow(r: { event_starts_at: At; entry_opens_at: At }): EventTimes {
  const starts = msOf(r.event_starts_at);
  const entry = msOf(r.entry_opens_at);
  return { ...(starts === undefined ? {} : { eventStartsAtMs: starts }), ...(entry === undefined ? {} : { entryOpensAtMs: entry }) };
}

/** 그 회차의 시각. 줄이 없거나 시작이 비었으면 표에 적힌 공연 시작으로 물러난다 */
export async function eventTimes(db: Db, eventId: string, ticketStartsAt: Date | null): Promise<EventTimes> {
  const r = await db.execute(sql`select starts_at as event_starts_at, entry_opens_at from event_entry_time where event_id = ${eventId}::uuid`);
  const row = r.rows[0] as { event_starts_at: At; entry_opens_at: At } | undefined;
  return timesOfRow({ event_starts_at: row?.event_starts_at ?? ticketStartsAt, entry_opens_at: row?.entry_opens_at ?? null });
}

/** 발권 때 그 회차의 첫 줄을 만든다. 있는 줄은 건드리지 않는다(연기로 옮긴 시작을 덮지 않게) */
export async function ensureEventTimes(tx: DbTransaction, eventId: string, eventStartsAtMs: number | undefined): Promise<void> {
  await tx.execute(sql`insert into event_entry_time (event_id, starts_at) values (${eventId}::uuid, ${dateOf(eventStartsAtMs)}) on conflict (event_id) do nothing`);
}

/** 연기: 공연 시작을 바꾸고 입장 시작을 같은 만큼 옮긴다. 같은 시각으로 다시 불러도 더 옮기지 않는다 */
export async function postponeEvent(tx: DbTransaction, i: { eventId: string; postponedToMs: number; nowMs: number }): Promise<void> {
  const to = new Date(i.postponedToMs);
  await tx.execute(sql`
    insert into event_entry_time as e (event_id, starts_at, postponed_at) values (${i.eventId}::uuid, ${to}, ${new Date(i.nowMs)})
    on conflict (event_id) do update
      set starts_at = excluded.starts_at,
          entry_opens_at = excluded.starts_at - (e.starts_at - e.entry_opens_at),
          postponed_at = excluded.postponed_at,
          checked_at = null`);
}

export class DrizzleEntryTimeStore implements EntryTimeStore {
  constructor(private readonly database: Database) {}

  async claimStale(i: { nowMs: number; endedBeforeMs: number; incompleteBeforeMs: number; completeBeforeMs: number; limit: number }): Promise<readonly string[]> {
    const r = await this.database.db.execute(sql`
      update event_entry_time e set checked_at = ${new Date(i.nowMs)}
      from (
        select event_id from event_entry_time
        where (starts_at is null or starts_at > ${new Date(i.endedBeforeMs)})
          and (checked_at is null or checked_at <= case when starts_at is null or entry_opens_at is null then ${new Date(i.incompleteBeforeMs)}::timestamptz else ${new Date(i.completeBeforeMs)}::timestamptz end)
        order by checked_at nulls first, event_id
        limit ${i.limit}
        for update skip locked
      ) due
      where e.event_id = due.event_id
      returning e.event_id::text as event_id`);
    return (r.rows as { event_id: string }[]).map((x) => x.event_id);
  }

  async refresh(eventId: string, core: EventTimes): Promise<void> {
    await this.database.transaction(async (tx) => {
      const r = await tx.execute(sql`select starts_at as event_starts_at, entry_opens_at, postponed_at from event_entry_time where event_id = ${eventId}::uuid for update`);
      const row = r.rows[0] as { event_starts_at: At; entry_opens_at: At; postponed_at: At } | undefined;
      if (!row) return;
      const next = refreshedTimes({ ...timesOfRow(row), postponed: row.postponed_at !== null }, core);
      await tx.execute(sql`update event_entry_time set starts_at = ${dateOf(next.eventStartsAtMs)}, entry_opens_at = ${dateOf(next.entryOpensAtMs)}, postponed_at = case when ${next.postponed}::boolean then postponed_at end where event_id = ${eventId}::uuid`);
    });
  }
}
