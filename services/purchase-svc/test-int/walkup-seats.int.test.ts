// 매표소 좌석 저장소의 Lua를 실제 Valkey로 본다(ADR-0648, docs/features/box-office.md §4). 계약은 메모리 구현과 같은 묶음이다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createHotRedis, fakeClock, type HotRedis } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { RedisSeatStore, RedisWalkupSeats, seatKeys } from '../src/modules/inventory/index.js';
import { seatAt, walkupSeatsContract } from '../test/walkup-seats-contract.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

const DAY = 86_400_000;
let valkey: ValkeyContainer | undefined;
let redis: HotRedis;
beforeAll(async () => {
  valkey = await startValkey();
  redis = await createHotRedis({ url: valkey.url });
}, 60_000);
afterAll(async () => {
  await redis?.close();
  valkey?.stop();
});

/** Lua는 Redis TIME으로 견주므로 기준 시각을 서버에서 잡는다 */
async function serverNow(): Promise<number> {
  const t = (await redis.command(['TIME'], {})) as unknown[];
  return Number(t[0]) * 1000 + Math.floor(Number(t[1]) / 1000);
}
const keyed = (key: string, ...command: string[]) => redis.command(command, { key });

async function openStage() {
  const nowMs = await serverNow();
  const eventId = randomUUID();
  const store = new RedisSeatStore(redis, undefined, fakeClock({ now: nowMs }));
  await store.openSale({ eventId, seatCount: 16, keepUntilMs: nowMs + DAY });
  return { nowMs, eventId, store, seats: new RedisWalkupSeats(redis) };
}

describe('매표소 좌석 저장소(Valkey)', () => {
  walkupSeatsContract(async () => {
    const { nowMs, eventId, store, seats } = await openStage();
    return {
      seats,
      eventId,
      nowMs,
      takeOnline: async (index) => void (await store.holdPriority({ eventId, accountId: randomUUID(), grantId: randomUUID(), seat: seatAt(index), expiresAtMs: nowMs + DAY, keepUntilMs: nowMs + DAY })),
      restoreBitOnly: async (index) => void (await keyed(seatKeys.bitmap(eventId), 'SETBIT', seatKeys.bitmap(eventId), String(index), '1')),
      stopSale: async () => void (await keyed(seatKeys.ctl(eventId), 'HSET', seatKeys.ctl(eventId), 'suspended', '1')),
      isTaken: async (index) => Number(await keyed(seatKeys.bitmap(eventId), 'GETBIT', seatKeys.bitmap(eventId), String(index))) === 1,
    };
  });

  test('BX-T3 ⑪ 매표소 홀드는 온라인 만료 인덱스와 사건 Stream에 들지 않고, 좌석 키의 수명을 줄이지 않는다', async () => {
    const { nowMs, eventId, seats } = await openStage();
    const ttlBefore = Number(await keyed(seatKeys.bitmap(eventId), 'PEXPIRETIME', seatKeys.bitmap(eventId)));
    expect(await seats.hold({ eventId, saleId: randomUUID(), sellerAccountId: randomUUID(), seats: [seatAt(1)], expiresAtMs: nowMs + 300_000, keepUntilMs: nowMs + 3_600_000 })).toBe('OK');
    expect(await seats.onlineHolds(eventId)).toBe(0);
    expect(Number(await keyed(seatKeys.stream(eventId), 'EXISTS', seatKeys.stream(eventId)))).toBe(0);
    expect(Number(await keyed(seatKeys.bitmap(eventId), 'PEXPIRETIME', seatKeys.bitmap(eventId)))).toBe(ttlBefore);
    expect(await keyed(seatKeys.hold(eventId, 1), 'HGET', seatKeys.hold(eventId, 1), 'kind')).toBe('WALKUP');
  });

  test('BX-T1 ⑧ 시간이 멈춘 홀드도 남은 팬 홀드로 센다', async () => {
    const { nowMs, eventId, seats } = await openStage();
    await keyed(seatKeys.expiry(eventId), 'ZADD', seatKeys.expiry(eventId), String(nowMs), '1');
    await keyed(seatKeys.paused(eventId), 'ZADD', seatKeys.paused(eventId), String(nowMs), '2');
    expect(await seats.onlineHolds(eventId)).toBe(2);
  });
});
