// queue-svc 재평가 대기 격리 단위 시험(F-04-21-consume, OPS-250, 계획 §4·§6.2, B-T12).
// 메모리 저장소로 상한·멱등·대기 중 아님·로비/묶음·사유·교차 슬롯 보정을 돌린다(같은 사례를 Docker 통합이 Valkey로 돈다).
import { fakeClock, type Clock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { load, member, need } from './support-load.js';
import { reassessCases, type World } from './reassess-cases.js';

interface Db {
  readonly dup: Map<string, string>;
  readonly adm: Map<string, string>;
  readonly seq: Map<string, number>;
  readonly serving: Map<string, number>;
  readonly removed: Map<string, Set<number>>;
  readonly verify: Map<string, Map<string, string>>;
  readonly reassess: Map<string, Map<string, number>>;
  readonly reassessMeta: Map<string, Map<string, string>>;
}

interface MemoryStore {
  readonly db: Db;
  afterLookup?: (i: { eventId: string; pid: string }) => void | Promise<void>;
}

interface UseCase {
  run(i: { eventId: string; pid: string; eventKey: string; pattern: 'DEVICE_SHARE' | 'BEHAVIOR_REPLAY' }): Promise<unknown>;
}

const who = (pid: string, eventId: string) => `${pid}|${eventId}`;
const at = <O, K, V>(m: Map<O, Map<K, V>>, outer: O): Map<K, V> => {
  let map = m.get(outer);
  if (!map) m.set(outer, (map = new Map()));
  return map;
};
let n = 0;

async function memoryWorld(): Promise<World> {
  const app = need(await load<Record<string, unknown>>('../src/modules/reassess/application/isolate-waiting.js'), 'isolate-waiting 모듈');
  const adapters = need(await load<Record<string, unknown>>('../src/modules/reassess/adapters/memory-waiting-isolation.js'), 'memory-waiting-isolation 모듈');
  const IsolateWaiting = member<new (store: MemoryStore, clock: Clock) => UseCase>(app, 'IsolateWaiting', 'isolate-waiting.ts');
  const MemoryWaiting = member<new (clock: Clock) => MemoryStore>(adapters, 'MemoryWaitingIsolation', 'memory-waiting-isolation.ts');

  const clock = fakeClock({ now: Date.UTC(2026, 11, 6, 3, 0, 0) });
  const store = new MemoryWaiting(clock);
  const isolate = new IsolateWaiting(store, clock);
  const db = store.db;

  return {
    isolate,
    now: () => clock.now(),
    nextEvent: () => `ev-memory-${process.pid}-${Date.now().toString(36)}-${n++}`,
    setAfterLookup(fn) {
      store.afterLookup = fn;
    },
    async seed(i) {
      const k = who(i.pid, i.eventId);
      if (i.dup === null) db.dup.delete(k);
      else if (i.dup !== undefined) db.dup.set(k, i.dup);
      if (i.adm === null) db.adm.delete(k);
      else if (i.adm !== undefined) db.adm.set(k, i.adm);
      if (i.seq !== undefined) db.seq.set(i.eventId, i.seq);
      if (i.serving !== undefined) db.serving.set(i.eventId, i.serving);
      for (const seq of i.removed ?? []) {
        const set = db.removed.get(i.eventId) ?? new Set<number>();
        set.add(seq);
        db.removed.set(i.eventId, set);
      }
      for (const [h, v] of i.verify ?? []) at(db.verify, i.eventId).set(h, v);
      for (const r of i.reassess ?? []) {
        at(db.reassess, i.eventId).set(r.eventKey, clock.now() - r.ageMs);
        at(db.reassessMeta, i.eventId).set(r.eventKey, r.meta ?? `0:${'0'.repeat(64)}`);
      }
    },
    async verify(eventId, fieldHash) {
      return db.verify.get(eventId)?.get(fieldHash) ?? null;
    },
    async removedBits(eventId) {
      return new Set(db.removed.get(eventId) ?? []);
    },
    async reassess(eventId) {
      return new Map(db.reassess.get(eventId) ?? []);
    },
    async meta(eventId) {
      return new Map(db.reassessMeta.get(eventId) ?? []);
    },
  };
}

reassessCases('메모리', memoryWorld);

describe('B-T12 재평가 격리 규칙 값', () => {
  test('B-T12 capOf는 floor(대기 인원 × 5 / 1000)이고 199·200·201 경계와 1만 경계가 맞다', async () => {
    const domain = need(await load<Record<string, unknown>>('../src/modules/reassess/domain/reassess.js'), 'reassess 도메인 모듈');
    const capOf = member<(waiting: number) => number>(domain, 'capOf', 'reassess.ts');
    expect([199, 200, 201, 9_999, 10_000, 10_001, 0].map(capOf)).toEqual([0, 1, 1, 49, 50, 50, 0]);
  });

  test('B-T12 R1은 RAPID_REQUESTS, R2는 SHARED_PATTERN으로 잇는다', async () => {
    const domain = need(await load<Record<string, unknown>>('../src/modules/reassess/domain/reassess.js'), 'reassess 도메인 모듈');
    const reasonOf = member<(p: string) => string>(domain, 'reasonOfPattern', 'reassess.ts');
    expect(reasonOf('DEVICE_SHARE')).toBe('RAPID_REQUESTS');
    expect(reasonOf('BEHAVIOR_REPLAY')).toBe('SHARED_PATTERN');
  });
});
