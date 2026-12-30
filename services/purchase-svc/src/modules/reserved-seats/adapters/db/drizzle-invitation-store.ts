// 초대권 저장소의 purchase DB 구현(ADR-0712, docs/features/reserved-seats.md §5·§6).
// 발행은 유보 줄 → 회차 잠금(상한 세기) 차례로 잠근다. 유보석을 푸는 쪽도 유보 줄을 먼저 잠그므로 발행과 겹치지 않는다.
import { type Clock, type Database, type DbTransaction, writeOutbox } from '@peaket/platform';
import { sql, type SQL } from 'drizzle-orm';
import type { InvitationListAccess } from '../../domain/invitation-access.js';
import type { Invitation, InvitationStatus } from '../../domain/invitation.js';
import type { InvitationRefusal, InvitationStore, NewInvitations } from '../../domain/ports.js';
import { canInvite, type ReservationActor, type ReservationReason } from '../../domain/reserved-seat.js';
import { invitationAccessMessage } from '../invitation-access-outbox.js';
import { lockReservations, rowsOf, SPOT_COLUMNS, type SpotRow, spotOf } from './drizzle-reserved-seat-store.js';
import { logReservation, type ReservationLogKind, msOf, time, uuids } from './reservation-log.js';

const TX = { isolationLevel: 'read committed' } as const;
/** 발행한 요청이 표를 만드는 동안 실행기가 끼어들지 않는 시간 [가정] */
const FIRST_CHECK_MS = 15_000;

interface InvitationRow extends SpotRow {
  id: string;
  event_id: string;
  reservation_id: string;
  recipient_name: string | null;
  recipient_phone_last4: string | null;
  status: InvitationStatus;
  issue_generation: number;
  ticket_id: string | null;
  check_attempts: number;
  created_at: Date | string;
  printed_at: Date | string | null;
  ended_at: Date | string | null;
}

const invitationOf = (r: InvitationRow): Invitation => ({
  invitationId: r.id,
  reservationId: r.reservation_id,
  eventId: r.event_id,
  spot: spotOf(r),
  ...(r.recipient_name !== null ? { recipient: { name: r.recipient_name, ...(r.recipient_phone_last4 !== null ? { phoneLast4: r.recipient_phone_last4 } : {}) } } : {}),
  status: r.status,
  issueGeneration: r.issue_generation,
  ...(r.ticket_id !== null ? { ticketId: r.ticket_id } : {}),
  checkAttempts: r.check_attempts,
  createdAtMs: msOf(r.created_at),
  ...(r.printed_at !== null ? { printedAtMs: msOf(r.printed_at) } : {}),
  ...(r.ended_at !== null ? { endedAtMs: msOf(r.ended_at) } : {}),
});

const select = (rest: SQL): SQL => sql`
  select i.id, i.event_id, i.reservation_id, i.recipient_name, i.recipient_phone_last4, i.status, i.issue_generation, i.ticket_id, i.check_attempts, i.created_at, i.printed_at, i.ended_at, ${SPOT_COLUMNS}
    from invitation i join seat_reservation r on r.id = i.reservation_id ${rest}`;

export class DrizzleInvitationStore implements InvitationStore {
  constructor(private readonly o: { readonly database: Database; readonly clock: Clock }) {}

  async create(q: NewInvitations): Promise<Invitation[] | InvitationRefusal> {
    const reservationIds = q.invitations.map((i) => i.reservationId);
    return this.o.database.transaction(async (tx): Promise<Invitation[] | InvitationRefusal> => {
      const refusal = await lockReservations(tx, { eventId: q.eventId, reservationIds });
      if (refusal) return refusal;
      const reasons = await rowsOf<{ reason: ReservationReason }>(tx, sql`select distinct reason from seat_reservation where id = any(${uuids(reservationIds)})`);
      if (!reasons.every((r) => canInvite(r.reason))) return 'NOT_INVITABLE';
      // 같은 회차의 발행을 줄 세워 상한을 센다
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`invitation:${q.eventId}`}, 0))`);
      if ((await activeCount(tx, q.eventId)) + q.invitations.length > q.limit) return 'LIMIT';
      await tx.execute(sql`
        insert into invitation (id, event_id, reservation_id, recipient_name, recipient_phone_last4, personal_data_until, status, next_check_at, issued_by, created_at)
        values ${sql.join(
          q.invitations.map((i) => sql`(${i.invitationId}::uuid, ${q.eventId}::uuid, ${i.reservationId}::uuid, ${q.recipient.name}, ${q.recipient.phoneLast4 ?? null}, ${time(q.personalDataUntilMs)}, 'ISSUING', ${time(q.nowMs + FIRST_CHECK_MS)}, ${q.actor.accountId ?? null}::uuid, ${time(q.nowMs)})`),
          sql`, `,
        )}`);
      await tx.execute(sql`update seat_reservation set release_at = null where id = any(${uuids(reservationIds)}) and release_at is not null`);
      await logReservation(tx, this.o.clock, { eventId: q.eventId, kind: 'INVITED', reservationIds, actor: q.actor, nowMs: q.nowMs });
      return this.#read(tx, sql`where i.id = any(${uuids(q.invitations.map((i) => i.invitationId))}) order by r.section_index, r.seat_index`);
    }, TX);
  }

  async find(q: { eventId: string; invitationId: string }): Promise<Invitation | undefined> {
    return (await this.#read(this.#db, sql`where i.id = ${q.invitationId}::uuid and i.event_id = ${q.eventId}::uuid`))[0];
  }

  async activeCount(eventId: string): Promise<number> {
    return activeCount(this.#db, eventId);
  }

  async listRecorded(eventId: string, accessOf: (count: number) => InvitationListAccess): Promise<Invitation[]> {
    return this.o.database.transaction(async (tx) => {
      const invitations = await this.#read(tx, sql`where i.event_id = ${eventId}::uuid order by i.created_at desc, r.section_index, r.seat_index`);
      await writeOutbox(tx, this.o.clock, [invitationAccessMessage(accessOf(invitations.length))]);
      return invitations;
    }, TX);
  }

  async active(eventId: string): Promise<Invitation[]> {
    return this.#read(this.#db, sql`where i.event_id = ${eventId}::uuid and i.status in ('ISSUING', 'ISSUED') order by r.section_index, r.seat_index`);
  }

  async saveTicket(q: { invitationId: string; generation: number; ticketId: string; nowMs: number }): Promise<boolean> {
    return this.#change({
      ...q,
      kind: 'TICKET_ISSUED',
      actor: {},
      set: sql`status = 'ISSUED', ticket_id = ${q.ticketId}::uuid, issued_at = coalesce(issued_at, ${time(q.nowMs)}), next_check_at = null, check_attempts = 0`,
      when: sql`status = 'ISSUING' and issue_generation = ${q.generation}`,
    });
  }

  async confirmPrint(q: { invitationId: string; actor: ReservationActor; nowMs: number }): Promise<boolean> {
    if (await this.#change({ ...q, kind: 'PRINTED', set: sql`printed_at = ${time(q.nowMs)}`, when: sql`status = 'ISSUED' and printed_at is null` })) return true;
    // 되풀이면 처음 시각을 둔다
    return (await rowsOf(this.#db, sql`select 1 from invitation where id = ${q.invitationId}::uuid and status = 'ISSUED' and printed_at is not null`)).length > 0;
  }

  async nextGeneration(q: { invitationId: string; from: number; detail: string; actor: ReservationActor; nowMs: number }): Promise<boolean> {
    return this.#change({
      ...q,
      kind: 'REISSUED',
      set: sql`status = 'ISSUING', issue_generation = issue_generation + 1, ticket_id = null, printed_at = null, next_check_at = ${time(q.nowMs + FIRST_CHECK_MS)}, check_attempts = 0`,
      when: sql`status = 'ISSUED' and issue_generation = ${q.from}`,
    });
  }

  async end(q: { invitationId: string; generation: number; status: 'RECLAIMED' | 'EVENT_CANCELLED'; actor: ReservationActor; nowMs: number }): Promise<boolean> {
    return this.#change({ ...q, kind: q.status, set: sql`status = ${q.status}, ended_at = ${time(q.nowMs)}, next_check_at = null`, when: sql`status = 'ISSUED' and issue_generation = ${q.generation}` });
  }

  /** 조건에 맞을 때만 바꾸고 기록을 남긴다 */
  async #change(q: { invitationId: string; set: SQL; when: SQL; kind: ReservationLogKind; actor: ReservationActor; detail?: string; nowMs: number }): Promise<boolean> {
    return this.o.database.transaction(async (tx) => {
      const [changed] = await rowsOf<{ event_id: string }>(tx, sql`update invitation set ${q.set} where id = ${q.invitationId}::uuid and ${q.when} returning event_id`);
      if (!changed) return false;
      const { invitationId, kind, actor, detail, nowMs } = q;
      await logReservation(tx, this.o.clock, { eventId: changed.event_id, invitationId, kind, actor, nowMs, ...(detail !== undefined ? { detail } : {}) });
      return true;
    }, TX);
  }

  async claimIssuing(q: { nowMs: number; holdMs: number; limit: number }): Promise<Invitation[]> {
    const claimed = await rowsOf<{ id: string }>(this.#db, sql`
      update invitation set next_check_at = ${time(q.nowMs + q.holdMs)}, check_attempts = check_attempts + 1
       where id in (select id from invitation where status = 'ISSUING' and next_check_at <= ${time(q.nowMs)} order by next_check_at limit ${q.limit} for update skip locked) returning id`);
    return this.#read(this.#db, sql`where i.id = any(${uuids(claimed.map((r) => r.id))})`);
  }

  async scheduleIssue(invitationId: string, atMs: number): Promise<void> {
    await rowsOf(this.#db, sql`update invitation set next_check_at = ${time(atMs)} where id = ${invitationId}::uuid and status = 'ISSUING'`);
  }

  async ofCancelledEvents(limit: number): Promise<Invitation[]> {
    return this.#read(this.#db, sql`
      where i.status = 'ISSUED' and exists (select 1 from event_cancellation_request c where c.event_id = i.event_id and c.kind = 'CANCEL' and c.status in ('RUNNING', 'PAUSED', 'COMPLETED')) limit ${limit}`);
  }

  async oldestIssuingAt(): Promise<number | undefined> {
    const [row] = await rowsOf<{ at: Date | string | null }>(this.#db, sql`select min(created_at) as at from invitation where status = 'ISSUING' and next_check_at is not null`);
    return row?.at ? msOf(row.at) : undefined;
  }

  async personalDataDue(nowMs: number, limit: number): Promise<string[]> {
    return (await rowsOf<{ event_id: string }>(this.#db, sql`select distinct event_id from invitation where recipient_name is not null and personal_data_until <= ${time(nowMs)} limit ${limit}`)).map((r) => r.event_id);
  }

  async clearPersonalData(eventId: string, nowMs: number): Promise<number> {
    return this.o.database.transaction(async (tx) => {
      const cleared = await rowsOf(tx, sql`update invitation set recipient_name = null, recipient_phone_last4 = null where event_id = ${eventId}::uuid and recipient_name is not null returning id`);
      if (cleared.length > 0) await logReservation(tx, this.o.clock, { eventId, kind: 'PERSONAL_DATA_CLEARED', actor: {}, detail: `${cleared.length}장`, nowMs });
      return cleared.length;
    }, TX);
  }

  async keepPersonalDataUntil(eventId: string, untilMs: number): Promise<void> {
    await rowsOf(this.#db, sql`update invitation set personal_data_until = ${time(untilMs)} where event_id = ${eventId}::uuid and recipient_name is not null`);
  }

  async #read(exec: Pick<DbTransaction, 'execute'>, rest: SQL): Promise<Invitation[]> {
    return (await rowsOf<InvitationRow>(exec, select(rest))).map(invitationOf);
  }

  get #db() {
    return this.o.database.db;
  }
}

async function activeCount(exec: Pick<DbTransaction, 'execute'>, eventId: string): Promise<number> {
  const [row] = await rowsOf<{ n: number }>(exec, sql`select count(*)::int as n from invitation where event_id = ${eventId}::uuid and status in ('ISSUING', 'ISSUED')`);
  return row?.n ?? 0;
}
