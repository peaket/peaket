// '시야 제한'으로 유보한 좌석은 좌석맵에도 그렇게 적혀 있어야 푼다(ADR-0720). 적지 않고 풀면 팬이 모르고 산다.
import type { ReservedSeatCatalog, ReservedSeatStore } from '../domain/ports.js';
import { ReservedSeatProblem } from '../domain/problems.js';
import { type ReservedSeat, seatNamesOf, type SeatSpot } from '../domain/reserved-seat.js';

type Marks = Pick<ReservedSeatCatalog, 'unmarkedViewSeatIds'>;

/** @throws ReservedSeatProblem restricted-view-not-marked(어느 좌석인지 detail에 적는다) */
export async function assertViewMarked(catalog: Marks, eventId: string, spots: readonly SeatSpot[]): Promise<void> {
  if (spots.length === 0) return;
  const unmarked = await catalog.unmarkedViewSeatIds(eventId, spots.map((s) => s.seatId));
  if (unmarked.size > 0) throw new ReservedSeatProblem('restricted-view-not-marked', { detail: seatNamesOf(spots.filter((s) => unmarked.has(s.seatId)).map((s) => s.label)) });
}

/** 시야 제한으로 유보했는데 좌석맵에 적지 않은 좌석. matches로 볼 좌석을 좁힌다 */
export async function unmarkedViewReservations(d: { readonly reservations: Pick<ReservedSeatStore, 'list'>; readonly catalog: Marks }, eventId: string, matches: (seat: ReservedSeat) => boolean): Promise<ReservedSeat[]> {
  const seats = (await d.reservations.list(eventId)).filter((s) => s.reason === 'OBSTRUCTED_VIEW' && matches(s));
  if (seats.length === 0) return [];
  const unmarked = await d.catalog.unmarkedViewSeatIds(eventId, seats.map((s) => s.spot.seatId));
  return seats.filter((s) => unmarked.has(s.spot.seatId));
}
