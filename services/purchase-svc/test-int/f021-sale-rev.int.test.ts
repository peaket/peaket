// F-02-1(OPS-300)·C-T50 판매 제어 사본의 판 비교(F021-REV, docs/data.md §3 s:{event:E}:ctl, ADR-0365 결정 7).
// 실제 Valkey 8.1과 실제 RedisSaleControlCopies(WRITE Lua)로 쓴다. 다시 맞춤은 진짜 SaleControlReconciler를 쓴다.
// 원본 저장소는 snapshot()만 내는 시험 대역으로 두어 '스냅숏을 읽은 뒤 재개가 커밋'되는 차례를 결정적으로 만든다
// (PostgreSQL 왕복은 sale-control.int.test.ts·f021-sale-pause-control.int.test.ts가 본다).
// 판 비교는 Lua가 하므로 이 파일이 그 원자 규칙(rev < cur 거절·rev == cur 멱등 재작성·rev > cur 허용)을 본다.
// F021-SUSP ①은 f021-sale-pause-control.int.test.ts에서 이름·순서·기대값 그대로 도는 회귀 게이트다. 고정 대기·재시도·skip은 쓰지 않는다.
import { randomUUID } from 'node:crypto';
import { createHotRedis, type HotRedis } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { seatKeys } from '../src/modules/inventory/index.js';
import { RedisSaleControlCopies, SaleControlMemory, SaleControlReconciler, type SaleControlSnapshot } from '../src/modules/sale-control/index.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

let valkey: ValkeyContainer;
let redis: HotRedis;
let copies: RedisSaleControlCopies;

beforeAll(async () => {
  valkey = await startValkey();
  redis = await createHotRedis({ url: valkey.url });
  copies = new RedisSaleControlCopies(redis);
});

afterAll(async () => {
  await redis?.close();
  valkey?.stop();
});

const ctl = (eventId: string) => seatKeys.ctl(eventId);

/** HGETALL은 node-redis 6이 객체로 준다. 배열로 주는 판도 읽는다(f021-sale-pause-control.int.test.ts와 같은 꼴) */
async function hash(key: string): Promise<Record<string, string>> {
  const raw = (await redis.command(['HGETALL', key], { key })) as unknown;
  if (Array.isArray(raw)) {
    const o: Record<string, string> = {};
    for (let i = 0; i + 1 < raw.length; i += 2) o[String(raw[i])] = String(raw[i + 1]);
    return o;
  }
  return Object.fromEntries(Object.entries((raw ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v)]));
}

/** 키 수명(ms). -1은 수명 없음, -2는 키 없음 */
const pttl = async (key: string) => Number(await redis.command(['PTTL', key], { key }));

describe('F021-REV 판매 제어 사본의 판 비교 (B13·M10)', () => {
  test('F021-REV ① 낡은 판매 중지 사본 쓰기(50,000·true)는 거절되고 해시·suspRef·수명이 그대로다', async () => {
    const e = randomUUID();
    const key = ctl(e);
    const pauseCmd = randomUUID();
    const resumeCmd = randomUUID();
    const stopCmd = randomUUID();
    // 같은 해시에 명령 3 사본(판 10)이 있다: 낡은 판매 중지 쓰기가 다른 종류의 칸도 건드리지 않는지 본다
    await copies.writePause({ eventId: e, paused: true, revision: 10, commandId: pauseCmd });
    await copies.write({ eventId: e, suspended: false, revision: 50_001, commandId: resumeCmd });
    const before = await hash(key);
    expect(before).toEqual({ paused: '1', pausedRev: '10', pausedCmd: pauseCmd, suspended: '0', rev: '50001', cmd: resumeCmd });
    const ttlBefore = await pttl(key);
    expect(ttlBefore).toBeGreaterThan(0);

    await copies.write({ eventId: e, suspended: true, revision: 50_000, commandId: stopCmd, suspensionRef: 'stale' });

    expect(await hash(key), '낡은 쓰기가 새 사본을 덮었다').toEqual(before);
    expect(await pttl(key), '낡은 쓰기가 수명을 새로 걸었다').toBeLessThanOrEqual(ttlBefore);
    expect(await pttl(key)).toBeGreaterThan(0);

    // 수명이 없던 키에 낡은 쓰기가 수명을 새로 걸지 않는다(고친 뒤 -1 그대로, 낡은 쓰기가 실제로 HSET하면 30일이 걸린다)
    const fresh = randomUUID();
    const freshKey = ctl(fresh);
    await redis.command(['HSET', freshKey, 'suspended', '0', 'rev', '50001', 'cmd', resumeCmd], { key: freshKey });
    expect(await pttl(freshKey)).toBe(-1);
    await copies.write({ eventId: fresh, suspended: true, revision: 50_000, commandId: stopCmd, suspensionRef: 'stale' });
    expect(await hash(freshKey)).toEqual({ suspended: '0', rev: '50001', cmd: resumeCmd });
    expect(await pttl(freshKey), '낡은 쓰기가 없던 수명을 만들었다').toBe(-1);
  });

  test('F021-REV ② 더 새 판이 이기고, 같은 판 재작성은 멱등이며, 낡은 판은 그 뒤에도 못 덮는다', async () => {
    const e = randomUUID();
    const key = ctl(e);
    const stopCmd = randomUUID();
    const resumeCmd = randomUUID();
    const stop2Cmd = randomUUID();

    await copies.write({ eventId: e, suspended: true, revision: 50_000, commandId: stopCmd });
    expect(await hash(key)).toEqual({ suspended: '1', rev: '50000', cmd: stopCmd });
    await copies.write({ eventId: e, suspended: false, revision: 50_001, commandId: resumeCmd });
    expect(await hash(key), '더 새 재개 판이 이기지 않았다').toEqual({ suspended: '0', rev: '50001', cmd: resumeCmd });

    // 같은 판(50,001·false) 재작성은 사본 쓰기 실패를 고치는 멱등 재작성이다.
    // 판 칸은 남기고 값 칸을 지워, 같은 판 쓰기가 실제로 그 칸을 다시 쓰는지 본다(rev <= cur 구현은 복구하지 못한다)
    expect(Number(await redis.command(['HDEL', key, 'suspended'], { key }))).toBe(1);
    expect(await hash(key)).toEqual({ rev: '50001', cmd: resumeCmd });
    await expect(copies.write({ eventId: e, suspended: false, revision: 50_001, commandId: resumeCmd })).resolves.toBeUndefined();
    expect(await hash(key), '같은 판 재작성이 지운 칸을 복구하지 못했다').toEqual({ suspended: '0', rev: '50001', cmd: resumeCmd });

    // 낡은 판(50,000·true)은 그 뒤에도 못 덮는다
    await copies.write({ eventId: e, suspended: true, revision: 50_000, commandId: stopCmd, suspensionRef: 'stale' });
    expect(await hash(key), '낡은 쓰기가 새 사본을 덮었다').toEqual({ suspended: '0', rev: '50001', cmd: resumeCmd });

    // 반대 방향: 더 새 판(50,002·true)은 이긴다
    await copies.write({ eventId: e, suspended: true, revision: 50_002, commandId: stop2Cmd });
    expect(await hash(key)).toEqual({ suspended: '1', rev: '50002', cmd: stop2Cmd });
  });

  test('F021-REV ③ 다시 맞춤은 낡은 스냅숏(50,000·true)을 새 사본(50,001·false) 위에 쓰지 않고, 다음 정상 다시 맞춤은 정지 아님으로 남는다', async () => {
    const e = randomUUID();
    const key = ctl(e);
    const stopCmd = randomUUID();
    const resumeCmd = randomUUID();
    // 재개 ack: 사본은 50,001·false다
    await copies.write({ eventId: e, suspended: false, revision: 50_001, commandId: resumeCmd });
    const stale: SaleControlSnapshot = {
      events: [{ eventId: e, paused: false, suspended: true, revision: 50_000, commandId: stopCmd, suspensionRef: 'stale', updatedAtMs: Date.now() }],
    };
    const normal: SaleControlSnapshot = {
      events: [{ eventId: e, paused: false, suspended: false, revision: 50_001, commandId: resumeCmd, updatedAtMs: Date.now() }],
    };
    let snapshot = stale;
    const memory = new SaleControlMemory();
    const reconciler = new SaleControlReconciler({ store: { snapshot: async () => snapshot }, memory, copies });

    // 스냅숏을 읽은 사이 재개(50,001·false)가 커밋됐다: 낡은 행의 다시 쓰기는 사본 Lua가 거절한다
    await reconciler.runOnce();
    expect(await hash(key), '다시 맞춤이 낡은 스냅숏으로 새 사본을 덮었다').toEqual({ suspended: '0', rev: '50001', cmd: resumeCmd });
    expect(memory.stopped(e), '낡은 스냅숏을 읽은 파드 메모리는 그 판까지다').toBe(true);

    // 다음 정상 다시 맞춤(50,001·false)은 사본을 그대로 두고 메모리를 내린다(CI 사례)
    snapshot = normal;
    await reconciler.runOnce();
    expect(await hash(key)).toEqual({ suspended: '0', rev: '50001', cmd: resumeCmd });
    expect(memory.stopped(e), '정상 다시 맞춤 뒤에도 정지로 남았다').toBe(false);
  });
});
