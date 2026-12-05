// Docker 통합: 실제 Valkey 8.1에서 B-T12 재평가 대기 격리를 돈다(F-04-21-consume, 계획 §4.3·§6.3).
// 이 계획 커밋에서는 실행하지 않는다(게이트에서 Docker 잠금을 잡고 queue-svc 기존 통합 시험과 함께 돈다).
// 필요한 것: Docker 엔진, valkey/valkey:8.1-alpine(단일 노드).
import { createHotRedis, systemClock, type HotRedis } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { keys } from '../src/modules/entry/adapters/redis-entry-store.js';
import { reassessCases, resultOf, type World } from '../test/reassess-cases.js';
import { load, member, need } from '../test/support-load.js';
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

const cmd = (key: string, args: string[], binary = false) => redis.command(args, { key, deadlineMs: 5_000, binary });

interface Store {
  lookup(i: { eventId: string; pid: string }): Promise<unknown>;
  apply(i: unknown): Promise<unknown>;
  compensate(i: unknown): Promise<unknown>;
}

let n = 0;

async function valkeyWorld(): Promise<World> {
  const app = need(await load<Record<string, unknown>>('../src/modules/reassess/application/isolate-waiting.js'), 'isolate-waiting 모듈');
  const adapters = need(await load<Record<string, unknown>>('../src/modules/reassess/adapters/redis-waiting-isolation.js'), 'redis-waiting-isolation 모듈');
  const IsolateWaiting = member<new (store: Store, clock: typeof systemClock) => { run(i: unknown): Promise<unknown> }>(app, 'IsolateWaiting', 'isolate-waiting.ts');
  const RedisWaiting = member<new (redis: HotRedis) => Store>(adapters, 'RedisWaitingIsolation', 'redis-waiting-isolation.ts');

  const base = new RedisWaiting(redis);
  let hook: ((i: { eventId: string; pid: string }) => void | Promise<void>) | undefined;
  let fired = false;
  const store: Store = {
    lookup: async (i) => {
      const out = await base.lookup(i);
      // use case는 apply 뒤에 한 번 더 lookup한다. 첫 lookup에서만 경합을 만든다
      if (!fired) {
        fired = true;
        await hook?.(i);
      }
      return out;
    },
    apply: (i) => base.apply(i),
    compensate: (i) => base.compensate(i),
  };
  const isolate = new IsolateWaiting(store, systemClock);
  const reassessKey = (e: string) => `q:{event:${e}}:reassess`;
  const metaKey = (e: string) => `q:{event:${e}}:reassess_meta`;

  return {
    isolate,
    now: () => Date.now(),
    nextEvent: () => `ev-it-${process.pid}-${Date.now().toString(36)}-${n++}`,
    setAfterLookup(fn) {
      hook = fn;
      fired = false;
    },
    async seed(i) {
      const dup = keys.dup(i.pid, i.eventId);
      const adm = keys.adm(i.pid, i.eventId);
      if (i.dup === null) await cmd(dup, ['DEL', dup]);
      else if (i.dup !== undefined) await cmd(dup, ['SET', dup, i.dup]);
      if (i.adm === null) await cmd(adm, ['DEL', adm]);
      else if (i.adm !== undefined) await cmd(adm, ['SET', adm, i.adm]);
      if (i.seq !== undefined) await cmd(keys.seq(i.eventId), ['SET', keys.seq(i.eventId), String(i.seq)]);
      if (i.serving !== undefined) await cmd(keys.serving(i.eventId), ['SET', keys.serving(i.eventId), String(i.serving)]);
      for (const seq of i.removed ?? []) await cmd(keys.removed(i.eventId), ['SETBIT', keys.removed(i.eventId), String(seq), '1']);
      for (const [h, v] of i.verify ?? []) await cmd(keys.verify(i.eventId), ['HSET', keys.verify(i.eventId), h, v]);
      for (const r of i.reassess ?? []) {
        await cmd(reassessKey(i.eventId), ['ZADD', reassessKey(i.eventId), String(Date.now() - r.ageMs), r.eventKey]);
        await cmd(metaKey(i.eventId), ['HSET', metaKey(i.eventId), r.eventKey, r.meta ?? `0:${'0'.repeat(64)}`]);
      }
    },
    async verify(eventId, fieldHash) {
      const v = await cmd(keys.verify(eventId), ['HGET', keys.verify(eventId), fieldHash]);
      return v === null || v === undefined ? null : String(v);
    },
    async removedBits(eventId) {
      const raw = (await cmd(keys.removed(eventId), ['GET', keys.removed(eventId)], true)) as Buffer | null;
      const out = new Set<number>();
      if (!raw) return out;
      const buf = Buffer.from(raw);
      for (let bit = 0; bit < buf.length * 8; bit += 1) {
        if (((buf[Math.floor(bit / 8)]! >> (7 - (bit % 8))) & 1) === 1) out.add(bit);
      }
      return out;
    },
    async reassess(eventId) {
      const raw = (await cmd(reassessKey(eventId), ['ZRANGE', reassessKey(eventId), '0', '-1', 'WITHSCORES'])) as unknown;
      const flat = Array.isArray(raw) ? raw.map(String) : [];
      const out = new Map<string, number>();
      for (let i = 0; i + 1 < flat.length; i += 2) out.set(flat[i]!, Number(flat[i + 1]));
      return out;
    },
    async meta(eventId) {
      const raw = (await cmd(metaKey(eventId), ['HGETALL', metaKey(eventId)])) as unknown;
      const out = new Map<string, string>();
      if (Array.isArray(raw)) {
        for (let i = 0; i + 1 < raw.length; i += 2) out.set(String(raw[i]), String(raw[i + 1]));
      } else if (raw && typeof raw === 'object') {
        for (const [k, v] of Object.entries(raw as Record<string, unknown>)) out.set(k, String(v));
      }
      return out;
    },
  };
}

reassessCases('Valkey', valkeyWorld);

test('B-T12 Valkey에서 재평가 격리 표시의 수명은 10분 칸 20분이고 verify·removed는 판매 종료 기준이다', async () => {
  const w = await valkeyWorld();
  const eventId = w.nextEvent();
  const startsAtMs = Date.now() + 2 * 86_400_000;
  const cfg = keys.cfg(eventId);
  await cmd(cfg, ['HSET', cfg, 'startsAtMs', String(startsAtMs), 'opensAtMs', String(Date.now() - 1_000), 'lobbyShuffle', '1', 'openBatch', '1', 'rev', '1']);
  await w.seed({ eventId, pid: 'pid-ttl', seq: 200, serving: 0, dup: `1:1:req-ttl:jny-f0421::${'a'.repeat(64)}` });
  const key = '0190f3a1-7c2e-7a00-8000-00000000aaa1';
  expect(resultOf(await w.isolate.run({ eventId, pid: 'pid-ttl', eventKey: key, pattern: 'DEVICE_SHARE' }))).toBe('ISOLATED');

  const pttl = async (keyName: string) => Number(await cmd(keyName, ['PTTL', keyName]));
  const z = await pttl(`q:{event:${eventId}}:reassess`);
  const m = await pttl(`q:{event:${eventId}}:reassess_meta`);
  for (const ttl of [z, m]) {
    expect(ttl).toBeGreaterThan(20 * 60_000 - 5_000);
    expect(ttl).toBeLessThanOrEqual(20 * 60_000 + 5_000);
  }
  // verify 수명 = 판매 종료(공연 시작 - 24시간), removed 수명 = 판매 종료 + 1일
  expect(await pttl(keys.verify(eventId))).toBeGreaterThan(86_400_000 - 5_000);
  expect(await pttl(keys.verify(eventId))).toBeLessThanOrEqual(86_400_000 + 5_000);
  expect(await pttl(keys.removed(eventId))).toBeGreaterThan(2 * 86_400_000 - 5_000);
  expect(await pttl(keys.removed(eventId))).toBeLessThanOrEqual(2 * 86_400_000 + 5_000);
});
