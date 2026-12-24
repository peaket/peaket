// 다시 줄 서기 사례(test/rejoin-cases.ts)를 실제 Valkey 8.1의 진입 Lua와 입장 확정 Lua로 돈다. 두 모듈이 같은 q:dup 키를 쓴다.
import { createHotRedis, type HotRedis, systemClock } from '@peaket/platform';
import { afterAll, beforeAll } from 'vitest';
import { admissionKeys as k, RedisAdmissionStore } from '../src/modules/admission/adapters/redis-admission-store.js';
import { keys, RedisEntryStore } from '../src/modules/entry/adapters/redis-entry-store.js';
import { RedisEventSchedules } from '../src/modules/entry/adapters/redis-event-schedules.js';
import type { EventSchedule } from '../src/modules/entry/domain/queue.js';
import { rejoinCases } from '../test/rejoin-cases.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

let valkey: ValkeyContainer;
let redis: HotRedis;

beforeAll(async () => {
  valkey = await startValkey();
  redis = await createHotRedis({ url: valkey.url });
});

afterAll(async () => {
  await redis?.close();
  valkey?.stop();
});

const cmd = (key: string, args: string[]) => redis.command(args, { key });

async function writeSchedule(eventId: string, s: EventSchedule): Promise<void> {
  const key = k.cfg(eventId);
  await cmd(key, ['HSET', key, 'opensAtMs', String(s.opensAtMs), 'startsAtMs', String(s.startsAtMs), 'lobbyShuffle', s.lobbyShuffle ? '1' : '0', 'openBatch', s.openBatch ? '1' : '0', 'rev', '1']);
}

rejoinCases('Valkey Lua', async () => ({
  entry: new RedisEntryStore(redis),
  admission: new RedisAdmissionStore(redis),
  // 사례가 일정을 바꾸면 바로 보이게 부를 때마다 새로 읽는다(운영은 짧게 캐시한다)
  schedules: { get: (eventId: string) => new RedisEventSchedules(redis, systemClock).get(eventId), set: writeSchedule },
  clock: systemClock,
  setServing: async (e, serving, at) => {
    await cmd(k.serving(e), ['SET', k.serving(e), String(serving)]);
    await cmd(k.servingLog(e), ['ZADD', k.servingLog(e), String(serving), String(Math.floor(at / 1000))]);
  },
  dup: async (p, e) => ((await cmd(k.dup(p, e), ['GET', k.dup(p, e)])) as string | null) ?? null,
  setDup: async (p, e, v) => void (await cmd(k.dup(p, e), ['SET', k.dup(p, e), v])),
  counter: async (e) => Number((await cmd(keys.seq(e), ['GET', keys.seq(e)])) ?? 0),
  publishLobby: async (e, size, hash, seq) => {
    await cmd(k.lobbyMembers(e), ['SADD', k.lobbyMembers(e), hash, ...Array.from({ length: size - 1 }, (_, i) => `m${i}`)]);
    await cmd(k.batchDone(e), ['HSET', k.batchDone(e), 'pub:lobby', String(Date.now())]);
    await cmd(k.lobbyResult(hash), ['SET', k.lobbyResult(hash), `${seq}:1`, 'PX', '600000']);
  },
}));
