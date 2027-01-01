// 로비가 받은 번호 수 읽기(F-04-20)의 Valkey 통합 시험. 표시는 실제 진입 Lua가 쓴 것을 읽는다.
import { createHotRedis, type HotRedis } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { RedisEntryStore } from '../src/modules/entry/adapters/redis-entry-store.js';
import { RedisLobbyMarks } from '../src/modules/entry/adapters/redis-lobby-marks.js';
import { newEvent } from '../test/support.js';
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

test('F-04-20 첫 진입이 로비 번호를 정하면 로비 인원을 읽고, 정하기 전에는 null이다', async () => {
  const eventId = newEvent();
  const [s] = (await redis.command(['TIME'], { key: 't' })) as [string];
  const now = Number(s) * 1000;
  const expireAtMs = now + 3_600_000;
  const store = new RedisEntryStore(redis);
  const marks = new RedisLobbyMarks(redis);
  // 로비에 세 명이 들어온 뒤 오픈이 지난 것으로 만든다(참가 Lua는 서버 시각으로 오픈 전만 받는다)
  for (const hash of ['a', 'b', 'c']) {
    expect(await store.addLobbyMember({ eventId, tokenHash: hash.repeat(64), opensAtMs: now + 60_000, lobbyOpensAtMs: now - 60_000, expireAtMs })).toBe('ADDED');
  }
  expect(await marks.numbered(eventId)).toBeNull();

  const first = await store.number({ eventId, expireAtMs, opensAtMs: now - 1_000, lobbyShuffle: true, openBatch: false });
  expect(first).toMatchObject({ kind: 'NUMBERED', seq: 4 });
  expect(await marks.numbered(eventId)).toBe(3);
});
