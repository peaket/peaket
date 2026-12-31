// 유보 기록과 좌석 저장소를 맞춘다(ADR-0710 결정 5, docs/features/reserved-seats.md §3.2). purchase DB가 원본이다.
// 맞추지 못하면 줄에 표시를 남겨 두고 실행기가 다시 한다. 그동안 최악은 빈 좌석이 잠깐 팔리지 않는 것이다.
import { type Clock, errorSummary } from '@peaket/platform';
import { RESERVED_SEATS_MAX, type ReservedSeatBits, type ReservedSeatHold } from '../../inventory/index.js';
import type { ReservationSpot, ReservedSeatCatalog, ReservedSeatLogger, ReservedSeatStore } from '../domain/ports.js';

/** 방금 바꾸는 중인 줄을 실행기가 앞지르지 않게 기다리는 시간 [가정] */
const SYNC_GRACE_MS = 10_000;
/** 적기만 하고 끝나지 않은 유보를 되돌리는 시간 [가정]. 요청 하나의 상한보다 길다 */
const PLACEMENT_TIMEOUT_MS = 60_000;
/** 한 틱에 맞추는 좌석 수 [가정] */
const SYNC_BATCH = 1_000;

export interface SyncReservedSeatsDeps {
  readonly reservations: ReservedSeatStore;
  readonly bits: ReservedSeatBits;
  readonly catalog: Pick<ReservedSeatCatalog, 'event'>;
  readonly clock: Clock;
  readonly logger: ReservedSeatLogger;
}

export class SyncReservedSeats {
  constructor(private readonly d: SyncReservedSeatsDeps) {}

  /** 풀거나 되돌린 좌석을 좌석 저장소에서도 끈다. 실패해도 던지지 않는다 */
  async free(seats: readonly ReservationSpot[]): Promise<void> {
    for (const [eventId, group] of byEvent(seats)) for (const chunk of chunksOf(group)) await this.#settle(eventId, chunk, () => this.#freeChunk(eventId, chunk));
  }

  /** 판매를 여는 순간, 그 전에 유보한 좌석을 켠다. @throws Error 하나라도 켜지 못함(판매 열기를 다시 하게 한다) */
  async holdBeforeSale(eventId: string): Promise<void> {
    const unsynced = await this.d.reservations.unsynced({ beforeMs: this.d.clock.now() + 1, limit: Number.MAX_SAFE_INTEGER, eventId });
    for (const chunk of chunksOf(unsynced.filter((s) => s.shouldHold))) {
      if (!(await this.#holdChunk(eventId, chunk))) throw new Error('판매를 열기 전에 유보한 좌석을 좌석 저장소에 켜지 못했다');
    }
  }

  async tick(): Promise<void> {
    const nowMs = this.d.clock.now();
    await this.free(await this.d.reservations.abandon({ reservationIds: await this.d.reservations.stalePlacements(nowMs - PLACEMENT_TIMEOUT_MS, SYNC_BATCH), nowMs }));
    const unsynced = await this.d.reservations.unsynced({ beforeMs: nowMs - SYNC_GRACE_MS, limit: SYNC_BATCH });
    await this.free(unsynced.filter((s) => !s.shouldHold));
    for (const [eventId, group] of byEvent(unsynced.filter((s) => s.shouldHold))) for (const chunk of chunksOf(group)) await this.#settle(eventId, chunk, () => this.#holdChunk(eventId, chunk));
  }

  /** 맞췄으면 참 */
  async #freeChunk(eventId: string, seats: readonly ReservationSpot[]): Promise<boolean> {
    const unsold = await this.d.reservations.unsoldSeatIds(eventId, seats.map((s) => s.spot.seatId));
    const unsoldHoldIds = new Set(seats.filter((s) => unsold.has(s.spot.seatId)).map((s) => s.reservationId));
    if ((await this.d.bits.release({ eventId, seats: seats.map(holdOf), unsoldHoldIds })) === 'OK') return this.#done(seats);
    // 좌석 저장소에 그 회차가 없다. 판매를 열기 전이거나 공연이 시작됐으면 끌 것이 없다. 아니면 다시 만드는 중이라 기다린다
    const gone = !(await this.d.reservations.saleOpened(eventId)) || (await this.#started(eventId));
    return gone && this.#done(seats);
  }

  async #holdChunk(eventId: string, seats: readonly ReservationSpot[]): Promise<boolean> {
    const event = await this.d.catalog.event(eventId);
    if (!event) return false;
    const held = await this.d.bits.hold({ eventId, seats: seats.map(holdOf), keepUntilMs: event.eventStartsAtMs });
    if (held.result === 'OK' || held.result === 'EXPIRED') return this.#done(seats);
    // 팬이 먼저 잡았다. 판매 표가 유보석의 판매를 막으므로 그 홀드가 끝난 뒤 켜진다
    if (held.result === 'CONFLICT') this.d.logger.warn({ kind: 'reserved-seat-sync', eventId, conflicts: held.holdIds.length }, '유보석을 팬이 잡고 있어 좌석 저장소에 켜지 못했다. 다시 한다');
    return false;
  }

  async #settle(eventId: string, seats: readonly ReservationSpot[], sync: () => Promise<boolean>): Promise<void> {
    try {
      if (await sync()) return;
    } catch (err) {
      this.d.logger.warn({ kind: 'reserved-seat-sync', eventId, seats: seats.length, err: errorSummary(err) }, '유보석을 좌석 저장소와 맞추지 못했다. 다시 한다');
    }
    await this.d.reservations.postponeSync(seats.map((s) => s.reservationId), this.d.clock.now());
  }

  async #done(seats: readonly ReservationSpot[]): Promise<true> {
    await this.d.reservations.markSynced(seats.map((s) => s.reservationId));
    return true;
  }

  async #started(eventId: string): Promise<boolean> {
    const event = await this.d.catalog.event(eventId);
    return event !== undefined && this.d.clock.now() >= event.eventStartsAtMs;
  }
}

export const holdOf = ({ reservationId, spot }: ReservationSpot): ReservedSeatHold => ({ holdId: reservationId, seat: spot });

function byEvent<T extends ReservationSpot>(seats: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const seat of seats) groups.set(seat.eventId, [...(groups.get(seat.eventId) ?? []), seat]);
  return groups;
}

function* chunksOf<T>(items: readonly T[]): Generator<T[]> {
  for (let i = 0; i < items.length; i += RESERVED_SEATS_MAX) yield items.slice(i, i + RESERVED_SEATS_MAX);
}

