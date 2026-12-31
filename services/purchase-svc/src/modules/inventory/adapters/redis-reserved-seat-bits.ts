// 유보석을 켜고 끄는 좌석 Redis 구현(ADR-0710, 계약은 reserved-hold-lua.ts).
import { type HotRedis, redisScript } from '@peaket/platform';
import { KEY_PART } from '../domain/hold.js';
import { RESERVED_SEATS_MAX, type ReservedSeatBits, type ReservedSeatHold, type ReservedSeatHoldResult } from '../domain/ports.js';
import { guard, seatKeys } from './redis-seat-store.js';
import { RESERVED_HOLD_LUA, RESERVED_RELEASE_LUA } from './reserved-hold-lua.js';

const HOLD = redisScript(RESERVED_HOLD_LUA);
const RELEASE = redisScript(RESERVED_RELEASE_LUA);

const text = (v: unknown): string => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v));
const seatArgs = ({ holdId, seat }: ReservedSeatHold): string[] => [holdId, String(seat.index), String(seat.sectionIndex), String(seat.seatOffset)];

export class RedisReservedSeatBits implements ReservedSeatBits {
  constructor(private readonly redis: HotRedis) {}

  async hold(q: { eventId: string; seats: readonly ReservedSeatHold[]; keepUntilMs: number }): Promise<ReservedSeatHoldResult> {
    assertSeats(q);
    const e = q.eventId;
    const keys = [seatKeys.bitmap(e), seatKeys.epoch(e), seatKeys.secver(e), seatKeys.fence(e), ...q.seats.map((s) => seatKeys.hold(e, s.seat.index))];
    const [result, ...holdIds] = ((await guard(this.redis.evalScript(HOLD, keys, [String(q.keepUntilMs), seatKeys.section(e, ''), ...q.seats.flatMap(seatArgs)]))) as unknown[]).map(text);
    if (result === 'CONFLICT') return { result, holdIds };
    if (result === 'OK' || result === 'EXPIRED' || result === 'NOT_READY') return { result };
    throw new Error(`유보석 Lua가 모르는 값을 돌려줬다: ${result}`);
  }

  async release(q: Parameters<ReservedSeatBits['release']>[0]): Promise<'OK' | 'NOT_READY'> {
    assertSeats(q);
    const e = q.eventId;
    const keys = [seatKeys.bitmap(e), seatKeys.epoch(e), seatKeys.secver(e), ...q.seats.map((s) => seatKeys.hold(e, s.seat.index))];
    const [result] = (await guard(this.redis.evalScript(RELEASE, keys, [seatKeys.section(e, ''), ...q.seats.flatMap((s) => [...seatArgs(s), q.unsoldHoldIds?.has(s.holdId) ? '1' : '0'])]))) as unknown[];
    return text(result) === 'NOT_READY' ? 'NOT_READY' : 'OK';
  }
}

function assertSeats({ eventId, seats }: { eventId: string; seats: readonly ReservedSeatHold[] }): void {
  if (seats.length < 1 || seats.length > RESERVED_SEATS_MAX) throw new RangeError(`유보석은 한 번에 1~${RESERVED_SEATS_MAX}석이다: ${seats.length}석`);
  for (const part of [eventId, ...seats.map((s) => s.holdId)]) if (!KEY_PART.test(part)) throw new RangeError('키 조각 모양이 아니다');
}
