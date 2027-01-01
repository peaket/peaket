// 유보석 저장소의 purchase DB 구현(ADR-0710, docs/features/reserved-seats.md §3.2).
// - 트랜잭션은 모두 READ COMMITTED이고 잠그는 차례가 같다: seat_reservation(번호 차례) → seat_sale(좌석 번호 차례) → 바뀐 기록.
// - 유보 줄을 잠근 뒤 새 문장으로 초대권을 본다. 초대권 발행도 같은 줄을 먼저 잠그므로 푸는 일과 발행이 겹치지 않는다.
// - 팔린 좌석과의 겹침은 seat_sale_taken_key가 막는다. 겹치면 표지를 던져 트랜잭션째 되돌린다.
import type { Clock, Database, DbTransaction } from '@peaket/platform';
import { sql, type SQL } from 'drizzle-orm';
import type { EventSeatCounts, NewReservations, ReservationRefusal, ReservationSpot, ReservedSeatChanges, ReservedSeatStore, SeatClaim, UnsyncedReservation } from '../../domain/ports.js';
import type { ReleaseCause, ReservationActor, ReservationReason, ReservedSeat, SeatSpot } from '../../domain/reserved-seat.js';
import { logReservation, msOf, time, uuids } from './reservation-log.js';

const TX = { isolationLevel: 'read committed' } as const;

class SeatsTaken extends Error {
  constructor(readonly seatIds: readonly string[]) {
    super('rollback');
  }
}

export interface SpotRow {
  seat_id: string;
  seat_index: number;
  section_id: string;
  section_index: number;
  seat_offset: number;
  tier_id: string;
  tier_name: string;
  seat_label: string;
  gate_zone: string;
}
export const SPOT_COLUMNS = sql.raw('r.seat_id, r.seat_index, r.section_id, r.section_index, r.seat_offset, r.tier_id, r.tier_name, r.seat_label, r.gate_zone');
export const spotOf = (r: SpotRow): SeatSpot => ({ seatId: r.seat_id, index: r.seat_index, sectionId: r.section_id, sectionIndex: r.section_index, seatOffset: r.seat_offset, tierId: r.tier_id, tierName: r.tier_name, label: r.seat_label, gateZone: r.gate_zone });

interface ReservationRow extends SpotRow {
  id: string;
  event_id: string;
}
const reservationSpotOf = (r: ReservationRow): ReservationSpot => ({ reservationId: r.id, eventId: r.event_id, spot: spotOf(r) });

const NOT_INVITED = sql`not exists (select 1 from invitation i where i.reservation_id = r.id and i.status in ('ISSUING', 'ISSUED'))`;

export class DrizzleReservedSeatStore implements ReservedSeatStore {
  constructor(private readonly o: { readonly database: Database; readonly clock: Clock }) {}

  async saleOpened(eventId: string): Promise<boolean> {
    return (await this.#rows(sql`select 1 from seat_rebuild where event_id = ${eventId}::uuid`)).length > 0;
  }

  async eventCancelled(eventId: string): Promise<boolean> {
    return (await this.#rows(sql`select 1 from event_cancellation_request where event_id = ${eventId}::uuid and kind = 'CANCEL' and status in ('RUNNING', 'PAUSED', 'COMPLETED') limit 1`)).length > 0;
  }

  async place(q: NewReservations): Promise<SeatClaim> {
    return this.#claim(async (tx) => {
      const bySeat = [...q.seats].sort((a, b) => (a.spot.seatId < b.spot.seatId ? -1 : 1));
      const placed = await rowsOf<{ seat_id: string }>(tx, sql`
        insert into seat_reservation (id, event_id, seat_id, seat_index, section_id, section_index, seat_offset, tier_id, tier_name, seat_label, gate_zone, reason, note, release_at, status, created_by, created_at)
        values ${sql.join(
          bySeat.map(({ reservationId, spot }) => sql`(${reservationId}::uuid, ${q.eventId}::uuid, ${spot.seatId}::uuid, ${spot.index}, ${spot.sectionId}, ${spot.sectionIndex}, ${spot.seatOffset}, ${spot.tierId}, ${spot.tierName}, ${spot.label}, ${spot.gateZone},
            ${q.reason}, ${q.note ?? null}, ${maybeTime(q.releaseAtMs)}, 'PLACING', ${q.actor.accountId ?? null}::uuid, ${time(q.nowMs)})`),
          sql`, `,
        )}
        on conflict (event_id, seat_id) where status <> 'RELEASED' do nothing
        returning seat_id`);
      assertAll(bySeat.map((s) => s.spot.seatId), placed);
    });
  }

  async hold(q: { eventId: string; reservationIds: readonly string[]; storeHeld: boolean; actor: ReservationActor; nowMs: number }): Promise<SeatClaim> {
    return this.#claim(async (tx) => {
      const locked = await rowsOf<{ seat_id: string }>(tx, sql`select seat_id from seat_reservation where id = any(${uuids(q.reservationIds)}) and event_id = ${q.eventId}::uuid and status = 'PLACING' order by id for update`);
      // 실행기가 오래된 줄로 보고 이미 되돌렸다. 좌석은 다시 비었으므로 모두 막힌 것으로 답한다
      if (locked.length !== q.reservationIds.length) throw new SeatsTaken(locked.map((r) => r.seat_id));
      const sold = await rowsOf<{ seat_id: string }>(tx, sql`
        insert into seat_sale (event_id, seat_id, order_id, account_id, channel, status, reserved_at)
        select r.event_id, r.seat_id, r.id, null, 'RESERVED', 'RESERVED', ${time(q.nowMs)} from seat_reservation r where r.id = any(${uuids(q.reservationIds)}) order by r.seat_id
        on conflict (event_id, seat_id) where status in ('PENDING', 'SOLD', 'RESERVED') do nothing
        returning seat_id`);
      assertAll(locked.map((r) => r.seat_id), sold);
      const since = q.storeHeld ? sql`null` : time(q.nowMs);
      await tx.execute(sql`update seat_reservation set status = 'HELD', unsynced_since = ${since}, sync_at = ${since} where id = any(${uuids(q.reservationIds)})`);
      await logReservation(tx, this.o.clock, { eventId: q.eventId, kind: 'RESERVED', reservationIds: q.reservationIds, actor: q.actor, nowMs: q.nowMs });
    });
  }

  async abandon(q: { reservationIds: readonly string[]; nowMs: number }): Promise<ReservationSpot[]> {
    if (q.reservationIds.length === 0) return [];
    const rows = await this.#rows<ReservationRow>(sql`
      update seat_reservation r set status = 'RELEASED', released_at = ${time(q.nowMs)}, release_cause = 'NOT_PLACED', unsynced_since = ${time(q.nowMs)}, sync_at = ${time(q.nowMs)}
       where r.id = any(${uuids(q.reservationIds)}) and r.status = 'PLACING' returning r.id, r.event_id, ${SPOT_COLUMNS}`);
    return rows.map(reservationSpotOf);
  }

  async release(q: { eventId: string; reservationIds: readonly string[]; actor: ReservationActor; nowMs: number }): Promise<ReservationSpot[] | ReservationRefusal> {
    return this.o.database.transaction(async (tx) => {
      const refusal = await lockReservations(tx, q);
      return refusal ?? this.#releaseLocked(tx, { ...q, cause: 'PARTNER' });
    }, TX);
  }

  async releaseMatching(q: Parameters<ReservedSeatStore['releaseMatching']>[0]): Promise<ReservationSpot[]> {
    return this.o.database.transaction(async (tx) => {
      const matches = 'dueByMs' in q.match ? sql`r.release_at <= ${time(q.match.dueByMs)}` : sql`r.reason = any(${sql.param([...q.match.reasons])}::text[])`;
      const locked = await rowsOf<{ id: string }>(tx, sql`select r.id from seat_reservation r where r.event_id = ${q.eventId}::uuid and r.status = 'HELD' and ${matches} and ${NOT_INVITED} order by r.id limit ${q.limit} for update of r skip locked`);
      // 잠그는 사이에 초대권이 나갔을 수 있어 새 문장으로 다시 본다
      const free = await rowsOf<{ id: string }>(tx, sql`select r.id from seat_reservation r where r.id = any(${uuids(locked.map((r) => r.id))}) and ${NOT_INVITED}`);
      if (free.length === 0) return [];
      return this.#releaseLocked(tx, { eventId: q.eventId, reservationIds: free.map((r) => r.id), actor: {}, cause: q.cause, nowMs: q.nowMs });
    }, TX);
  }

  async #releaseLocked(tx: DbTransaction, q: { eventId: string; reservationIds: readonly string[]; actor: ReservationActor; cause: ReleaseCause; nowMs: number }): Promise<ReservationSpot[]> {
    const removed = await rowsOf(tx, sql`
      delete from seat_sale s using seat_reservation r
       where r.id = any(${uuids(q.reservationIds)}) and s.event_id = r.event_id and s.seat_id = r.seat_id and s.order_id = r.id and s.status = 'RESERVED' returning s.seat_id`);
    if (removed.length !== q.reservationIds.length) throw new Error('유보 중인 좌석의 판매 표 줄이 모자란다(코드 오류)');
    const rows = await rowsOf<ReservationRow>(tx, sql`
      update seat_reservation r set status = 'RELEASED', released_at = ${time(q.nowMs)}, release_cause = ${q.cause}, unsynced_since = ${time(q.nowMs)}, sync_at = ${time(q.nowMs)}
       where r.id = any(${uuids(q.reservationIds)}) returning r.id, r.event_id, ${SPOT_COLUMNS}`);
    await logReservation(tx, this.o.clock, { eventId: q.eventId, kind: 'RELEASED', reservationIds: q.reservationIds, actor: q.actor, detail: q.cause, nowMs: q.nowMs });
    return rows.map(reservationSpotOf);
  }

  async reschedule(q: { eventId: string; reservationIds: readonly string[]; releaseAtMs?: number; actor: ReservationActor; nowMs: number }): Promise<ReservedSeat[] | ReservationRefusal> {
    const refusal = await this.o.database.transaction(async (tx) => {
      const refused = await lockReservations(tx, q);
      if (refused) return refused;
      await tx.execute(sql`update seat_reservation set release_at = ${maybeTime(q.releaseAtMs)} where id = any(${uuids(q.reservationIds)})`);
      await logReservation(tx, this.o.clock, { eventId: q.eventId, kind: 'RESCHEDULED', reservationIds: q.reservationIds, actor: q.actor, detail: q.releaseAtMs === undefined ? '손으로 풀기' : new Date(q.releaseAtMs).toISOString(), nowMs: q.nowMs });
      return undefined;
    }, TX);
    return refusal ?? this.#reserved(sql`r.id = any(${uuids(q.reservationIds)}) and r.status = 'HELD'`);
  }

  async list(eventId: string): Promise<ReservedSeat[]> {
    return this.#reserved(sql`r.event_id = ${eventId}::uuid and r.status = 'HELD'`);
  }

  async #reserved(where: SQL): Promise<ReservedSeat[]> {
    const rows = await this.#rows<ReservationRow & { reason: ReservationReason; note: string | null; release_at: Date | string | null; created_at: Date | string; invited: boolean }>(sql`
      select r.id, r.event_id, ${SPOT_COLUMNS}, r.reason, r.note, r.release_at, r.created_at, not (${NOT_INVITED}) as invited
        from seat_reservation r where ${where} order by r.section_index, r.seat_index`);
    return rows.map((r) => ({
      ...reservationSpotOf(r),
      reason: r.reason,
      ...(r.note !== null ? { note: r.note } : {}),
      ...(r.release_at !== null ? { releaseAtMs: msOf(r.release_at) } : {}),
      invited: r.invited,
      createdAtMs: msOf(r.created_at),
    }));
  }

  async dueEvents(nowMs: number, limit: number): Promise<string[]> {
    return this.#eventIds(sql`select distinct r.event_id from seat_reservation r where r.status = 'HELD' and r.release_at <= ${time(nowMs)} and ${NOT_INVITED} limit ${limit}`);
  }

  async boxOfficeEvents(reasons: readonly ReservationReason[], limit: number): Promise<string[]> {
    return this.#eventIds(sql`
      select w.event_id from walkup_window w
       where w.enabled and w.status = 'OPEN'
         and exists (select 1 from seat_reservation r where r.event_id = w.event_id and r.status = 'HELD' and r.reason = any(${sql.param([...reasons])}::text[]) and ${NOT_INVITED}) limit ${limit}`);
  }

  async seatCounts(eventIds: readonly string[]): Promise<EventSeatCounts[]> {
    const [sold, reserved] = await Promise.all([
      this.#rows<{ event_id: string; seats: number }>(sql`select event_id, count(*)::int as seats from seat_sale where event_id = any(${uuids(eventIds)}) and status = 'SOLD' group by event_id`),
      this.#rows<{ event_id: string; section_id: string; tier_id: string; seats: number }>(sql`
        select event_id, section_id, tier_id, count(*)::int as seats from seat_reservation
         where event_id = any(${uuids(eventIds)}) and status = 'HELD' group by event_id, section_id, tier_id order by section_id, tier_id`),
    ]);
    const soldByEvent = new Map(sold.map((r) => [r.event_id, r.seats]));
    return eventIds.map((eventId) => ({
      eventId,
      soldSeats: soldByEvent.get(eventId) ?? 0,
      reserved: reserved.filter((r) => r.event_id === eventId).map((r) => ({ sectionId: r.section_id, tierId: r.tier_id, seats: r.seats })),
    }));
  }

  async seatChanges(eventIds: readonly string[]): Promise<ReservedSeatChanges[]> {
    const rows = await this.#rows<{ event_id: string; tier_id: string; at: Date | string; change: number; revision: number }>(sql`
      with logged as (
        select event_id, occurred_at, kind, reservation_ids, count(*) over (partition by event_id)::int as revision
          from seat_reservation_event where event_id = any(${uuids(eventIds)}) and kind in ('RESERVED', 'RELEASED')
      )
      select l.event_id, r.tier_id, l.occurred_at as at, sum(case l.kind when 'RESERVED' then 1 else -1 end)::int as change, max(l.revision) as revision
        from logged l cross join unnest(l.reservation_ids) as changed(id) join seat_reservation r on r.id = changed.id
       group by l.event_id, l.occurred_at, r.tier_id order by l.occurred_at, r.tier_id`);
    return eventIds.map((eventId) => {
      const own = rows.filter((r) => r.event_id === eventId);
      return { eventId, revision: own[0]?.revision ?? 0, changes: own.map((r) => ({ tierId: r.tier_id, atMs: msOf(r.at), change: r.change })) };
    });
  }

  async unsoldSeatIds(eventId: string, seatIds: readonly string[]): Promise<ReadonlySet<string>> {
    const rows = await this.#rows<{ seat_id: string }>(sql`
      select seat_id::text as seat_id from seat_sale where event_id = ${eventId}::uuid and seat_id = any(${uuids(seatIds)}) and status <> 'RETURNED'`);
    const sold = new Set(rows.map((r) => r.seat_id));
    return new Set(seatIds.filter((id) => !sold.has(id)));
  }

  async stalePlacements(beforeMs: number, limit: number): Promise<string[]> {
    return (await this.#rows<{ id: string }>(sql`select id from seat_reservation where status = 'PLACING' and created_at < ${time(beforeMs)} order by created_at limit ${limit}`)).map((r) => r.id);
  }

  async unsynced(q: { beforeMs: number; limit: number; eventId?: string }): Promise<UnsyncedReservation[]> {
    const rows = await this.#rows<ReservationRow & { status: string }>(sql`
      select r.id, r.event_id, ${SPOT_COLUMNS}, r.status from seat_reservation r
       where r.unsynced_since is not null and r.sync_at < ${time(q.beforeMs)} ${q.eventId === undefined ? sql`` : sql`and r.event_id = ${q.eventId}::uuid`}
         and (r.status = 'RELEASED' or exists (select 1 from seat_rebuild b where b.event_id = r.event_id))
       order by r.sync_at limit ${q.limit}`);
    return rows.map((r) => ({ ...reservationSpotOf(r), shouldHold: r.status === 'HELD' }));
  }

  async markSynced(reservationIds: readonly string[]): Promise<void> {
    await this.#rows(sql`update seat_reservation set unsynced_since = null, sync_at = null where id = any(${uuids(reservationIds)})`);
  }

  async postponeSync(reservationIds: readonly string[], nowMs: number): Promise<void> {
    await this.#rows(sql`update seat_reservation set sync_at = ${time(nowMs)} where id = any(${uuids(reservationIds)}) and unsynced_since is not null`);
  }

  async oldestUnsyncedAt(): Promise<number | undefined> {
    const [row] = await this.#rows<{ at: Date | string | null }>(sql`
      select min(r.unsynced_since) as at from seat_reservation r
       where r.unsynced_since is not null and (r.status = 'RELEASED' or exists (select 1 from seat_rebuild b where b.event_id = r.event_id))`);
    return row?.at ? msOf(row.at) : undefined;
  }

  /** 막힌 좌석이 있으면 트랜잭션째 되돌리고 그 좌석을 준다 */
  async #claim(work: (tx: DbTransaction) => Promise<void>): Promise<SeatClaim> {
    try {
      await this.o.database.transaction(work, TX);
      return { ok: true };
    } catch (err) {
      if (err instanceof SeatsTaken) return { ok: false, seatIds: err.seatIds };
      throw err;
    }
  }

  async #eventIds(query: SQL): Promise<string[]> {
    return (await this.#rows<{ event_id: string }>(query)).map((r) => r.event_id);
  }

  #rows<T>(query: SQL): Promise<T[]> {
    return rowsOf<T>(this.o.database.db, query);
  }
}

export async function rowsOf<T>(exec: Pick<DbTransaction, 'execute'>, query: SQL): Promise<T[]> {
  return (await exec.execute(query)).rows as T[];
}

/** 고른 유보 줄을 모두 잠근다. 하나라도 유보 중이 아니거나 초대권이 나갔으면 까닭을 준다 */
export async function lockReservations(tx: DbTransaction, q: { eventId: string; reservationIds: readonly string[] }): Promise<ReservationRefusal | undefined> {
  const locked = await rowsOf(tx, sql`select 1 from seat_reservation where id = any(${uuids(q.reservationIds)}) and event_id = ${q.eventId}::uuid and status = 'HELD' order by id for update`);
  if (locked.length !== q.reservationIds.length) return 'GONE';
  const invited = await rowsOf(tx, sql`select 1 from invitation where reservation_id = any(${uuids(q.reservationIds)}) and status in ('ISSUING', 'ISSUED') limit 1`);
  return invited.length > 0 ? 'INVITED' : undefined;
}

const maybeTime = (ms: number | undefined): SQL => (ms === undefined ? sql`null::timestamptz` : time(ms));

function assertAll(wanted: readonly string[], got: readonly { seat_id: string }[]): void {
  const taken = new Set(got.map((r) => r.seat_id));
  if (taken.size !== wanted.length) throw new SeatsTaken(wanted.filter((id) => !taken.has(id)));
}
