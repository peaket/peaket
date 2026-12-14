// 함수가 강제하는 입력 규칙과 한도(docs/features/queue-admission.md Q-T71 ④, ADR-0456 결정 2·3).
// 한도는 정본의 글자다 [가정]: 만료 400일, 판 증가 폭 10,000, 첫 판 1,000,000, 명령 6의 진입 Degraded 상한 24시간.
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { DAY, flag, HOUR, NOW, stubCredentials, type World, world } from './harness.js';

const KEY = 'sale:evt_1-a';
const MODE = 'mode:entry';
const WRITTEN = { schema: 1, result: 'WRITTEN' };
const rejected = (reason: string) => ({ schema: 1, result: 'REJECTED', reason });

beforeAll(() => {
  stubCredentials();
  return () => void vi.unstubAllEnvs();
});

const open: World[] = [];
const make = async (scope: 'sale' | 'mode' = 'sale') => {
  const w = await world({ scope });
  open.push(w);
  return w;
};
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

describe('키(Q-T71 ④)', () => {
  test.each(['arr:cur', 'arr:key:k1', 'fv:cur', 'mode:entry', 'sale:', `sale:${'a'.repeat(65)}`, 'sale:a/b', 'Sale:a', 'sale:a b', ' sale:a', 'sale:a\n', 'xsale:a', 'sale:가', ''])(
    '[ASVS v5.0.0-13.3.2] Q-T71 ④ sale 함수는 다른 접두사·틀린 꼴의 키를 저장소에 묻지 않고 거절한다: %j',
    async (key) => {
      const w = await make();
      expect(await w.put(key, flag(1))).toEqual(rejected('key'));
      expect(w.kvs.requests).toEqual([]);
    },
  );

  test.each(['a', 'a'.repeat(64), 'Ev_9-Z'])('Q-T71 ④ sale 함수는 회차 ID 모양의 키를 쓴다: %s', async (id) => {
    const w = await make();
    expect(await w.put(`sale:${id}`, flag(1))).toEqual(WRITTEN);
    expect(w.kvs.json(`sale:${id}`)).toEqual(flag(1));
  });

  test.each(['sale:a', 'mode:', 'mode:entry2', 'mode:other', 'Mode:entry', 'arr:cur'])('[ASVS v5.0.0-13.3.2] Q-T71 ④ mode 함수는 글자 그대로 mode:entry만 받는다: %s 거절', async (key) => {
    const w = await make('mode');
    expect(await w.put(key, { on: true, expireAtMs: NOW + HOUR })).toEqual(rejected('key'));
    expect(w.kvs.requests).toEqual([]);
  });
});

describe('요청과 값의 꼴(Q-T71 ④)', () => {
  const value = JSON.stringify(flag(1));
  test.each<[string, unknown]>([
    ['없음', undefined],
    ['null', null],
    ['글', 'sale:a'],
    ['배열', []],
    ['schema 없음', { key: KEY, value }],
    ['모르는 schema', { schema: 2, key: KEY, value }],
    ['글자 schema', { schema: '1', key: KEY, value }],
    ['키 없음', { schema: 1, value }],
    ['키가 글이 아님', { schema: 1, key: 7, value }],
    ['값 없음', { schema: 1, key: KEY }],
    ['값이 글이 아님', { schema: 1, key: KEY, value: flag(1) }],
  ])('[ASVS v5.0.0-13.3.2] Q-T71 ④ 요청 꼴이 틀리면 저장소에 묻지 않고 request로 거절한다: %s', async (_name, event) => {
    const w = await make();
    expect(await w.handler(event)).toEqual(rejected('request'));
    expect(w.kvs.requests).toEqual([]);
  });

  test.each<[string, unknown]>([
    ['JSON 아님', '{soldOut'],
    ['빈 글', ''],
    ['null', 'null'],
    ['배열', '[]'],
    ['soldOut 없음', { version: 1, expireAtMs: NOW + DAY }],
    ['version 없음', { soldOut: true, expireAtMs: NOW + DAY }],
    ['expireAtMs 없음', { soldOut: true, version: 1 }],
    ['칸이 남음', { ...flag(1), by: 'x' }],
    ['soldOut이 글자', { ...flag(1), soldOut: 'true' }],
    ['soldOut이 1', { ...flag(1), soldOut: 1 }],
    ['version 0', flag(0)],
    ['version -1', flag(-1)],
    ['version 1.5', flag(1.5)],
    ['version 2^53', flag(2 ** 53)],
    ['version이 글자', { ...flag(1), version: '1' }],
    ['expireAtMs 0', flag(1, { expireAtMs: 0 })],
    ['expireAtMs -1', flag(1, { expireAtMs: -1 })],
    ['expireAtMs 소수', flag(1, { expireAtMs: NOW + 0.5 })],
    ['expireAtMs 2^53', flag(1, { expireAtMs: 2 ** 53 })],
    ['expireAtMs가 글자', { ...flag(1), expireAtMs: String(NOW + DAY) }],
  ])('[ASVS v5.0.0-13.3.2] Q-T71 ④ 값의 꼴이 틀리면 저장소에 묻지 않고 value로 거절한다: %s', async (_name, v) => {
    const w = await make();
    expect(await w.put(KEY, v)).toEqual(rejected('value'));
    expect(w.kvs.requests).toEqual([]);
  });

  test('[ASVS v5.0.0-13.3.2] Q-T71 ④ 받은 글을 그대로 쓰지 않고 세 칸으로 다시 만들어 쓴다', async () => {
    const w = await make();
    const f = flag(3);
    expect(await w.put(KEY, `  {"expireAtMs": ${f.expireAtMs},\n "version":3, "soldOut" : true }  `)).toEqual(WRITTEN);
    expect(w.kvs.json(KEY)).toEqual(f);
    expect(w.kvs.raw(KEY)).not.toMatch(/\s/);
  });
});

describe('만료와 판 증가 폭(Q-T71 ④)', () => {
  test('[ASVS v5.0.0-13.3.2] Q-T71 ④ sale의 만료는 지금부터 400일 정각까지 받고 1ms 넘으면 거절한다', async () => {
    const w = await make();
    const limit = NOW + 400 * DAY;
    expect(await w.put(KEY, flag(1, { expireAtMs: limit + 1 }))).toEqual(rejected('expiry'));
    expect(w.kvs.requests).toEqual([]);
    expect(await w.put(KEY, flag(1, { expireAtMs: limit }))).toEqual(WRITTEN);
    expect(w.kvs.json(KEY)).toEqual(flag(1, { expireAtMs: limit }));
  });

  test('[ASVS v5.0.0-13.3.2] Q-T71 ④ 저장된 판 + 10,000까지 받고 + 10,001은 쓰지 않고 거절한다', async () => {
    const w = await make();
    w.kvs.set(KEY, flag(7));
    expect(await w.put(KEY, flag(10_008))).toEqual(rejected('version_jump'));
    expect(w.kvs.count('put')).toBe(0);
    expect(w.kvs.json(KEY)).toEqual(flag(7));
    expect(await w.put(KEY, flag(10_007))).toEqual(WRITTEN);
    expect(w.kvs.json(KEY)).toEqual(flag(10_007));
  });

  test.each<[string, string | null]>([
    ['없음', null],
    ['JSON 아님', 'not json'],
    ['칸이 모자람', '{"soldOut":true}'],
    ['판이 글자', '{"soldOut":true,"version":"9","expireAtMs":1}'],
    ['null', 'null'],
    ['배열', '[]'],
    ['숫자', '7'],
    ['판이 소수', '{"soldOut":true,"version":1.5,"expireAtMs":1}'],
    ['판이 안전한 정수 밖', '{"soldOut":true,"version":1e300,"expireAtMs":1}'],
  ])('[ASVS v5.0.0-13.3.2] Q-T71 ④ 저장된 값이 없거나 읽을 수 없으면 1,000,000까지 받고 1,000,001은 거절한다: %s', async (_name, cur) => {
    const w = await make();
    if (cur !== null) w.kvs.set(KEY, cur);
    expect(await w.put(KEY, flag(1_000_001))).toEqual(rejected('version_jump'));
    expect(w.kvs.count('put')).toBe(0);
    expect(w.kvs.raw(KEY)).toBe(cur);
    expect(await w.put(KEY, flag(1_000_000))).toEqual(WRITTEN);
    expect(w.kvs.json(KEY)).toEqual(flag(1_000_000));
  });
});

describe('mode 함수의 값(Q-T71 ④)', () => {
  test('Q-T71 ④ mode 함수는 mode:entry의 켬과 끔을 on·expireAtMs 두 칸으로 쓴다', async () => {
    const w = await make('mode');
    const on = { on: true, expireAtMs: NOW + HOUR };
    expect(await w.put(MODE, on)).toEqual(WRITTEN);
    expect(w.kvs.json(MODE)).toEqual(on);
    const off = { on: false, expireAtMs: NOW + HOUR };
    expect(await w.put(MODE, off)).toEqual(WRITTEN);
    expect(w.kvs.json(MODE)).toEqual(off);
  });

  // ops-svc는 되돌릴 때 만료를 지금으로 보낸다(control-tower 명령 6). 함수에 닿을 때는 이미 지난 시각이다. 만료 제한은 켤 때만이다(ADR-0456 결정 3)
  test.each([
    ['지금', 0],
    ['지금 − 1ms', -1],
    ['1분 전', -60_000],
  ])('Q-T71 ④ 끔은 만료가 지났어도 받아, 살아 있는 켬을 끈다: 만료 %s', async (_name, at) => {
    const w = await make('mode');
    w.kvs.set(MODE, { on: true, expireAtMs: NOW + HOUR });
    const off = { on: false, expireAtMs: NOW + at };
    expect(await w.put(MODE, off)).toEqual(WRITTEN);
    expect(w.kvs.json(MODE)).toEqual(off);
    expect(w.kvs.count('put')).toBe(1);
  });

  test.each<[string, unknown]>([
    ['칸이 모자람', { on: true }],
    ['칸이 남음', { on: true, expireAtMs: NOW + HOUR, version: 1 }],
    ['on이 글자', { on: 'true', expireAtMs: NOW + HOUR }],
    ['만료가 글자', { on: true, expireAtMs: String(NOW + HOUR) }],
    ['sale의 값', flag(1)],
  ])('[ASVS v5.0.0-13.3.2] Q-T71 ④ mode 함수는 값의 꼴이 틀리면 거절한다: %s', async (_name, v) => {
    const w = await make('mode');
    expect(await w.put(MODE, v)).toEqual(rejected('value'));
    expect(w.kvs.requests).toEqual([]);
  });

  test('[ASVS v5.0.0-13.3.2] Q-T71 ④ 켤 때의 만료는 지금보다 뒤이고 24시간 정각까지다. 1ms 넘으면 거절한다', async () => {
    const w = await make('mode');
    for (const at of [NOW - 1, NOW, NOW + 24 * HOUR + 1]) expect(await w.put(MODE, { on: true, expireAtMs: at }), String(at - NOW)).toEqual(rejected('expiry'));
    expect(w.kvs.requests).toEqual([]);
    for (const at of [NOW + 1, NOW + 24 * HOUR]) {
      expect(await w.put(MODE, { on: true, expireAtMs: at }), String(at - NOW)).toEqual(WRITTEN);
      expect(w.kvs.json(MODE)).toEqual({ on: true, expireAtMs: at });
    }
  });
});
