// 매표소가 잡고 푸는 좌석의 좌석 Redis 구현(ADR-0648, 계약은 walkup-hold-lua.ts). 온라인 홀드와 같은 키를 쓰므로 inventory 안에 둔다.
import { type HotRedis, redisScript } from '@peaket/platform';
import { KEY_PART, type SeatRef } from '../domain/hold.js';
import type { WalkupSeatHold, WalkupSeatHoldResult, WalkupSeats } from '../domain/ports.js';
import { guard, seatKeys } from './redis-seat-store.js';
import { WALKUP_HOLD_LUA, WALKUP_RELEASE_LUA } from './walkup-hold-lua.js';

const HOLD = redisScript(WALKUP_HOLD_LUA);
const RELEASE = redisScript(WALKUP_RELEASE_LUA);

const text = (v: unknown): string => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v));
const seatArgs = (seats: readonly SeatRef[]): string[] => seats.flatMap((s) => [String(s.index), String(s.sectionIndex), String(s.seatOffset)]);

export class RedisWalkupSeats implements WalkupSeats {
  constructor(private readonly redis: HotRedis) {}

  async hold(q: WalkupSeatHold): Promise<WalkupSeatHoldResult> {
    assertKeyParts(q.eventId, q.saleId);
    const e = q.eventId;
    const keys = [seatKeys.bitmap(e), seatKeys.epoch(e), seatKeys.ctl(e), seatKeys.secver(e), seatKeys.fence(e), ...q.seats.map((s) => seatKeys.hold(e, s.index))];
    const args = [q.saleId, q.sellerAccountId, String(q.keepUntilMs), String(q.expiresAtMs), seatKeys.section(e, ''), ...seatArgs(q.seats)];
    const r = (await guard(this.redis.evalScript(HOLD, keys, args))) as unknown[];
    const kind = text(r[0]);
    if (kind === 'OK' || kind === 'NOT_READY' || kind === 'EXPIRED' || kind === 'PAUSED' || kind === 'CONFLICT') return kind;
    throw new Error(`매표소 홀드 Lua가 모르는 값을 돌려줬다: ${kind}`);
  }

  async release(q: { eventId: string; saleId: string; seats: readonly SeatRef[]; hadSaleRows: boolean }): Promise<void> {
    assertKeyParts(q.eventId, q.saleId);
    const e = q.eventId;
    const keys = [seatKeys.bitmap(e), seatKeys.epoch(e), seatKeys.secver(e), ...q.seats.map((s) => seatKeys.hold(e, s.index))];
    // 세대 키가 없으면(다시 만들기 중이거나 공연이 시작돼 키가 사라짐) 풀 비트가 없다. 다시 만들기는 DB의 활성 판매만 되살린다
    await guard(this.redis.evalScript(RELEASE, keys, [q.saleId, seatKeys.section(e, ''), q.hadSaleRows ? '1' : '0', ...seatArgs(q.seats)]));
  }

  async onlineHolds(eventId: string): Promise<number> {
    assertKeyParts(eventId);
    // 결제 장애로 시간이 멈춘 홀드(paused)는 시간이 지나도 끝나지 않으므로 함께 센다
    const [held, paused] = await Promise.all([guard(this.redis.sendCommand(['ZCARD', seatKeys.expiry(eventId)])), guard(this.redis.sendCommand(['ZCARD', seatKeys.paused(eventId)]))]);
    return Number(text(held)) + Number(text(paused));
  }
}

function assertKeyParts(...parts: string[]): void {
  for (const p of parts) if (!KEY_PART.test(p)) throw new RangeError('키 조각 모양이 아니다');
}
