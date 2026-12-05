// F-04-21-trust 재평가 창 단위 시험 — R1(기기 공유)·R2(행동 요약 복제)·10분 경계·재읽기·eventKey·지문·키 범위.
// 정본: docs/streaming.md §5.3·§5.4·§5.8, docs/features/bot-defense.md §8·§13(B-T13·B-T19·ST-T13),
//       docs/security/asvs/bot-defense.md 2.4.1·16.3.3·16.3.4.
// 기준 트리에는 services/trust-reassess/src가 없으므로 모든 시험이 '파일이 아직 없다' 단언으로 실패한다.
import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { need, needFn, needValue } from './support.js';

const WINDOW_MS = 600_000;
// 600,000으로 나누어떨어지는 10분 칸 시작(2026-11-23T01:00:00Z)
const T0 = Date.UTC(2026, 10, 23, 1, 0, 0);
const EVENT = '0b8f6f3e-1111-4c2a-9d0e-000000000001';
const TOPIC = 'telemetry.behavior';

type Pattern = 'DEVICE_SHARE' | 'BEHAVIOR_REPLAY';

interface Rule {
  readonly pattern: Pattern;
  readonly threshold: number;
  keyOf(i: { eventId: string; pid: string; deviceRef?: string; features?: unknown }): string | undefined;
}

interface Seed {
  readonly eventId: string;
  readonly pid: string;
  readonly pattern: Pattern;
  readonly evidenceCount: number;
  readonly windowStartMs: number;
  readonly detectedAtMs: number;
}

interface Window {
  offer(i: {
    eventId: string;
    pid: string;
    pattern: Pattern;
    key: string;
    position: { topic: string; partition: number; offset: string };
    receivedAtMs: number;
  }): Promise<readonly Seed[]>;
}

const FEATURES = {
  v: 1,
  windowMs: 60_000,
  pointerMoves: 12,
  pointerEntropy: 2.5,
  inputIntervalMeanMs: 120.123456,
  inputIntervalStdMs: 33.5,
  scrollEvents: 3,
  scrollDistancePx: 100,
} as const;

const OTHER_FEATURES = { ...FEATURES, pointerEntropy: 3.5 } as const;

/** 계획 §2.3의 지문 규칙을 시험에서 독립적으로 다시 만든다(구현을 베끼지 않는다). */
function fingerprintOf(features: Record<string, unknown>): string {
  const fields = ['v', 'windowMs', 'pointerMoves', 'pointerEntropy', 'inputIntervalMeanMs', 'inputIntervalStdMs', 'scrollEvents', 'scrollDistancePx'];
  const canonical = fields.map((k) => `${k}=${typeof features[k] === 'number' ? (features[k] as number).toFixed(4) : 'null'}`).join(';');
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

async function modules() {
  const domain = await need('../src/domain/reassess.js');
  const memory = await need('../src/adapters/memory-reassess-window.js');
  return {
    domain,
    R1: needValue<Rule>(domain, 'R1_DEVICE_SHARE'),
    R2: needValue<Rule>(domain, 'R2_BEHAVIOR_REPLAY'),
    MemoryWindow: needValue<new () => Window>(memory, 'MemoryReassessWindow'),
  };
}

/** 규칙의 keyOf로 키를 만든 뒤 창에 넣는다. 키가 없으면 이 신호는 그 규칙에서 빠진다. */
async function offer(
  w: Window,
  rule: Rule,
  i: { pid: string; at: number; offset: string; deviceRef?: string; features?: unknown; eventId?: string; partition?: number },
): Promise<readonly Seed[]> {
  const eventId = i.eventId ?? EVENT;
  const key = rule.keyOf({
    eventId,
    pid: i.pid,
    ...(i.deviceRef !== undefined ? { deviceRef: i.deviceRef } : {}),
    ...(i.features !== undefined ? { features: i.features } : {}),
  });
  expect(key, `${rule.pattern}의 키를 만들어야 한다`).toBeDefined();
  return w.offer({
    eventId,
    pid: i.pid,
    pattern: rule.pattern,
    key: key!,
    position: { topic: TOPIC, partition: i.partition ?? 0, offset: i.offset },
    receivedAtMs: i.at,
  });
}

describe('F-04-21-trust 재평가 창', () => {
  test('B-T13 ① [ASVS v5.0.0-2.4.1] 한 기기에서 10분 안 pid 6명이면 R1 후보 6건이고 같은 pid는 한 번만 센다', async () => {
    const { R1, MemoryWindow } = await modules();
    expect(R1.threshold).toBe(5);
    const w = new MemoryWindow();

    const before: Seed[] = [];
    for (let i = 1; i <= 4; i += 1) before.push(...(await offer(w, R1, { pid: `pid-${i}`, at: T0, offset: String(i), deviceRef: 'dev-1' })));
    expect(before).toEqual([]);

    // 5명째: 문턱을 넘긴 메시지가 집합 전체(5명)를 낸다.
    const fifth = await offer(w, R1, { pid: 'pid-5', at: T0, offset: '5', deviceRef: 'dev-1' });
    expect(fifth).toHaveLength(5);
    expect(fifth.map((s) => s.pid).sort()).toEqual(['pid-1', 'pid-2', 'pid-3', 'pid-4', 'pid-5']);
    expect(new Set(fifth.map((s) => s.pattern))).toEqual(new Set(['DEVICE_SHARE']));
    expect(new Set(fifth.map((s) => s.eventId))).toEqual(new Set([EVENT]));
    expect(new Set(fifth.map((s) => s.evidenceCount))).toEqual(new Set([5]));
    expect(new Set(fifth.map((s) => s.windowStartMs))).toEqual(new Set([T0]));
    expect(new Set(fifth.map((s) => s.detectedAtMs))).toEqual(new Set([T0]));

    // 같은 pid가 다시 와도 집합은 자라지 않는다.
    expect(await offer(w, R1, { pid: 'pid-5', at: T0 + 1_000, offset: '6', deviceRef: 'dev-1' })).toEqual([]);
    expect(await offer(w, R1, { pid: 'pid-2', at: T0 + 1_000, offset: '7', deviceRef: 'dev-1' })).toEqual([]);

    // 문턱 뒤 새 pid는 그 pid 하나만, evidenceCount는 문턱 값(하한), windowStart는 문턱 때 칸.
    const sixth = await offer(w, R1, { pid: 'pid-6', at: T0 + 2_000, offset: '8', deviceRef: 'dev-1' });
    expect(sixth).toHaveLength(1);
    expect(sixth[0]).toMatchObject({ pid: 'pid-6', pattern: 'DEVICE_SHARE', evidenceCount: 5, windowStartMs: T0, detectedAtMs: T0 + 2_000 });
  });

  test('B-T13 ② [ASVS v5.0.0-2.4.1] R2 지문이 같은 pid 20명이면 후보 20건이고 지문이 다르면 나뉜다', async () => {
    const { R2, MemoryWindow } = await modules();
    expect(R2.threshold).toBe(20);
    const w = new MemoryWindow();

    const before: Seed[] = [];
    for (let i = 1; i <= 19; i += 1) before.push(...(await offer(w, R2, { pid: `pid-${i}`, at: T0, offset: String(i), features: FEATURES })));
    expect(before).toEqual([]);

    const twentieth = await offer(w, R2, { pid: 'pid-20', at: T0, offset: '20', features: FEATURES });
    expect(twentieth).toHaveLength(20);
    expect(new Set(twentieth.map((s) => s.pattern))).toEqual(new Set(['BEHAVIOR_REPLAY']));
    expect(new Set(twentieth.map((s) => s.evidenceCount))).toEqual(new Set([20]));
    expect(new Set(twentieth.map((s) => s.windowStartMs))).toEqual(new Set([T0]));

    // 다른 지문은 다른 키다. 새 창에서 19명은 아직 후보가 없고 20명째에 20건이 난다.
    const w2 = new MemoryWindow();
    for (let i = 1; i <= 19; i += 1) {
      expect(await offer(w2, R2, { pid: `other-${i}`, at: T0, offset: String(i), features: OTHER_FEATURES })).toEqual([]);
    }
    const other = await offer(w2, R2, { pid: 'other-20', at: T0, offset: '20', features: OTHER_FEATURES });
    expect(other).toHaveLength(20);

    const k1 = R2.keyOf({ eventId: EVENT, pid: 'pid-1', features: FEATURES });
    const k2 = R2.keyOf({ eventId: EVENT, pid: 'pid-1', features: OTHER_FEATURES });
    expect(k1).not.toBe(k2);

    // features가 없거나 지문을 만들 수 없으면 R2만 건너뛴다.
    expect(R2.keyOf({ eventId: EVENT, pid: 'pid-1' })).toBeUndefined();
    expect(R2.keyOf({ eventId: EVENT, pid: 'pid-1', features: { v: 1, windowMs: 60_000 } })).toBeUndefined();
    expect(R2.keyOf({ eventId: EVENT, pid: 'pid-1', features: { ...FEATURES, pointerEntropy: 0, inputIntervalStdMs: 0 } })).toBeUndefined();
  });

  test('B-T13 ③ [ASVS v5.0.0-2.4.1] 10분 경계는 599,999ms를 남기고 600,000ms를 지운다', async () => {
    const { R1, MemoryWindow } = await modules();

    // 정확히 600,000ms 전 원소는 지운다(경계 포함). 4명은 사라지고 새 pid 하나만 남아 문턱 미달이다.
    const expired = new MemoryWindow();
    for (let i = 1; i <= 4; i += 1) await offer(expired, R1, { pid: `pid-${i}`, at: T0, offset: String(i), deviceRef: 'dev-1' });
    expect(await offer(expired, R1, { pid: 'pid-5', at: T0 + WINDOW_MS, offset: '5', deviceRef: 'dev-1' })).toEqual([]);

    // 599,999ms 전 원소는 남는다. 5명째에서 5건이 난다.
    const kept = new MemoryWindow();
    for (let i = 1; i <= 4; i += 1) await offer(kept, R1, { pid: `pid-${i}`, at: T0, offset: String(i), deviceRef: 'dev-1' });
    const fifth = await offer(kept, R1, { pid: 'pid-5', at: T0 + WINDOW_MS - 1, offset: '5', deviceRef: 'dev-1' });
    expect(fifth).toHaveLength(5);
    expect(new Set(fifth.map((s) => s.windowStartMs))).toEqual(new Set([T0]));

    // 문턱 뒤 활동이 있으면 창·:over 문맥이 살아 있다. 마지막 활동에서 10분 넘게 지나면 문맥을 잃는다.
    const refreshed = new MemoryWindow();
    for (let i = 1; i <= 5; i += 1) await offer(refreshed, R1, { pid: `pid-${i}`, at: T0, offset: String(i), deviceRef: 'dev-1' });
    const later = await offer(refreshed, R1, { pid: 'pid-6', at: T0 + WINDOW_MS - 1, offset: '6', deviceRef: 'dev-1' });
    expect(later).toHaveLength(1);
    expect(later[0]!.windowStartMs).toBe(T0);
    expect(await offer(refreshed, R1, { pid: 'pid-7', at: T0 + WINDOW_MS - 1 + WINDOW_MS + 100_000, offset: '7', deviceRef: 'dev-1' })).toEqual([]);
  });

  test('ST-T13 [ASVS v5.0.0-2.4.1] 후보 발행 전에 작업자를 죽이면 다시 읽어 후보 전체를 같은 eventKey로 다시 낸다', async () => {
    const { domain, R1, MemoryWindow } = await modules();
    const candidateEventKey = needFn(domain, 'candidateEventKey');
    const w = new MemoryWindow();
    const offsets = ['10', '11', '12', '13', '14'];
    const pids = ['pid-1', 'pid-2', 'pid-3', 'pid-4', 'pid-5'];

    const first: Seed[] = [];
    for (let i = 0; i < 5; i += 1) first.push(...(await offer(w, R1, { pid: pids[i]!, at: T0, offset: offsets[i]!, deviceRef: 'dev-1' })));
    expect(first).toHaveLength(5);
    const keysOf = (seeds: readonly Seed[]) =>
      seeds
        .map((s) => candidateEventKey({ eventId: s.eventId, pid: s.pid, pattern: s.pattern, windowStartMs: s.windowStartMs }))
        .sort();

    // 같은 묶음을 통째로 다시 읽는다(발행 전에 죽은 뒤 재시작). 문턱을 넘긴 위치가 전체 집합을 다시 낸다.
    const replay: Seed[] = [];
    for (let i = 0; i < 5; i += 1) replay.push(...(await offer(w, R1, { pid: pids[i]!, at: T0 + 5_000, offset: offsets[i]!, deviceRef: 'dev-1' })));
    expect(replay).toHaveLength(5);
    expect(keysOf(replay)).toEqual(keysOf(first));
    expect(new Set(replay.map((s) => s.windowStartMs))).toEqual(new Set([T0]));
    expect(new Set(replay.map((s) => s.detectedAtMs))).toEqual(new Set([T0]));

    // :over 뒤 새 pid는 그 pid 하나만, 같은 windowStart·문턱 하한으로 난다.
    const later = await offer(w, R1, { pid: 'pid-6', at: T0 + 6_000, offset: '15', deviceRef: 'dev-1' });
    expect(later).toHaveLength(1);
    expect(later[0]).toMatchObject({ pid: 'pid-6', evidenceCount: 5, windowStartMs: T0, detectedAtMs: T0 + 6_000 });
  });

  test('F-04-21 ① [ASVS v5.0.0-2.4.1] eventKey는 회차·pid·패턴·10분 칸의 SHA-256 UUIDv8이고 다시 계산해도 같다', async () => {
    const { domain } = await modules();
    const candidateEventKey = needFn(domain, 'candidateEventKey');
    // 계획 §2.4 고정 벡터. SHA-256("PEAKET-reassess-v1|event|pid-0001|DEVICE_SHARE|1795395600000")의 앞 16바이트,
    // 6번째 바이트 판 8, 8번째 바이트 변형 10.
    const VECTOR = 'b2d9544b-ea3f-88ae-93f9-40e8920e4384';
    const at = (o: Record<string, unknown> = {}) =>
      candidateEventKey({ eventId: EVENT, pid: 'pid-0001', pattern: 'DEVICE_SHARE', windowStartMs: T0, ...o });

    expect(at()).toBe(VECTOR);
    expect(at()).toBe(VECTOR);
    expect(at({ pid: 'pid-0002' })).not.toBe(VECTOR);
    expect(at({ pattern: 'BEHAVIOR_REPLAY' })).not.toBe(VECTOR);
    expect(at({ windowStartMs: T0 + WINDOW_MS })).not.toBe(VECTOR);
    expect(at({ eventId: '0b8f6f3e-1111-4c2a-9d0e-000000000002' })).not.toBe(VECTOR);
    // UUIDv8 형식과 RFC 9562 변형(10xx)
    expect(VECTOR).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  test('F-04-21 ② [ASVS v5.0.0-2.4.1] R2 지문은 정해진 순서·소수 넷째 자리이고 엔트로피·입력 분산이 모두 0이면 없다', async () => {
    const { R2 } = await modules();
    const key = (features: Record<string, unknown>) => R2.keyOf({ eventId: EVENT, pid: 'pid-1', features });
    const digest = fingerprintOf(FEATURES as unknown as Record<string, unknown>);
    expect(digest).toBe('e51995697257720dfbe02231097ed4c009c78eaa34abb5a4fc9efa895a00b7de');
    expect(key(FEATURES as unknown as Record<string, unknown>)).toBe(`tr:ra:fp:{${digest}}:${EVENT}`);
    // 계약에 없는 칸은 지문에 넣지 않는다.
    expect(key({ ...FEATURES, mouseSpeed: 9 })).toBe(key(FEATURES as unknown as Record<string, unknown>));

    // 반올림: 넷째 자리에서 같은 값은 같은 지문, 다른 값은 다른 지문.
    const a = key({ ...FEATURES, inputIntervalMeanMs: 120.12344 });
    const b = key({ ...FEATURES, inputIntervalMeanMs: 120.123449 });
    const c = key({ ...FEATURES, inputIntervalMeanMs: 120.12346 });
    expect(a).toBe(b);
    expect(c).not.toBe(a);

    // 없는 칸은 null로 적는다.
    const sparse = { v: 1, windowMs: 60_000, pointerEntropy: 1, inputIntervalStdMs: 1 };
    const sparseFingerprint = createHash('sha256')
      .update('v=1.0000;windowMs=60000.0000;pointerMoves=null;pointerEntropy=1.0000;inputIntervalMeanMs=null;inputIntervalStdMs=1.0000;scrollEvents=null;scrollDistancePx=null', 'utf8')
      .digest('hex');
    expect(key(sparse)).toBe(`tr:ra:fp:{${sparseFingerprint}}:${EVENT}`);

    // 보조기기·키보드만 쓴 요약(엔트로피·입력 분산이 모두 0/없음)은 한 무리로 묶지 않는다.
    for (const features of [
      { ...FEATURES, pointerEntropy: 0, inputIntervalStdMs: 0 },
      { ...FEATURES, pointerEntropy: 0, inputIntervalStdMs: null },
      { ...FEATURES, pointerEntropy: null, inputIntervalStdMs: 0 },
      { v: 1, windowMs: 60_000 },
    ]) {
      expect(key(features), JSON.stringify(features)).toBeUndefined();
    }
  });

  test('F-04-21 ⑧ [ASVS v5.0.0-2.4.1] 작업자는 tr:ra: 밖의 Redis 키를 만들지 않는다', async () => {
    const { R1, R2 } = await modules();
    const r1 = R1.keyOf({ eventId: EVENT, pid: 'pid-1', deviceRef: 'dev-1' });
    const r2 = R2.keyOf({ eventId: EVENT, pid: 'pid-1', features: FEATURES });
    expect(r1).toBe(`tr:ra:dev:{dev-1}:${EVENT}`);
    expect(r2).toBe(`tr:ra:fp:{${fingerprintOf(FEATURES as unknown as Record<string, unknown>)}}:${EVENT}`);
    for (const k of [r1!, r2!]) {
      expect(k.startsWith('tr:ra:')).toBe(true);
      // 두 키(기본 키 + :over)가 같은 해시 태그, 같은 슬롯에 놓이도록 접두사 안에 {…}가 있다.
      expect(k).toMatch(/\{[^}]+\}/);
    }
    expect(R1.keyOf({ eventId: EVENT, pid: 'pid-1', deviceRef: '' })).toBeUndefined();
    expect(R1.keyOf({ eventId: EVENT, pid: 'pid-1' })).toBeUndefined();

    // 기록형 Redis: 어댑터가 넘기는 키를 모두 모아 접두사·해시 태그를 본다.
    const redis = await need('../src/adapters/redis-reassess-window.js');
    const RedisWindow = needValue<new (redis: unknown) => Window>(redis, 'RedisReassessWindow');
    const calls: { keys: string[]; args: string[] }[] = [];
    const fake = {
      async evalScript(_script: unknown, keys: string[], args: string[]) {
        calls.push({ keys: [...keys], args: [...args] });
        return [];
      },
    };
    const w = new RedisWindow(fake);
    await w.offer({
      eventId: EVENT,
      pid: 'pid-1',
      pattern: 'DEVICE_SHARE',
      key: r1!,
      position: { topic: TOPIC, partition: 0, offset: '1' },
      receivedAtMs: T0,
    });
    await w.offer({
      eventId: EVENT,
      pid: 'pid-1',
      pattern: 'BEHAVIOR_REPLAY',
      key: r2!,
      position: { topic: TOPIC, partition: 0, offset: '2' },
      receivedAtMs: T0,
    });
    expect(calls.length).toBeGreaterThanOrEqual(2);
    for (const call of calls) {
      expect(call.keys).toHaveLength(2);
      expect(call.keys[1]).toBe(`${call.keys[0]}:over`);
      const tags = new Set(call.keys.map((k) => /\{([^}]+)\}/.exec(k)?.[1]));
      expect(tags.size).toBe(1);
      for (const k of call.keys) expect(k.startsWith('tr:ra:')).toBe(true);
    }
  });
});
