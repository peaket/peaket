// queue-svc 재평가 대기 격리 공통 사례(F-04-21-consume, OPS-250, 계획 §4·§6.2, B-T12).
// 메모리 저장소(단위)와 실제 Valkey(Docker 통합)가 같은 사례를 돌도록 세계(World)를 주입받는다.
// 세계는 q:dup·q:adm(사람 슬롯)과 seq·serving·removed·verify·reassess·reassess_meta(회차 슬롯)를 직접 채운다.
import { expect, test } from 'vitest';

export type ReassessPattern = 'DEVICE_SHARE' | 'BEHAVIOR_REPLAY';
export type IsolationResult = 'ISOLATED' | 'NOT_WAITING' | 'ALREADY_ISOLATED' | 'CAP_REACHED';

export interface IsolateInput {
  readonly eventId: string;
  readonly pid: string;
  readonly eventKey: string;
  readonly pattern: ReassessPattern;
}

export interface SeedInput {
  readonly eventId: string;
  readonly pid: string;
  /** q:dup 값. null이면 키를 지운다 */
  readonly dup?: string | null;
  /** q:adm 값. null이면 키를 지운다 */
  readonly adm?: string | null;
  readonly seq?: number;
  readonly serving?: number;
  readonly removed?: readonly number[];
  readonly verify?: ReadonlyArray<readonly [string, string]>;
  readonly reassess?: ReadonlyArray<{ readonly eventKey: string; readonly ageMs: number; readonly meta?: string }>;
}

export interface World {
  isolate: { run(i: IsolateInput): Promise<unknown> };
  seed(i: SeedInput): Promise<void>;
  verify(eventId: string, fieldHash: string): Promise<string | null>;
  removedBits(eventId: string): Promise<ReadonlySet<number>>;
  reassess(eventId: string): Promise<Map<string, number>>;
  meta(eventId: string): Promise<Map<string, string>>;
  /** 첫 lookup 뒤에 q:dup·q:adm을 바꿔 교차 슬롯 경합을 만든다 */
  setAfterLookup(fn?: (i: { eventId: string; pid: string }) => void | Promise<void>): void;
  nextEvent(): string;
  now(): number;
  /**
   * 시드를 쓴 뒤 격리 Lua가 시각을 읽기까지 흐를 수 있는 시간(ms). 없으면 1이다(가짜 시계라 시간이 흐르지 않는다).
   * 실제 Valkey는 Lua 안의 Redis TIME을 멈출 수 없어, '아직 10분 칸 안' 사례는 600,000ms에서 이만큼 뺀 나이로 둔다(MQ-01).
   */
  readonly timeSlackMs?: number;
}

export const TICKET = 'a'.repeat(64);
export const TICKET2 = 'b'.repeat(64);
export const TICKET3 = 'c'.repeat(64);
export const OLD_TICKET = 'd'.repeat(64);
export const LOBBY_HASH = 'e'.repeat(64);
export const BATCH_HASH = 'f'.repeat(64);
export const REQUEST = 'req-f0421-1';

let keySeq = 0;
export const eventKey = (): string => `0190f3a1-7c2e-7a00-8000-${String(5000 + keySeq++).padStart(12, '0')}`;

export const numberHeld = (seq: number, ticket: string, request = REQUEST): string => `${seq}:1:${request}:jny-f0421::${ticket}`;
export const lobbyHeld = (hash = LOBBY_HASH, request = REQUEST): string => `LOBBY:${hash}:${request}`;
export const batchHeld = (hash = BATCH_HASH, request = REQUEST): string => `BATCH:1:${hash}:${request}:jny-f0421:`;
export const leavingHeld = (seq: number, ticket: string): string => `LEAVING:${REQUEST}:${numberHeld(seq, ticket)}`;

export function resultOf(o: unknown): IsolationResult {
  if (typeof o === 'string') return o as IsolationResult;
  return (o as { result?: IsolationResult }).result as IsolationResult;
}

interface CapCase {
  readonly issued: number;
  readonly expectedCap: number;
}

/**
 * B-T12 상한 사례를 세계 하나에 등록한다. `label`은 시험 이름 앞에 붙는 저장소 이름(메모리·Valkey)이다.
 * 1만 대기·후보 80의 50/30, 199·200·201·9,999·10,000·10,001 경계, 10분 칸 만료, eventKey/verify 멱등,
 * 대기 중 아님, 로비·묶음, R1/R2 사유, 교차 슬롯 보정을 모두 돈다.
 */
export function reassessCases(label: string, makeWorld: () => Promise<World>): void {
  test(`${label} B-T12 Q-T44 [ASVS v5.0.0-2.4.1] 재평가 격리 상한은 지금 대기 인원의 0.5%와 10분 칸으로 센다`, async () => {
    const w = await makeWorld();
    const eventId = w.nextEvent();
    const held = Array.from({ length: 80 }, (_, i) => ({ pid: `pid-cap-${i}`, seq: i + 1, ticket: `a${String(i).padStart(63, '0')}` }));
    await w.seed({ eventId, pid: held[0]!.pid, seq: 10_000, serving: 0, dup: numberHeld(held[0]!.seq, held[0]!.ticket) });
    for (const h of held.slice(1)) await w.seed({ eventId, pid: h.pid, dup: numberHeld(h.seq, h.ticket) });

    const results: IsolationResult[] = [];
    for (const [i, h] of held.entries()) {
      results.push(resultOf(await w.isolate.run({ eventId, pid: h.pid, eventKey: eventKey(), pattern: 'DEVICE_SHARE' })));
      if (i % 10 === 9) {
        // 열 명마다 이번까지의 격리 수가 상한(floor(대기/200))을 넘지 않는지 본다
        const isolated = results.filter((r) => r === 'ISOLATED').length;
        expect(isolated).toBeLessThanOrEqual(50);
      }
    }
    expect(results.slice(0, 50)).toEqual(Array(50).fill('ISOLATED'));
    expect(results.slice(50)).toEqual(Array(30).fill('CAP_REACHED'));
    expect((await w.reassess(eventId)).size).toBe(50);
  });

  test(`${label} B-T12 재평가 격리 상한의 199·200·201·9,999·10,000·10,001 경계를 센다`, async () => {
    const w = await makeWorld();
    const cases: CapCase[] = [
      { issued: 199, expectedCap: 0 },
      { issued: 200, expectedCap: 1 },
      { issued: 201, expectedCap: 1 },
      { issued: 9_999, expectedCap: 49 },
      { issued: 10_000, expectedCap: 50 },
      { issued: 10_001, expectedCap: 50 },
    ];
    for (const c of cases) {
      const eventId = w.nextEvent();
      await w.seed({ eventId, pid: 'pid-bound-0', seq: c.issued, serving: 0 });
      // 상한 + 1명을 격리해 본다. 상한과 같은 수까지만 격리되고 다음은 CAP_REACHED다
      for (let i = 0; i <= c.expectedCap; i += 1) {
        const pid = `pid-bound-${i}`;
        const ticket = `b${String(i).padStart(63, '0')}`;
        await w.seed({ eventId, pid, dup: numberHeld(i + 1, ticket) });
      }
      const got: IsolationResult[] = [];
      for (let i = 0; i <= c.expectedCap; i += 1) {
        got.push(resultOf(await w.isolate.run({ eventId, pid: `pid-bound-${i}`, eventKey: eventKey(), pattern: 'DEVICE_SHARE' })));
      }
      expect({ issued: c.issued, isolated: got.filter((r) => r === 'ISOLATED').length, last: got.at(-1) }).toEqual({
        issued: c.issued,
        isolated: c.expectedCap,
        last: 'CAP_REACHED',
      });
      expect((await w.reassess(eventId)).size).toBe(c.expectedCap);
    }
  });

  test(`${label} B-T12 10분 칸이 지난 재평가 격리는 상한에서 빠진다`, async () => {
    const w = await makeWorld();
    const now = w.now();
    // 메모리는 599,999·600,000ms 정확한 경계, Valkey는 Lua가 시각을 읽기까지 흐르는 시간을 뺀 '칸 안' 나이와 600,000ms
    for (const ageMs of [600_000 - (w.timeSlackMs ?? 1), 600_000]) {
      const eventId = w.nextEvent();
      const oldKey = eventKey();
      await w.seed({
        eventId,
        pid: 'pid-old-target',
        seq: 200,
        serving: 0,
        dup: numberHeld(1, TICKET),
        verify: [[OLD_TICKET, `VERIFYING:${now - ageMs}:RAPID_REQUESTS`]],
        reassess: [{ eventKey: oldKey, ageMs, meta: `1:${OLD_TICKET}` }],
      });
      const key = eventKey();
      const result = resultOf(await w.isolate.run({ eventId, pid: 'pid-old-target', eventKey: key, pattern: 'DEVICE_SHARE' }));
      const visible = await w.reassess(eventId);
      // 경계 포함: 599,999ms(칸 안)는 남아 상한(1)에 닿고, 정확히 600,000ms는 지워져 격리된다
      expect({ ageMs, result, oldVisible: visible.has(oldKey), count: visible.size }).toEqual({
        ageMs,
        result: ageMs < 600_000 ? 'CAP_REACHED' : 'ISOLATED',
        oldVisible: ageMs < 600_000,
        count: 1,
      });
      if (ageMs >= 600_000) expect(visible.has(key)).toBe(true);
    }
  });

  test(`${label} B-T12 Q-T44 후보 eventKey가 같으면 두 번 격리하지 않는다`, async () => {
    const w = await makeWorld();
    const eventId = w.nextEvent();
    await w.seed({ eventId, pid: 'pid-key', seq: 200, serving: 0, dup: numberHeld(1, TICKET) });
    const key = eventKey();

    expect(resultOf(await w.isolate.run({ eventId, pid: 'pid-key', eventKey: key, pattern: 'DEVICE_SHARE' }))).toBe('ISOLATED');
    const written = await w.verify(eventId, TICKET);
    expect(written).toMatch(/^VERIFYING:\d+:RAPID_REQUESTS$/);

    expect(resultOf(await w.isolate.run({ eventId, pid: 'pid-key', eventKey: key, pattern: 'DEVICE_SHARE' }))).toBe('ALREADY_ISOLATED');
    expect(await w.verify(eventId, TICKET)).toBe(written);
    expect((await w.reassess(eventId)).size).toBe(1);
    expect((await w.removedBits(eventId)).has(1)).toBe(true);
  });

  test(`${label} B-T12 이미 격리된 대기표는 ALREADY_ISOLATED이고 verify를 덮지 않는다`, async () => {
    const w = await makeWorld();
    const values = [`VERIFYING:1700000000000:DEVICE_HISTORY`, `PASSED:1700000000001:`, `BLOCKED:1700000000002:NETWORK`, `ORPHAN:1700000000003`];
    for (const value of values) {
      const eventId = w.nextEvent();
      await w.seed({ eventId, pid: 'pid-verify', seq: 200, serving: 0, dup: numberHeld(1, TICKET), verify: [[TICKET, value]] });

      expect({ value, result: resultOf(await w.isolate.run({ eventId, pid: 'pid-verify', eventKey: eventKey(), pattern: 'DEVICE_SHARE' })) }).toEqual({
        value,
        result: 'ALREADY_ISOLATED',
      });
      expect(await w.verify(eventId, TICKET)).toBe(value);
      // 격리 표시를 세지 않으므로 상한(1)은 그대로다. 다음 사람은 격리된다
      await w.seed({ eventId, pid: 'pid-verify-next', dup: numberHeld(2, TICKET2) });
      expect(resultOf(await w.isolate.run({ eventId, pid: 'pid-verify-next', eventKey: eventKey(), pattern: 'DEVICE_SHARE' }))).toBe('ISOLATED');
      expect((await w.reassess(eventId)).size).toBe(1);
    }
  });

  test(`${label} B-T12 Q-T44 이미 입장했거나 대기가 끝난 사람은 NOT_WAITING이다`, async () => {
    const w = await makeWorld();
    const cases: { name: string; seed: Partial<SeedInput> }[] = [
      { name: 'q:adm 있음', seed: { dup: numberHeld(5, TICKET), adm: '1' } },
      { name: 'q:dup 없음', seed: { dup: null } },
      { name: 'PENDING', seed: { dup: 'PENDING:req-9' } },
      { name: 'LEFT', seed: { dup: 'LEFT:req-9' } },
      { name: 'LEAVING', seed: { dup: leavingHeld(5, TICKET) } },
      { name: '옛 번호 기록에 대기표 해시 없음', seed: { dup: '12:1:req-9:jny-f0421:' } },
    ];
    for (const c of cases) {
      const eventId = w.nextEvent();
      await w.seed({ eventId, pid: 'pid-not-waiting', seq: 200, serving: 0, ...c.seed });
      expect({ name: c.name, result: resultOf(await w.isolate.run({ eventId, pid: 'pid-not-waiting', eventKey: eventKey(), pattern: 'DEVICE_SHARE' })) }).toEqual({
        name: c.name,
        result: 'NOT_WAITING',
      });
      expect(await w.verify(eventId, TICKET)).toBeNull();
      expect((await w.reassess(eventId)).size).toBe(0);
    }
  });

  test(`${label} B-T12 로비·묶음 참가자는 verify만 쓰고, 번호 발급 전에는 CAP_REACHED다`, async () => {
    const w = await makeWorld();

    for (const [kind, dup, hash] of [
      ['로비', lobbyHeld(), LOBBY_HASH],
      ['묶음', batchHeld(), BATCH_HASH],
    ] as const) {
      const eventId = w.nextEvent();
      await w.seed({ eventId, pid: 'pid-group', seq: 200, serving: 0, dup });
      expect({ kind, result: resultOf(await w.isolate.run({ eventId, pid: 'pid-group', eventKey: eventKey(), pattern: 'DEVICE_SHARE' })) }).toEqual({ kind, result: 'ISOLATED' });
      expect(await w.verify(eventId, hash)).toMatch(/^VERIFYING:\d+:RAPID_REQUESTS$/);
      // 번호가 없으므로 빠진 번호 비트를 켜지 않는다
      expect((await w.removedBits(eventId)).size).toBe(0);
    }

    // 번호 발급 전(issued=0)에는 cap=0이라 격리하지 않는다
    const eventId = w.nextEvent();
    await w.seed({ eventId, pid: 'pid-before-number', serving: 0, dup: lobbyHeld() });
    expect(resultOf(await w.isolate.run({ eventId, pid: 'pid-before-number', eventKey: eventKey(), pattern: 'DEVICE_SHARE' }))).toBe('CAP_REACHED');
    expect(await w.verify(eventId, LOBBY_HASH)).toBeNull();
    expect((await w.reassess(eventId)).size).toBe(0);
  });

  test(`${label} B-T12 R1은 RAPID_REQUESTS, R2는 SHARED_PATTERN을 verify에 쓴다`, async () => {
    const w = await makeWorld();
    const eventId = w.nextEvent();
    // IO-03: 사유 매핑은 두 명을 모두 격리해야 보인다. seq=400이면 상한이 floor(400×0.5%)=2라 둘 다 ISOLATED다.
    // seq=200에서 두 번째가 CAP_REACHED인 경계는 위의 상한 경계 시험이 따로 덮는다.
    await w.seed({ eventId, pid: 'pid-r1', seq: 400, serving: 0, dup: numberHeld(1, TICKET) });
    await w.seed({ eventId, pid: 'pid-r2', dup: numberHeld(2, TICKET2) });

    expect(resultOf(await w.isolate.run({ eventId, pid: 'pid-r1', eventKey: eventKey(), pattern: 'DEVICE_SHARE' }))).toBe('ISOLATED');
    expect(resultOf(await w.isolate.run({ eventId, pid: 'pid-r2', eventKey: eventKey(), pattern: 'BEHAVIOR_REPLAY' }))).toBe('ISOLATED');
    expect(await w.verify(eventId, TICKET)).toMatch(/^VERIFYING:\d+:RAPID_REQUESTS$/);
    expect(await w.verify(eventId, TICKET2)).toMatch(/^VERIFYING:\d+:SHARED_PATTERN$/);
  });

  test(`${label} B-T12 교차 슬롯 경합에서 대기가 끝나면 verify·eventKey 표시를 되돌리고 NOT_WAITING이다`, async () => {
    const w = await makeWorld();

    // ① apply 사이에 입장 확정(q:adm)이 끝난 경우
    const event1 = w.nextEvent();
    await w.seed({ eventId: event1, pid: 'pid-race-adm', seq: 200, serving: 0, dup: numberHeld(1, TICKET) });
    w.setAfterLookup(async ({ eventId, pid }) => {
      await w.seed({ eventId, pid, adm: '1' });
    });
    try {
      expect(resultOf(await w.isolate.run({ eventId: event1, pid: 'pid-race-adm', eventKey: eventKey(), pattern: 'DEVICE_SHARE' }))).toBe('NOT_WAITING');
    } finally {
      w.setAfterLookup(undefined);
    }
    expect(await w.verify(event1, TICKET)).toBeNull();
    expect((await w.reassess(event1)).size).toBe(0);
    expect((await w.meta(event1)).size).toBe(0);
    // removed 비트는 되돌리지 않는다(입장 확정이면 serving 이하라 대기 인원에서 빠진다)
    expect((await w.removedBits(event1)).has(1)).toBe(true);

    // ② apply 사이에 q:dup이 다른 대기 기록으로 바뀐 경우
    const event2 = w.nextEvent();
    await w.seed({ eventId: event2, pid: 'pid-race-dup', seq: 200, serving: 0, dup: numberHeld(1, TICKET) });
    w.setAfterLookup(async ({ eventId, pid }) => {
      await w.seed({ eventId, pid, dup: numberHeld(2, TICKET2) });
    });
    try {
      expect(resultOf(await w.isolate.run({ eventId: event2, pid: 'pid-race-dup', eventKey: eventKey(), pattern: 'DEVICE_SHARE' }))).toBe('NOT_WAITING');
    } finally {
      w.setAfterLookup(undefined);
    }
    expect(await w.verify(event2, TICKET)).toBeNull();
    expect((await w.reassess(event2)).size).toBe(0);
    expect((await w.meta(event2)).size).toBe(0);
    expect((await w.removedBits(event2)).has(1)).toBe(true);
  });
}
