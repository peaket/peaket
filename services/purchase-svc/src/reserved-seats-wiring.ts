// 유보석·초대권(ADR-0710~0712) 조립. 회차 주인을 읽는 길과 종이 표 발권은 매표소와 같은 클라이언트를 쓴다. start.ts가 부른다.
import type { Clock, Database, HotRedis, Registry } from '@peaket/platform';
import type { EventOwners, PaperTickets } from './modules/box-office/index.js';
import { type LayoutSeatMap, RedisReservedSeatBits, RedisSaleCounts } from './modules/inventory/index.js';
import { eventStartsAtOf } from './modules/refund/index.js';
import { createReservedSeats, DrizzleInvitationStore, DrizzleReservedSeatStore, LayoutReservedSeatCatalog, PromReservedSeatSignals, type ReservedSeatLogger, type ReservedSeatsParts } from './modules/reserved-seats/index.js';

export interface ReservedSeatsWiring {
  readonly parts: ReservedSeatsParts;
  registerMetrics(registry: Registry): void;
}

export function wireReservedSeats(o: {
  readonly database: Database;
  readonly redis: HotRedis;
  readonly seatMap: LayoutSeatMap;
  readonly owners: EventOwners;
  readonly tickets: PaperTickets;
  readonly clock: Clock;
  readonly logger: ReservedSeatLogger;
}): ReservedSeatsWiring {
  const signals = new PromReservedSeatSignals();
  const parts = createReservedSeats({
    reservations: new DrizzleReservedSeatStore(o),
    invitations: new DrizzleInvitationStore(o),
    bits: new RedisReservedSeatBits(o.redis),
    catalog: new LayoutReservedSeatCatalog({ seatMap: o.seatMap, counts: new RedisSaleCounts(o.redis), startsAtOf: eventStartsAtOf }),
    owners: o.owners,
    tickets: o.tickets,
    signals,
    clock: o.clock,
    logger: o.logger,
  });
  return { parts, registerMetrics: (registry) => void signals.register(registry) };
}
