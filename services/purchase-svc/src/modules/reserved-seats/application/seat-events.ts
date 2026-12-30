// 유보석을 다루기 전에 회차를 확인한다: 그 파트너의 회차인가, 아직 바꿀 수 있는가.
import type { Clock } from '@peaket/platform';
import type { EventOwners } from '../../box-office/index.js';
import type { ReservedSeatCatalog, ReservedSeatStore } from '../domain/ports.js';
import { ReservedSeatProblem } from '../domain/problems.js';
import type { ReservedSeatEvent } from '../domain/reserved-seat.js';

export interface SeatEventsDeps {
  readonly owners: Pick<EventOwners, 'promoterOf'>;
  readonly catalog: Pick<ReservedSeatCatalog, 'event'>;
  readonly reservations: Pick<ReservedSeatStore, 'eventCancelled'>;
  readonly clock: Clock;
}

export class SeatEvents {
  constructor(private readonly d: SeatEventsDeps) {}

  /** 없는 회차와 남의 회차는 같은 not-found다 */
  async owned(eventId: string, tenantId: string): Promise<ReservedSeatEvent> {
    if ((await this.d.owners.promoterOf(eventId)) !== tenantId) throw new ReservedSeatProblem('not-found');
    return this.known(eventId);
  }

  /** @throws ReservedSeatProblem reserved-seats-closed(공연이 시작됐거나 취소됨) */
  async changeable(eventId: string, tenantId: string): Promise<ReservedSeatEvent> {
    const event = await this.owned(eventId, tenantId);
    if (this.d.clock.now() >= event.eventStartsAtMs || (await this.d.reservations.eventCancelled(eventId))) throw new ReservedSeatProblem('reserved-seats-closed');
    return event;
  }

  /** @throws ReservedSeatProblem seat-store-unavailable(좌석맵이 확정되지 않았거나 읽지 못함) */
  async known(eventId: string): Promise<ReservedSeatEvent> {
    const event = await this.d.catalog.event(eventId);
    if (!event) throw new ReservedSeatProblem('seat-store-unavailable');
    return event;
  }
}
