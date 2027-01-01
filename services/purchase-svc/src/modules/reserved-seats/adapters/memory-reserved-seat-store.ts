// 유보석·초대권 저장소의 메모리 구현(시험용). purchase DB 구현과 같은 시험 묶음(test/reserved-seat-store-contract.ts)을 지난다.
import type { InvitationListAccess } from '../domain/invitation-access.js';
import type { Invitation } from '../domain/invitation.js';
import type { EventSeatCounts, InvitationRefusal, InvitationStore, NewInvitations, NewReservations, ReservationRefusal, ReservationSpot, ReservedSeatChanges, ReservedSeatStore, SeatClaim, UnsyncedReservation } from '../domain/ports.js';
import { canInvite, type ReleaseCause, type ReservationReason, type ReservedSeat } from '../domain/reserved-seat.js';

interface StoredReservation {
  seat: Omit<ReservedSeat, 'invited'>;
  status: 'PLACING' | 'HELD' | 'RELEASED';
  cause?: ReleaseCause;
  unsyncedSinceMs?: number;
  syncAtMs?: number;
}
interface StoredInvitation {
  invitation: Invitation;
  personalDataUntilMs: number;
  nextCheckAtMs?: number;
}

/** 두 저장소가 함께 보는 표 */
export class MemoryReservedSeatTables {
  readonly reservations = new Map<string, StoredReservation>();
  readonly invitations = new Map<string, StoredInvitation>();
  /** 결제 중이거나 팔린 좌석(회차/좌석) */
  readonly sold = new Set<string>();
  /** 결제까지 끝난 좌석(회차/좌석) */
  readonly paid = new Set<string>();
  readonly opened = new Set<string>();
  readonly cancelledEvents = new Set<string>();
  readonly openBoxOffices = new Set<string>();
  readonly accesses: InvitationListAccess[] = [];
  /** 유보하고 푼 기록(회차마다 한 번의 일이 한 줄) */
  readonly changes: { readonly eventId: string; readonly atMs: number; readonly tierIds: readonly string[]; readonly sign: 1 | -1 }[] = [];

  invited(reservationId: string): boolean {
    return [...this.invitations.values()].some(({ invitation: i }) => i.reservationId === reservationId && isActive(i));
  }
}

const isActive = (i: Invitation): boolean => i.status === 'ISSUING' || i.status === 'ISSUED';
const spotOnly = ({ seat: { reservationId, eventId, spot } }: StoredReservation): ReservationSpot => ({ reservationId, eventId, spot });
const byPlace = (a: { spot: { sectionIndex: number; index: number } }, b: { spot: { sectionIndex: number; index: number } }): number => a.spot.sectionIndex - b.spot.sectionIndex || a.spot.index - b.spot.index;

export class MemoryReservedSeatStore implements ReservedSeatStore {
  constructor(private readonly t: MemoryReservedSeatTables) {}

  async saleOpened(eventId: string): Promise<boolean> {
    return this.t.opened.has(eventId);
  }

  async eventCancelled(eventId: string): Promise<boolean> {
    return this.t.cancelledEvents.has(eventId);
  }

  async place(q: NewReservations): Promise<SeatClaim> {
    const active = new Set(this.#all().filter((r) => r.status !== 'RELEASED' && r.seat.eventId === q.eventId).map((r) => r.seat.spot.seatId));
    const seatIds = q.seats.map((s) => s.spot.seatId).filter((id) => active.has(id));
    if (seatIds.length > 0) return { ok: false, seatIds };
    for (const { reservationId, spot } of q.seats) {
      const seat = { reservationId, eventId: q.eventId, spot, reason: q.reason, createdAtMs: q.nowMs, ...(q.note !== undefined ? { note: q.note } : {}), ...(q.releaseAtMs !== undefined ? { releaseAtMs: q.releaseAtMs } : {}) };
      this.t.reservations.set(reservationId, { seat, status: 'PLACING' });
    }
    return { ok: true };
  }

  async hold(q: Parameters<ReservedSeatStore['hold']>[0]): Promise<SeatClaim> {
    const rows = this.#of(q.reservationIds).filter((r) => r.status === 'PLACING');
    if (rows.length !== q.reservationIds.length) return { ok: false, seatIds: rows.map((r) => r.seat.spot.seatId) };
    const seatIds = rows.map((r) => r.seat.spot.seatId).filter((id) => this.t.sold.has(`${q.eventId}/${id}`));
    if (seatIds.length > 0) return { ok: false, seatIds };
    for (const r of rows) {
      r.status = 'HELD';
      if (!q.storeHeld) this.#unsync(r, q.nowMs);
    }
    this.t.changes.push({ eventId: q.eventId, atMs: q.nowMs, tierIds: rows.map((r) => r.seat.spot.tierId), sign: 1 });
    return { ok: true };
  }

  async abandon(q: { reservationIds: readonly string[]; nowMs: number }): Promise<ReservationSpot[]> {
    return this.#end(this.#of(q.reservationIds).filter((r) => r.status === 'PLACING'), 'NOT_PLACED', q.nowMs);
  }

  async release(q: Parameters<ReservedSeatStore['release']>[0]): Promise<ReservationSpot[] | ReservationRefusal> {
    return this.#refusal(q) ?? this.#end(this.#of(q.reservationIds), 'PARTNER', q.nowMs);
  }

  async releaseMatching(q: Parameters<ReservedSeatStore['releaseMatching']>[0]): Promise<ReservationSpot[]> {
    const { match } = q;
    const matches = (r: StoredReservation): boolean => ('dueByMs' in match ? r.seat.releaseAtMs !== undefined && r.seat.releaseAtMs <= match.dueByMs : match.reasons.includes(r.seat.reason));
    return this.#end(this.#releasable().filter((r) => r.seat.eventId === q.eventId && matches(r)).slice(0, q.limit), q.cause, q.nowMs);
  }

  async reschedule(q: Parameters<ReservedSeatStore['reschedule']>[0]): Promise<ReservedSeat[] | ReservationRefusal> {
    const refusal = this.#refusal(q);
    if (refusal) return refusal;
    for (const r of this.#of(q.reservationIds)) {
      const { releaseAtMs: _before, ...seat } = r.seat;
      r.seat = { ...seat, ...(q.releaseAtMs !== undefined ? { releaseAtMs: q.releaseAtMs } : {}) };
    }
    return (await this.list(q.eventId)).filter((s) => q.reservationIds.includes(s.reservationId));
  }

  async list(eventId: string): Promise<ReservedSeat[]> {
    return this.#held()
      .filter((r) => r.seat.eventId === eventId)
      .map(({ seat }) => ({ ...seat, invited: this.t.invited(seat.reservationId) }))
      .sort(byPlace);
  }

  async dueEvents(nowMs: number, limit: number): Promise<string[]> {
    return eventsOf(this.#releasable().filter((r) => r.seat.releaseAtMs !== undefined && r.seat.releaseAtMs <= nowMs), limit);
  }

  async boxOfficeEvents(reasons: readonly ReservationReason[], limit: number): Promise<string[]> {
    return eventsOf(this.#releasable().filter((r) => reasons.includes(r.seat.reason) && this.t.openBoxOffices.has(r.seat.eventId)), limit);
  }

  async seatCounts(eventIds: readonly string[]): Promise<EventSeatCounts[]> {
    return eventIds.map((eventId) => {
      const groups = new Map<string, { sectionId: string; tierId: string; seats: number }>();
      for (const { seat } of this.#held().filter((r) => r.seat.eventId === eventId)) {
        const { sectionId, tierId } = seat.spot;
        const key = `${sectionId}/${tierId}`;
        groups.set(key, { sectionId, tierId, seats: (groups.get(key)?.seats ?? 0) + 1 });
      }
      return { eventId, soldSeats: [...this.t.paid].filter((s) => s.startsWith(`${eventId}/`)).length, reserved: [...groups.values()] };
    });
  }

  async seatChanges(eventIds: readonly string[]): Promise<ReservedSeatChanges[]> {
    return eventIds.map((eventId) => {
      const own = this.t.changes.filter((c) => c.eventId === eventId);
      const changes = own.flatMap(({ atMs, tierIds, sign }) => [...new Set(tierIds)].map((tierId) => ({ tierId, atMs, change: sign * tierIds.filter((id) => id === tierId).length })));
      return { eventId, revision: own.length, changes };
    });
  }

  async unsoldSeatIds(eventId: string, seatIds: readonly string[]): Promise<ReadonlySet<string>> {
    const reserved = new Set(this.#held().filter((r) => r.seat.eventId === eventId).map((r) => r.seat.spot.seatId));
    return new Set(seatIds.filter((id) => !this.t.sold.has(`${eventId}/${id}`) && !reserved.has(id)));
  }

  async stalePlacements(beforeMs: number, limit: number): Promise<string[]> {
    return this.#all().filter((r) => r.status === 'PLACING' && r.seat.createdAtMs < beforeMs).map((r) => r.seat.reservationId).slice(0, limit);
  }

  async unsynced(q: { beforeMs: number; limit: number; eventId?: string }): Promise<UnsyncedReservation[]> {
    return this.#unsynced()
      .filter((r) => r.syncAtMs !== undefined && r.syncAtMs < q.beforeMs && (q.eventId === undefined || r.seat.eventId === q.eventId))
      .slice(0, q.limit)
      .map((r) => ({ ...spotOnly(r), shouldHold: r.status === 'HELD' }));
  }

  async markSynced(reservationIds: readonly string[]): Promise<void> {
    for (const r of this.#of(reservationIds)) {
      delete r.unsyncedSinceMs;
      delete r.syncAtMs;
    }
  }

  async postponeSync(reservationIds: readonly string[], nowMs: number): Promise<void> {
    for (const r of this.#of(reservationIds)) if (r.unsyncedSinceMs !== undefined) r.syncAtMs = nowMs;
  }

  async oldestUnsyncedAt(): Promise<number | undefined> {
    const since = this.#unsynced().map((r) => r.unsyncedSinceMs ?? Infinity);
    return since.length === 0 ? undefined : Math.min(...since);
  }

  #refusal(q: { eventId: string; reservationIds: readonly string[] }): ReservationRefusal | undefined {
    return refusalOf(this.t, q);
  }
  #end(rows: readonly StoredReservation[], cause: ReleaseCause, nowMs: number): ReservationSpot[] {
    for (const r of rows) {
      r.status = 'RELEASED';
      r.cause = cause;
      this.#unsync(r, nowMs);
    }
    const [first] = rows;
    if (first && cause !== 'NOT_PLACED') this.t.changes.push({ eventId: first.seat.eventId, atMs: nowMs, tierIds: rows.map((r) => r.seat.spot.tierId), sign: -1 });
    return rows.map(spotOnly);
  }
  #unsync(r: StoredReservation, nowMs: number): void {
    r.unsyncedSinceMs = nowMs;
    r.syncAtMs = nowMs;
  }
  #all(): StoredReservation[] {
    return [...this.t.reservations.values()];
  }
  #held(): StoredReservation[] {
    return this.#all().filter((r) => r.status === 'HELD');
  }
  #releasable(): StoredReservation[] {
    return this.#held().filter((r) => !this.t.invited(r.seat.reservationId));
  }
  #unsynced(): StoredReservation[] {
    return this.#all().filter((r) => r.unsyncedSinceMs !== undefined && (r.status === 'RELEASED' || this.t.opened.has(r.seat.eventId)));
  }
  #of(ids: readonly string[]): StoredReservation[] {
    return ids.flatMap((id) => this.t.reservations.get(id) ?? []);
  }
}

export class MemoryInvitationStore implements InvitationStore {
  constructor(private readonly t: MemoryReservedSeatTables) {}

  async create(q: NewInvitations): Promise<Invitation[] | InvitationRefusal> {
    const refusal = refusalOf(this.t, { eventId: q.eventId, reservationIds: q.invitations.map((i) => i.reservationId) });
    if (refusal) return refusal;
    const rows = q.invitations.map((i) => ({ ...i, reservation: this.t.reservations.get(i.reservationId)! }));
    if (!rows.every((r) => canInvite(r.reservation.seat.reason))) return 'NOT_INVITABLE';
    if ((await this.activeCount(q.eventId)) + rows.length > q.limit) return 'LIMIT';
    return rows.map(({ invitationId, reservationId, reservation }) => {
      const { releaseAtMs: _cleared, ...seat } = reservation.seat;
      reservation.seat = seat;
      const invitation: Invitation = { invitationId, reservationId, eventId: q.eventId, spot: seat.spot, recipient: q.recipient, status: 'ISSUING', issueGeneration: 1, checkAttempts: 0, createdAtMs: q.nowMs };
      this.t.invitations.set(invitationId, { invitation, personalDataUntilMs: q.personalDataUntilMs, nextCheckAtMs: q.nowMs + 15_000 });
      return invitation;
    });
  }

  async find(q: { eventId: string; invitationId: string }): Promise<Invitation | undefined> {
    const found = this.t.invitations.get(q.invitationId)?.invitation;
    return found?.eventId === q.eventId ? found : undefined;
  }

  async activeCount(eventId: string): Promise<number> {
    return (await this.active(eventId)).length;
  }

  async listRecorded(eventId: string, accessOf: (count: number) => InvitationListAccess): Promise<Invitation[]> {
    const invitations = this.#all().filter((i) => i.eventId === eventId).sort((a, b) => b.createdAtMs - a.createdAtMs || byPlace(a, b));
    this.t.accesses.push(accessOf(invitations.length));
    return invitations;
  }

  async active(eventId: string): Promise<Invitation[]> {
    return this.#all().filter((i) => i.eventId === eventId && isActive(i)).sort(byPlace);
  }

  async saveTicket(q: { invitationId: string; generation: number; ticketId: string }): Promise<boolean> {
    return this.#change(q.invitationId, (i) => i.status === 'ISSUING' && i.issueGeneration === q.generation, { status: 'ISSUED', ticketId: q.ticketId, checkAttempts: 0 });
  }

  async confirmPrint(q: { invitationId: string; nowMs: number }): Promise<boolean> {
    const printedAtMs = this.t.invitations.get(q.invitationId)?.invitation.printedAtMs ?? q.nowMs;
    return this.#change(q.invitationId, (i) => i.status === 'ISSUED', { printedAtMs });
  }

  async nextGeneration(q: { invitationId: string; from: number; nowMs: number }): Promise<boolean> {
    const stored = this.t.invitations.get(q.invitationId);
    if (stored?.invitation.status !== 'ISSUED' || stored.invitation.issueGeneration !== q.from) return false;
    const { ticketId: _ticket, printedAtMs: _printed, ...rest } = stored.invitation;
    stored.invitation = { ...rest, status: 'ISSUING', issueGeneration: q.from + 1, checkAttempts: 0 };
    stored.nextCheckAtMs = q.nowMs + 15_000;
    return true;
  }

  async end(q: { invitationId: string; generation: number; status: 'RECLAIMED' | 'EVENT_CANCELLED'; nowMs: number }): Promise<boolean> {
    return this.#change(q.invitationId, (i) => i.status === 'ISSUED' && i.issueGeneration === q.generation, { status: q.status, endedAtMs: q.nowMs });
  }

  async claimIssuing(q: { nowMs: number; holdMs: number; limit: number }): Promise<Invitation[]> {
    const due = [...this.t.invitations.values()].filter((s) => s.invitation.status === 'ISSUING' && (s.nextCheckAtMs ?? Infinity) <= q.nowMs).slice(0, q.limit);
    return due.map((s) => {
      s.nextCheckAtMs = q.nowMs + q.holdMs;
      s.invitation = { ...s.invitation, checkAttempts: s.invitation.checkAttempts + 1 };
      return s.invitation;
    });
  }

  async scheduleIssue(invitationId: string, atMs: number): Promise<void> {
    const stored = this.t.invitations.get(invitationId);
    if (stored?.invitation.status === 'ISSUING') stored.nextCheckAtMs = atMs;
  }

  async ofCancelledEvents(limit: number): Promise<Invitation[]> {
    return this.#all().filter((i) => i.status === 'ISSUED' && this.t.cancelledEvents.has(i.eventId)).slice(0, limit);
  }

  async oldestIssuingAt(): Promise<number | undefined> {
    const at = this.#all().filter((i) => i.status === 'ISSUING').map((i) => i.createdAtMs);
    return at.length === 0 ? undefined : Math.min(...at);
  }

  async personalDataDue(nowMs: number, limit: number): Promise<string[]> {
    const due = [...this.t.invitations.values()].filter((s) => s.invitation.recipient && s.personalDataUntilMs <= nowMs);
    return [...new Set(due.map((s) => s.invitation.eventId))].slice(0, limit);
  }

  async clearPersonalData(eventId: string): Promise<number> {
    const named = this.#named(eventId);
    for (const s of named) {
      const { recipient: _cleared, ...rest } = s.invitation;
      s.invitation = rest;
    }
    return named.length;
  }

  async keepPersonalDataUntil(eventId: string, untilMs: number): Promise<void> {
    for (const s of this.#named(eventId)) s.personalDataUntilMs = untilMs;
  }

  #named(eventId: string): StoredInvitation[] {
    return [...this.t.invitations.values()].filter((s) => s.invitation.eventId === eventId && s.invitation.recipient !== undefined);
  }
  #change(invitationId: string, when: (i: Invitation) => boolean, to: Partial<Invitation>): boolean {
    const stored = this.t.invitations.get(invitationId);
    if (!stored || !when(stored.invitation)) return false;
    stored.invitation = { ...stored.invitation, ...to };
    return true;
  }
  #all(): Invitation[] {
    return [...this.t.invitations.values()].map((s) => s.invitation);
  }
}

function refusalOf(t: MemoryReservedSeatTables, q: { eventId: string; reservationIds: readonly string[] }): ReservationRefusal | undefined {
  const held = q.reservationIds.every((id) => t.reservations.get(id)?.status === 'HELD' && t.reservations.get(id)?.seat.eventId === q.eventId);
  if (!held) return 'GONE';
  return q.reservationIds.some((id) => t.invited(id)) ? 'INVITED' : undefined;
}

const eventsOf = (rows: readonly StoredReservation[], limit: number): string[] => [...new Set(rows.map((r) => r.seat.eventId))].slice(0, limit);
