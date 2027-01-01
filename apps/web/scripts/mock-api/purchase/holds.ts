// 좌석 홀드 규칙(seat-hold, ADR-0254). HTTP도 MSW도 모른다
import { randomUUID } from 'node:crypto';
import { isRestrictedView } from '../fixtures/seatmap.mjs';
import { reject } from '../shared/rejection.ts';

const HOLD_MS = 7 * 60_000;
const EXTENSION_MS = 3 * 60_000;
/** 방금 놓은 좌석은 이만큼 다시 잡지 못한다 */
const REHOLD_MS = 30_000;

type Seat = { seatId: string; label: string; tierId: string; price: number; restrictedView?: boolean };
export type Hold = { holdId: string; seatIds: string[]; expiresAt: string; extendable: boolean; fencingToken: number; seats: Seat[]; totalAmount: number; assignResult?: 'FIRST' };
export type PriceOf = (eventId: string, tierId: string) => number;

export function createHolds({ now, priceOf }: { now: () => number; priceOf: PriceOf }) {
  const holds = new Map<string, Hold & { eventId: string }>();
  /** 방금 놓은 좌석 → 다시 잡을 수 있는 시각 */
  const reholdableAt = new Map<string, number>();

  const held = (holdId: string) => holds.get(holdId) ?? reject('hold-not-found');
  const release = (seatIds: string[]) => {
    for (const seatId of seatIds) reholdableAt.set(seatId, now() + REHOLD_MS);
  };
  function assertReholdable(seatIds: string[]) {
    const recent = seatIds.filter((seatId) => (reholdableAt.get(seatId) ?? 0) > now());
    if (recent.length > 0) reject('seat-recently-released', { recentlyReleasedSeats: recent, reholdAvailableAt: new Date(Math.max(...recent.map((seatId) => reholdableAt.get(seatId)!))).toISOString() });
  }
  const priced = (eventId: string, seatIds: string[]) => {
    const seats = seatIds.map((seatId) => seatOf(seatId, eventId, priceOf));
    return { seatIds, seats, totalAmount: seats.reduce((sum, seat) => sum + seat.price, 0) };
  };
  const view = ({ eventId: _eventId, ...hold }: Hold & { eventId: string }): Hold => hold;

  return {
    eventIdOf: (holdId: string) => holds.get(holdId)?.eventId,

    /** 살아 있는 홀드. frozen(결제 일시 정지로 멈춘 홀드)이면 시간이 지나도 살아 있다 */
    read(holdId: string, { frozen }: { frozen: boolean }): Hold {
      const hold = held(holdId);
      return frozen || Date.parse(hold.expiresAt) > now() ? view(hold) : reject('hold-not-found');
    },

    create(eventId: string, seatIds: string[], { assigned }: { assigned: boolean }): Hold {
      assertReholdable(seatIds);
      const hold = { holdId: randomUUID(), eventId, expiresAt: new Date(now() + HOLD_MS).toISOString(), extendable: true, fencingToken: 1, ...priced(eventId, seatIds), ...(assigned ? { assignResult: 'FIRST' as const } : {}) };
      holds.set(hold.holdId, hold);
      return view(hold);
    },

    /** 한 번만 늘릴 수 있다 */
    extend(holdId: string): Hold {
      const hold = held(holdId);
      if (!hold.extendable) reject('hold-already-extended');
      hold.expiresAt = new Date(Date.parse(hold.expiresAt) + EXTENSION_MS).toISOString();
      hold.extendable = false;
      return view(hold);
    },

    /** 좌석을 바꾼다. 남은 좌석이 없으면 홀드를 놓고 undefined */
    changeSeats(holdId: string, { add, remove }: { add: string[]; remove: string[] }): Hold | undefined {
      const hold = held(holdId);
      assertReholdable(add.filter((seatId) => !hold.seatIds.includes(seatId)));
      const seatIds = [...new Set([...hold.seatIds.filter((seatId) => !remove.includes(seatId)), ...add])].sort();
      release(remove);
      if (seatIds.length === 0) {
        holds.delete(holdId);
        return undefined;
      }
      Object.assign(hold, priced(hold.eventId, seatIds), { fencingToken: hold.fencingToken + 1 });
      return view(hold);
    },

    release(holdId: string) {
      release(held(holdId).seatIds);
      holds.delete(holdId);
    },
  };
}

/** 좌석 ID 'A-1-3' → 구역·열·번호와 등급·값 */
function seatOf(seatId: string, eventId: string, priceOf: PriceOf): Seat {
  const [section = '', row, number] = seatId.split('-');
  const tierId = section === 'B' ? 'tier-r' : section === 'D' || section === 'F' ? 'tier-a' : 'tier-s';
  return { seatId, label: `${section}구역 ${row}열 ${number}번`, tierId, price: priceOf(eventId, tierId), ...(isRestrictedView(Number(row), Number(number)) ? { restrictedView: true } : {}) };
}
