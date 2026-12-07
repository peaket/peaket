// Docker 통합: 실제 Valkey 8.1에서 B-T12 재평가 대기 격리를 돈다(F-04-21-consume, 계획 §4.3·§6.3).
// 2026-12-07 합치기 게이트(MQ-01)에서 처음 실제로 돌려 시험 조립 결함(점수 시각·ZRANGE 응답 읽기)을 고쳤다.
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

/** Valkey 서버 시각(ms). 격리 Lua가 Redis TIME으로 10분 칸을 세므로(docs/data.md `q:{event:E}:reassess`) 시드 점수도 같은 시계로 쓴다 */
async function serverNowMs(key: string): Promise<number> {
  const t = (await cmd(key, ['TIME'])) as unknown[];
  return Number(String(t[0])) * 1000 + Math.floor(Number(String(t[1])) / 1000);
}

/** RESP2 평평한 배열 [m, s, m, s]와 RESP3 짝 배열 [[m, s], …]을 모두 (멤버 → 점수)로 읽는다 */
function zsetOf(raw: unknown): Map<string, number> {
  const out = new Map<string, number>();
  if (!Array.isArray(raw)) return out;
  if (raw.every((e) => Array.isArray(e))) {
    for (const [m, sc] of raw as unknown[][]) out.set(String(m), Number(sc));
    return out;
  }
  for (let i = 0; i + 1 < raw.length; i += 2) out.set(String(raw[i]), Number(raw[i + 1]));
  return out;
}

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
    // 시드(ZADD)부터 격리 Lua의 TIME까지 몇 ms가 흐른다. 칸 안 사례는 이만큼 여유를 둔다(경계 정확값은 메모리 세계가 본다)
    timeSlackMs: 5_000,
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
        // 호스트 시계와 컨테이너 시계는 수백 ms 어긋날 수 있다. 점수는 Lua와 같은 Redis TIME 기준으로 쓴다(MQ-01)
        const at = (await serverNowMs(reassessKey(i.eventId))) - r.ageMs;
        await cmd(reassessKey(i.eventId), ['ZADD', reassessKey(i.eventId), String(at), r.eventKey]);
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
      // RESP3는 WITHSCORES를 [멤버, 점수] 짝 배열로 준다. 평평하다고 보면 50개가 25개로 읽혔다(MQ-01)
      return zsetOf(await cmd(reassessKey(eventId), ['ZRANGE', reassessKey(eventId), '0', '-1', 'WITHSCORES']));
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
  // 공연 시작을 지금 + 5일로 둔다. cfg 없음 기본값(지금 + 2일, 계획 §4.3 7)과 두 수명이 모두 달라 cfg를 읽지 못하면 둘 다 드러난다(MQ-01)
  const startsAtMs = Date.now() + 5 * 86_400_000;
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
  const verifyTtl = await pttl(keys.verify(eventId));
  expect(verifyTtl, 'verify 수명 = 판매 종료(cfg.startsAtMs − 24시간, docs/data.md q:{event:E}:verify)').toBeGreaterThan(4 * 86_400_000 - 5_000);
  expect(verifyTtl, 'verify 수명 = 판매 종료(cfg.startsAtMs − 24시간, docs/data.md q:{event:E}:verify)').toBeLessThanOrEqual(4 * 86_400_000 + 5_000);
  const removedTtl = await pttl(keys.removed(eventId));
  expect(removedTtl, 'removed 수명 = 판매 종료 + 1일(cfg.startsAtMs)').toBeGreaterThan(5 * 86_400_000 - 5_000);
  expect(removedTtl, 'removed 수명 = 판매 종료 + 1일(cfg.startsAtMs)').toBeLessThanOrEqual(5 * 86_400_000 + 5_000);
});
