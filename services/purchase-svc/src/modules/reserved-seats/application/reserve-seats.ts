// 좌석을 유보한다(ADR-0710, docs/features/reserved-seats.md §3). 차례: 적기 → 좌석 저장소에서 잡기 → 판매 표에 넣기.
// 좌석 저장소를 먼저 잡으므로 팬이 결제하던 좌석을 건드리지 않고, 판매 표가 마지막으로 막는다. 모두 되거나 하나도 안 된다.
import { type Clock, uuidv7 } from '@peaket/platform';
import type { ReservedSeatBits } from '../../inventory/index.js';
import type { NewReservations, ReservedSeatCatalog, ReservedSeatStore } from '../domain/ports.js';
import { ReservedSeatProblem } from '../domain/problems.js';
import { isValidReleaseTime, type ReservationActor, type ReservationReason, type ReservedSeat, type ReservedSeatEvent, seatNamesOf, type SeatSpot } from '../domain/reserved-seat.js';
import { assertViewMarked } from './restricted-view.js';
import type { SeatEvents } from './seat-events.js';
import { holdOf, type SyncReservedSeats } from './sync-reserved-seats.js';

export interface ReserveSeatsCommand {
  readonly eventId: string;
  readonly tenantId: string;
  readonly actor: ReservationActor;
  readonly seatIds: readonly string[];
  readonly reason: ReservationReason;
  readonly note?: string;
  readonly releaseAtMs?: number;
}

export class ReserveSeats {
  constructor(
    private readonly d: {
      readonly events: SeatEvents;
      readonly reservations: ReservedSeatStore;
      readonly bits: ReservedSeatBits;
      readonly catalog: Pick<ReservedSeatCatalog, 'spots' | 'unmarkedViewSeatIds'>;
      readonly sync: SyncReservedSeats;
      readonly clock: Clock;
    },
  ) {}

  async run(q: ReserveSeatsCommand): Promise<ReservedSeat[]> {
    const event = await this.d.events.changeable(q.eventId, q.tenantId);
    const nowMs = this.d.clock.now();
    if (q.releaseAtMs !== undefined && !isValidReleaseTime(q.releaseAtMs, nowMs, event)) throw new ReservedSeatProblem('reserved-seat-schedule-invalid');
    const spots = await this.d.catalog.spots(q.eventId, q.seatIds);
    if (!spots) throw new ReservedSeatProblem('seat-not-reservable');
    // 저절로 풀려 팔릴 좌석이므로 팬에게 보일 표시가 미리 있어야 한다
    if (q.releaseAtMs !== undefined && q.reason === 'OBSTRUCTED_VIEW') await assertViewMarked(this.d.catalog, q.eventId, spots);

    const seats = spots.map((spot) => ({ reservationId: uuidv7(this.d.clock), spot }));
    const { eventId, reason, note, releaseAtMs, actor } = q;
    const placed = await this.d.reservations.place({ eventId, seats, reason, actor, nowMs, ...(note !== undefined ? { note } : {}), ...(releaseAtMs !== undefined ? { releaseAtMs } : {}) });
    if (!placed.ok) throw notReservable(spots, placed.seatIds);
    try {
      await this.#claim(event, seats, actor);
    } catch (err) {
      await this.#giveUp(seats);
      throw err;
    }
    const mine = new Set(seats.map((s) => s.reservationId));
    return (await this.d.reservations.list(eventId)).filter((s) => mine.has(s.reservationId));
  }

  async #claim(event: ReservedSeatEvent, seats: NewReservations['seats'], actor: ReservationActor): Promise<void> {
    const { eventId } = event;
    const storeHeld = await this.#holdInStore(event, seats);
    const held = await this.d.reservations.hold({ eventId, reservationIds: seats.map((s) => s.reservationId), storeHeld, actor, nowMs: this.d.clock.now() });
    if (!held.ok) throw notReservable(seats.map((s) => s.spot), held.seatIds);
  }

  /** 좌석 저장소에서 잡았으면 참. 판매를 열기 전이면 좌석 저장소에 그 회차가 없어 거짓이고, 열 때 한꺼번에 켠다 */
  async #holdInStore(event: ReservedSeatEvent, seats: NewReservations['seats']): Promise<boolean> {
    const { eventId } = event;
    if (!(await this.d.reservations.saleOpened(eventId))) return false;
    const held = await this.d.bits.hold({ eventId, seats: seats.map((s) => holdOf({ ...s, eventId })), keepUntilMs: event.eventStartsAtMs });
    if (held.result === 'CONFLICT') {
      const taken = new Set(held.holdIds);
      throw notReservable(seats.map((s) => s.spot), seats.filter((s) => taken.has(s.reservationId)).map((s) => s.spot.seatId));
    }
    if (held.result === 'EXPIRED') throw new ReservedSeatProblem('reserved-seats-closed');
    if (held.result === 'NOT_READY') throw new ReservedSeatProblem('seat-store-unavailable');
    return true;
  }

  /** 되돌리지 못하면 PLACING이나 맞지 않은 줄로 남고 실행기가 마저 한다. 처음 오류를 가리지 않는다 */
  async #giveUp(seats: NewReservations['seats']): Promise<void> {
    try {
      await this.d.sync.free(await this.d.reservations.abandon({ reservationIds: seats.map((s) => s.reservationId), nowMs: this.d.clock.now() }));
    } catch {
      // 실행기의 stalePlacements가 이어서 되돌린다
    }
  }
}

function notReservable(spots: readonly SeatSpot[], seatIds: readonly string[]): ReservedSeatProblem {
  const blocked = new Set(seatIds);
  return new ReservedSeatProblem('seat-not-reservable', { detail: seatNamesOf(spots.filter((s) => blocked.has(s.seatId)).map((s) => s.label)) });
}
