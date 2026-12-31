// 추가 오픈 앞의 입장 멈춤을 실제 Valkey에서 끝까지 본다(ADR-0707, XO-T6). core-svc가 쓰는 일정 사본, 리더, queue-svc의 진입과 입장 확정을 진짜로 잇는다.
// Lua는 서버 시각을 쓰므로 추가 오픈을 몇 초 뒤로 두고 정각이 지나기를 기다린다. 규칙의 경계는 test/extra-open-hold.test.ts가 본다.
import { createHotRedis, type HotRedis, systemClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { AdmissionLeader, RedisLeaderStore, leaderKeys } from '../src/modules/leader/index.js';
import { QueueSaleConfigStore } from '../../core-svc/src/modules/catalog/adapters/queue-sale-config-store.js';
import type { EventSaleConfig } from '../../core-svc/src/modules/catalog/domain/event-sale-config.js';
import { RedisAdmissionStore } from '../../queue-svc/src/modules/admission/adapters/redis-admission-store.js';
import { RedisEntryStore } from '../../queue-svc/src/modules/entry/adapters/redis-entry-store.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

const MIN = 60_000;
const DAY = 86_400_000;
let valkey: ValkeyContainer;
let redis: HotRedis;
let configs: QueueSaleConfigStore;

beforeAll(async () => {
  valkey = await startValkey();
  redis = await createHotRedis({ url: valkey.url });
  configs = new QueueSaleConfigStore(redis);
}, 120_000);
afterAll(async () => {
  await redis?.close();
  valkey?.stop();
});

let n = 0;
/** 한 시간 전에 오픈한 회차. 대기열에는 묶음 구간을 이미 지난 사람이 500명 서 있다 */
async function queuedEvent(): Promise<{ eventId: string; put(rev: number, extraOpenAtMs?: number, holdMs?: number): Promise<void> }> {
  const eventId = `evt-extra-${process.pid}-${Date.now().toString(36)}-${n++}`;
  const now = Date.now();
  const base = { eventId, opensAtMs: now - 60 * MIN, startsAtMs: now + 10 * DAY, saleEndsAtMs: now + 9 * DAY, lobbyMinutes: 10, lobbyShuffle: false, openBatch: true, salePolicy: [], eligGates: [], eligLists: [] };
  const put = (rev: number, extraOpenAtMs?: number, holdMs = 45 * MIN) =>
    configs.put([{ ...base, rev, ...(extraOpenAtMs === undefined ? {} : { extraOpenAtMs, extraOpenHoldFromMs: extraOpenAtMs - holdMs }) } as unknown as EventSaleConfig], [{ eventId, startsAtMs: base.startsAtMs }]);
  await redis.command(['SET', leaderKeys.seq(eventId), '500'], { key: leaderKeys.seq(eventId) });
  // 처음 오픈의 묶음은 이미 게시됐다
  await redis.command(['HSET', leaderKeys.batchDone(eventId), '1', '1:0:1', 'pub:1', String(now - 50 * MIN), 'root:1', 'r'], { key: leaderKeys.batchDone(eventId) });
  return { eventId, put };
}
const leader = () => new AdmissionLeader(new RedisLeaderStore(redis), { run: async () => ({ status: 'PUBLISHED' }) }, { generation: () => 1 }, systemClock);
const serving = async (eventId: string) => Number((await redis.command(['GET', leaderKeys.serving(eventId)], { key: leaderKeys.serving(eventId) })) ?? 0);
const confirm = (eventId: string, seq: number) =>
  new RedisAdmissionStore(redis).admit({ eventId, seq, ticketHash: seq.toString(16).padStart(64, '0'), freshJti: `jti-${eventId}-${seq}`, skipped: false, keepUntilMs: Date.now() + DAY, soonExpireAtMs: Date.now() + DAY });
const enter = (eventId: string) => new RedisEntryStore(redis).number({ eventId, expireAtMs: Date.now() + DAY, eligible: true });

describe('추가 오픈 앞의 입장 멈춤(Valkey)', () => {
  test('XO-T6 ⑥ 멈춘 동안 차례가 그대로이고 이미 불린 사람도 들어가지 못하며 새 사람은 줄을 선다. 정각이 지나면 불린 사람부터 들어간다', async () => {
    const { eventId, put } = await queuedEvent();
    await put(1);
    const l = leader();
    await l.tick();
    const called = await serving(eventId);
    expect(called).toBeGreaterThan(0);

    const opensAt = Date.now() + 9_000;
    await put(2, opensAt);
    // 리더가 새 일정 사본을 읽을 때까지 돈다
    await vi.waitFor(async () => {
      await l.tick();
      expect(await redis.command(['HGET', leaderKeys.ctl(eventId), 'targetNow'], { key: leaderKeys.ctl(eventId) })).toBe('0');
    }, { timeout: 6_000, interval: 200 });
    const held = await serving(eventId);
    for (let i = 0; i < 5; i += 1) await l.tick();
    expect(Date.now(), '멈춘 구간 안에서 봐야 한다').toBeLessThan(opensAt);
    expect(await serving(eventId)).toBe(held);
    expect(await confirm(eventId, 1)).toMatchObject({ kind: 'SOON' });
    expect(await enter(eventId)).toMatchObject({ kind: 'NUMBERED', seq: 501 });

    await vi.waitFor(async () => {
      await l.tick();
      expect(await serving(eventId)).toBeGreaterThan(held);
    }, { timeout: 15_000, interval: 200 });
    expect(Date.now()).toBeGreaterThanOrEqual(opensAt);
    expect(await confirm(eventId, 1)).toMatchObject({ kind: 'ADMITTED', firstSlot: true });
  }, 60_000);

  test('XO-T6 ⑦ 멈춘 동안 취소가 대기열에 닿으면 다시 들어가고, 늦게 온 앞 판의 등록은 되살리지 못한다', async () => {
    const { eventId, put } = await queuedEvent();
    const l = leader();
    const opensAt = Date.now() + 30 * MIN;
    await put(1, opensAt);
    for (let i = 0; i < 3; i += 1) await l.tick();
    expect(await serving(eventId)).toBe(0);
    await put(3);
    await put(2, opensAt);
    await vi.waitFor(async () => {
      await l.tick();
      expect(await serving(eventId)).toBeGreaterThan(0);
    }, { timeout: 15_000, interval: 200 });
  }, 60_000);
});
