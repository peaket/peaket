// 유보석·초대권 시험의 무대: 진짜 쓰임새와 규칙에 메모리 저장소와 이웃 서비스 대역(포트를 구현)을 잇는다. 시각은 손으로 옮긴다.
import { fakeClock } from '@peaket/platform';
import { MemoryReservedSeatBits } from '../src/modules/inventory/index.js';
import {
  createReservedSeats,
  type InvitationStaff,
  MemoryInvitationStore,
  MemoryReservedSeatStore,
  MemoryReservedSeatTables,
  type ReservationReason,
  type ReservedSeat,
  type ReservedSeatCatalog,
  type ReservedSeatEvent,
  type ReservedSeatSignals,
  type SeatSpot,
  type TierSeats,
} from '../src/modules/reserved-seats/index.js';
import { ENTRY_OPENS_AT, EVENT, OwnersDouble, PROMOTER, SALE_ENDS_AT, STARTS_AT, TicketDouble } from './box-office-world.js';

export const DAY = 86_400_000;
/** 기본 '지금': 공연 나흘 전(온라인 판매 중) */
export const ON_SALE = STARTS_AT - 4 * DAY;
export const ADMIN = { accountId: '0194f065-0000-7000-8000-00000000a0a1' };
const uuid = (n: number): string => `0194f065-0000-7000-8000-${String(n).padStart(12, '0')}`;
export const spot = (n: number): SeatSpot => ({ seatId: uuid(n), index: n, sectionId: 'S1', sectionIndex: 0, seatOffset: n, tierId: 'R', tierName: 'R석', label: `R구역 1열 ${n}번`, gateZone: '서문' });
export const LEAD: InvitationStaff = { accountId: uuid(9001), deviceId: 'device-1', eventId: EVENT };

/** 좌석 100석(R 한 등급)인 회차의 대역. 비지 않은 좌석은 좌석 저장소 대역에서 읽는다 */
export class CatalogDouble implements ReservedSeatCatalog {
  times: ReservedSeatEvent = { eventId: EVENT, onlineSaleEndsAtMs: SALE_ENDS_AT, entryOpensAtMs: ENTRY_OPENS_AT, eventStartsAtMs: STARTS_AT };
  totalSeats = 100;
  /** 좌석맵에 '시야 제한'을 적은 좌석의 번호 */
  readonly restrictedView = new Set<number>();

  constructor(private readonly bits: MemoryReservedSeatBits) {}

  async event(eventId: string): Promise<ReservedSeatEvent | undefined> {
    return eventId === EVENT ? this.times : undefined;
  }
  async spots(_eventId: string, seatIds: readonly string[]): Promise<SeatSpot[] | undefined> {
    const spots = seatIds.map((id) => spot(Number(id.slice(-12))));
    return spots.every((s) => s.index < this.totalSeats) ? spots : undefined;
  }
  async tiers(): Promise<TierSeats[]> {
    return [{ tierId: 'R', tierName: 'R석', totalSeats: this.totalSeats }];
  }
  async sections(): Promise<{ sectionId: string; name: string }[]> {
    return [{ sectionId: 'S1', name: 'R구역' }];
  }
  async sectionSpots(_eventId: string, sectionId: string): Promise<SeatSpot[]> {
    return sectionId === 'S1' ? Array.from({ length: this.totalSeats }, (_, n) => spot(n)) : [];
  }
  async unmarkedViewSeatIds(_eventId: string, seatIds: readonly string[]): Promise<ReadonlySet<string>> {
    return new Set(seatIds.filter((id) => !this.restrictedView.has(Number(id.slice(-12)))));
  }
  async restrictedViewSeatIds(_eventId: string, seatIds: readonly string[]): Promise<ReadonlySet<string>> {
    return new Set(seatIds.filter((id) => this.restrictedView.has(Number(id.slice(-12)))));
  }
  async takenSeatIds(eventId: string, spots: readonly SeatSpot[]): Promise<ReadonlySet<string> | undefined> {
    if (!this.bits.ready) return undefined;
    return new Set(spots.filter((s) => this.bits.taken.has(`${eventId}/${s.index}`)).map((s) => s.seatId));
  }
}

export class SignalsDouble implements ReservedSeatSignals {
  last: Parameters<ReservedSeatSignals['backlog']>[0] = { unsyncedOldestSeconds: -1, issuingOldestSeconds: -1 };
  backlog(q: Parameters<ReservedSeatSignals['backlog']>[0]): void {
    this.last = q;
  }
}

export function reservedSeatsWorld() {
  const clock = fakeClock({ now: ON_SALE });
  const tables = new MemoryReservedSeatTables();
  tables.opened.add(EVENT);
  const bits = new MemoryReservedSeatBits(() => clock.now());
  const catalog = new CatalogDouble(bits);
  const owners = new OwnersDouble();
  const tickets = new TicketDouble();
  const signals = new SignalsDouble();
  const errors: object[] = [];
  const reservations = new MemoryReservedSeatStore(tables);
  const invitations = new MemoryInvitationStore(tables);
  const parts = createReservedSeats({ reservations, invitations, bits, catalog, owners, tickets, signals, clock, logger: { info: () => undefined, warn: () => undefined, error: (obj) => void errors.push(obj) } });

  const reserve = (numbers: readonly number[], q: { reason?: ReservationReason; releaseAtMs?: number } = {}): Promise<ReservedSeat[]> =>
    parts.reserve.run({ eventId: EVENT, tenantId: PROMOTER, actor: ADMIN, seatIds: numbers.map((n) => spot(n).seatId), reason: q.reason ?? 'GUEST', ...(q.releaseAtMs !== undefined ? { releaseAtMs: q.releaseAtMs } : {}) });
  return {
    clock,
    tables,
    bits,
    catalog,
    owners,
    tickets,
    signals,
    errors,
    reservations,
    parts,
    reserve,
    release: (seats: readonly ReservedSeat[]) => parts.manage.release({ eventId: EVENT, tenantId: PROMOTER, reservationIds: seats.map((s) => s.reservationId), actor: ADMIN }),
    invite: (seats: readonly ReservedSeat[], name = '홍길동') => parts.invitations.issue({ eventId: EVENT, tenantId: PROMOTER, reservationIds: seats.map((s) => s.reservationId), recipient: { name, phoneLast4: '1234' }, actor: ADMIN }),
    reclaim: (invitationId: string) => parts.invitations.reclaim({ eventId: EVENT, tenantId: PROMOTER, invitationId, actor: ADMIN }),
    /** 팬이 결제하려고 잡은 좌석 */
    fanHolds: (n: number) => void bits.taken.set(`${EVENT}/${n}`, 'fan-hold'),
    /** 원래 공연 시각이 지나 누가 쥐었는지의 기록만 사라진다 */
    loseRecord: (n: number) => void bits.taken.set(`${EVENT}/${n}`, null),
    /** 홀드는 끝났지만 입금을 기다리는 좌석 */
    awaitingDeposit: (n: number) => void tables.sold.add(`${EVENT}/${spot(n).seatId}`),
    isTaken: (n: number): boolean => bits.taken.has(`${EVENT}/${n}`),
    reservedNumbers: async (): Promise<number[]> => (await reservations.list(EVENT)).map((s) => s.spot.index),
    /** 지금 시각을 옮긴다 */
    at: (ms: number) => void clock.advance(ms - clock.now()),
    runner: () => parts.runner.tick(),
    /** 이름 지우기는 720번째 틱마다 한다. 그 차례까지 돌린다 */
    untilPurge: async () => {
      for (let n = 0; n < 720; n += 1) await parts.runner.tick();
    },
  };
}
export type ReservedSeatsWorld = ReturnType<typeof reservedSeatsWorld>;
