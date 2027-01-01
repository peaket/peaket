// 파트너가 보는 유보석과 좌석 고르기(SCR-075, docs/features/reserved-seats.md §3.4·§8).
import { invitationLimitOf } from '../domain/invitation.js';
import type { InvitationStore, ReservedSeatCatalog, ReservedSeatStore, SeatState } from '../domain/ports.js';
import { ReservedSeatProblem } from '../domain/problems.js';
import { type ReservedSeat, type ReservedSeatEvent, type SeatSpot, type TierSeats, tierSharesOf, type TierShare } from '../domain/reserved-seat.js';
import type { SeatEvents } from './seat-events.js';

export interface BoardView {
  readonly event: ReservedSeatEvent;
  readonly seats: readonly ReservedSeat[];
  /** 좌석맵에 '시야 제한'이 없는 유보석의 좌석 ID */
  readonly unmarkedViewSeatIds: ReadonlySet<string>;
  readonly tiers: readonly TierShare[];
  readonly sections: readonly { readonly sectionId: string; readonly name: string }[];
  readonly invitationCount: number;
  readonly invitationLimit: number;
}

export const sellableSeatsOf = (tiers: readonly TierSeats[]): number => tiers.reduce((sum, t) => sum + t.totalSeats, 0);

export class ReservedSeatBoard {
  constructor(private readonly d: { readonly events: SeatEvents; readonly reservations: ReservedSeatStore; readonly invitations: Pick<InvitationStore, 'activeCount'>; readonly catalog: ReservedSeatCatalog }) {}

  async view(eventId: string, tenantId: string): Promise<BoardView> {
    const event = await this.d.events.owned(eventId, tenantId);
    const [seats, tiers, sections, invitationCount] = await Promise.all([this.d.reservations.list(eventId), this.d.catalog.tiers(eventId), this.d.catalog.sections(eventId), this.d.invitations.activeCount(eventId)]);
    const unmarkedViewSeatIds = await this.d.catalog.unmarkedViewSeatIds(eventId, seats.map((s) => s.spot.seatId));
    return { event, seats, unmarkedViewSeatIds, tiers: tierSharesOf(tiers, seats), sections, invitationCount, invitationLimit: invitationLimitOf(sellableSeatsOf(tiers)) };
  }

  /** 구역의 좌석과 지금 상태. 보여 주기용이고 유보할 때 다시 본다 */
  async sectionSeats(eventId: string, tenantId: string, sectionId: string): Promise<{ spot: SeatSpot; state: SeatState }[]> {
    await this.d.events.owned(eventId, tenantId);
    const spots = await this.d.catalog.sectionSpots(eventId, sectionId);
    const [reserved, taken] = await Promise.all([this.d.reservations.list(eventId), this.#taken(eventId, spots)]);
    const reservedIds = new Set(reserved.map((s) => s.spot.seatId));
    return spots.map((spot) => ({ spot, state: reservedIds.has(spot.seatId) ? 'RESERVED' : taken.has(spot.seatId) ? 'TAKEN' : 'FREE' }));
  }

  async #taken(eventId: string, spots: readonly SeatSpot[]): Promise<ReadonlySet<string>> {
    if (!(await this.d.reservations.saleOpened(eventId))) return new Set();
    const taken = await this.d.catalog.takenSeatIds(eventId, spots);
    if (!taken) throw new ReservedSeatProblem('seat-store-unavailable');
    return taken;
  }
}
