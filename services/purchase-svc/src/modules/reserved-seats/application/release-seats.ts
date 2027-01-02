// 유보석을 푼다(ADR-0711, docs/features/reserved-seats.md §4). 판매 표에서 먼저 지우고 좌석 저장소에서 끈다.
import type { Clock } from '@peaket/platform';
import type { ReservedSeatCatalog, ReservedSeatLogger, ReservedSeatStore } from '../domain/ports.js';
import { ReservedSeatProblem } from '../domain/problems.js';
import { BOX_OFFICE_REASONS, isValidReleaseTime, type ReservationActor, type ReservedSeat, seatNamesOf } from '../domain/reserved-seat.js';
import { unmarkedViewReservations } from './restricted-view.js';
import type { SeatEvents } from './seat-events.js';
import type { SyncReservedSeats } from './sync-reserved-seats.js';

/** 한 번의 트랜잭션에서 푸는 좌석 수 [가정] */
const RELEASE_BATCH = 500;

const refusalOf = (refusal: 'GONE' | 'INVITED'): ReservedSeatProblem => new ReservedSeatProblem(refusal === 'INVITED' ? 'reserved-seat-invited' : 'reserved-seat-state-conflict');

/** 파트너 관리자가 고른 유보석을 다룬다 */
export class ManageReservedSeats {
  constructor(private readonly d: { readonly events: SeatEvents; readonly reservations: ReservedSeatStore; readonly catalog: Pick<ReservedSeatCatalog, 'unmarkedViewSeatIds'>; readonly sync: SyncReservedSeats; readonly clock: Clock }) {}

  /** 푼 좌석 수 */
  async release(q: { eventId: string; tenantId: string; reservationIds: readonly string[]; actor: ReservationActor }): Promise<number> {
    await this.d.events.owned(q.eventId, q.tenantId);
    await this.#assertViewMarked(q.eventId, q.reservationIds);
    const released = await this.d.reservations.release({ eventId: q.eventId, reservationIds: q.reservationIds, actor: q.actor, nowMs: this.d.clock.now() });
    if (typeof released === 'string') throw refusalOf(released);
    await this.d.sync.free(released);
    return released.length;
  }

  async reschedule(q: { eventId: string; tenantId: string; reservationIds: readonly string[]; releaseAtMs?: number; actor: ReservationActor }): Promise<ReservedSeat[]> {
    const event = await this.d.events.changeable(q.eventId, q.tenantId);
    const nowMs = this.d.clock.now();
    const { eventId, reservationIds, releaseAtMs, actor } = q;
    if (releaseAtMs !== undefined && !isValidReleaseTime(releaseAtMs, nowMs, event)) throw new ReservedSeatProblem('reserved-seat-schedule-invalid');
    if (releaseAtMs !== undefined) await this.#assertViewMarked(eventId, reservationIds);
    const changed = await this.d.reservations.reschedule({ eventId, reservationIds, actor, nowMs, ...(releaseAtMs !== undefined ? { releaseAtMs } : {}) });
    if (typeof changed === 'string') throw refusalOf(changed);
    return changed;
  }

  async #assertViewMarked(eventId: string, reservationIds: readonly string[]): Promise<void> {
    const chosen = new Set(reservationIds);
    const unmarked = await unmarkedViewReservations(this.d, eventId, (s) => chosen.has(s.reservationId));
    if (unmarked.length > 0) throw new ReservedSeatProblem('restricted-view-not-marked', { detail: seatNamesOf(unmarked.map((s) => s.spot.label)) });
  }
}

/**
 * 정한 시각에 유보석을 한꺼번에 푼다. 실행기가 부르고, 추가 오픈처럼 정각에 열어야 하는 기능도 이것을 직접 부른다.
 * 같은 값으로 다시 불러도 이미 푼 좌석은 그대로다
 */
export class ReleaseScheduledSeats {
  constructor(private readonly d: { readonly reservations: ReservedSeatStore; readonly catalog: Pick<ReservedSeatCatalog, 'unmarkedViewSeatIds'>; readonly sync: SyncReservedSeats; readonly clock: Clock; readonly logger: ReservedSeatLogger }) {}

  /** 그 회차에서 atMs까지 풀기로 한 유보석을 모두 푼다. 초대권이 나간 좌석은 두고, 푼 좌석 수를 준다 */
  async run(q: { readonly eventId: string; readonly atMs: number }): Promise<number> {
    await this.#keepUnmarked(q);
    return this.#releaseAll({ eventId: q.eventId, match: { dueByMs: q.atMs }, cause: 'SCHEDULED' });
  }

  /** 매표소가 열린 회차에서 매표소가 팔 수 있는 까닭의 유보석을 모두 푼다 */
  forBoxOffice(eventId: string): Promise<number> {
    return this.#releaseAll({ eventId, match: { reasons: BOX_OFFICE_REASONS }, cause: 'BOX_OFFICE' });
  }

  /** 풀 시각을 정한 뒤 좌석맵에서 표시를 지웠거나 표시가 생기기 전에 정한 좌석은 풀지 않고 손으로 풀게 돌린다 */
  async #keepUnmarked({ eventId, atMs }: { eventId: string; atMs: number }): Promise<void> {
    const unmarked = await unmarkedViewReservations(this.d, eventId, (s) => !s.invited && s.releaseAtMs !== undefined && s.releaseAtMs <= atMs);
    if (unmarked.length === 0) return;
    await this.d.reservations.reschedule({ eventId, reservationIds: unmarked.map((s) => s.reservationId), actor: {}, nowMs: this.d.clock.now() });
    this.d.logger.warn({ kind: 'reserved-seat-view-unmarked', eventId, seats: unmarked.length }, '좌석맵에 시야 제한을 적지 않은 유보석이라 정한 시각에 풀지 않았다');
  }

  async #releaseAll(q: Pick<Parameters<ReservedSeatStore['releaseMatching']>[0], 'eventId' | 'match' | 'cause'>): Promise<number> {
    let count = 0;
    for (;;) {
      const released = await this.d.reservations.releaseMatching({ ...q, limit: RELEASE_BATCH, nowMs: this.d.clock.now() });
      await this.d.sync.free(released);
      count += released.length;
      if (released.length < RELEASE_BATCH) return count;
    }
  }
}
