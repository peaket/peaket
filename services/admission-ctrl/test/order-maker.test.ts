// 셔플 순번을 정하는 워커 스레드과 참가자를 세우는 정렬(ADR-0624·0626, docs/features/queue-admission.md §2 '순번 섞기'). 스레드는 진짜로 띄운다.
import { createHash } from 'node:crypto';
import { shuffle, sortPacked } from '@peaket/shuffle';
import { describe, expect, test } from 'vitest';
import { PlacedMembers } from '../src/modules/batch/domain/placed-members.js';
import { ThreadOrderMaker } from '../src/modules/batch/index.js';

/** 바쁜 PC에서 스레드가 늦게 떠도 시간 초과 길로 새지 않게 넉넉히 준다 */
const PATIENT_MS = 120_000;
const SLOW = { timeout: 180_000 };
const KEY = createHash('sha256').update('order-key').digest();
const positions = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
const code = (js: string): URL => new URL(`data:text/javascript,${encodeURIComponent(js)}`);
const replying = (expr: string): URL => code(`import { parentPort } from 'node:worker_threads'; parentPort.once('message', (t) => parentPort.postMessage(${expr}));`);

function maker(o: { threadUrl?: URL; timeoutMs?: number } = {}) {
  const fallbacks: { task: string; members: number; reason: string }[] = [];
  return { fallbacks, orders: new ThreadOrderMaker({ timeoutMs: PATIENT_MS, ...o, onFallback: (f) => fallbacks.push(f) }) };
}

describe('Q-T6 순번을 정하는 워커 스레드', () => {
  test('Q-T6 스레드가 정한 순번은 한 번에 섞은 순번과 같다', SLOW, async () => {
    for (const n of [0, 1, 4_095, 4_096, 40_000]) {
      const { orders, fallbacks } = maker();
      expect([...(await orders.order(n, KEY))], `${n}명`).toEqual(shuffle(positions(n), KEY));
      expect(fallbacks, `${n}명`).toEqual([]);
    }
  });

  test('Q-T6 4,096명부터 스레드를 띄운다', SLOW, async () => {
    const { orders, fallbacks } = maker({ threadUrl: code('throw new Error("boom")') });
    await orders.order(4_095, KEY);
    expect(fallbacks).toEqual([]);
    await orders.order(4_096, KEY);
    expect(fallbacks).toEqual([{ task: 'order', members: 4_096, reason: 'boom' }]);
  });

  test('Q-T6 스레드를 믿을 수 없으면 까닭을 알리고 주 스레드가 같은 순번을 정한다', SLOW, async () => {
    const n = 5_000;
    const want = shuffle(positions(n), KEY);
    const cases = [
      { name: '답 없이 끝남', threadUrl: code('process.exit(43)'), why: /43/ },
      { name: '파일이 없음', threadUrl: new URL('./fixtures/no-such-thread.mjs', import.meta.url), why: /no-such-thread/ },
      { name: '띄우지 못함', threadUrl: new URL('https://example.invalid/thread.mjs'), why: /scheme/i },
      { name: '답하지 않음', threadUrl: new URL('./fixtures/thread-silent.mjs', import.meta.url), timeoutMs: 200, why: /200ms/ },
      { name: '한 사람이 빠짐', threadUrl: replying('Uint32Array.from({ length: t.count - 1 }, (_, i) => i)'), why: /한 번씩/ },
      { name: '한 사람이 두 번', threadUrl: replying('Uint32Array.from({ length: t.count }, (_, i) => Math.max(i, 1))'), why: /한 번씩/ },
      { name: '없는 자리', threadUrl: replying('Uint32Array.from({ length: t.count }, (_, i) => i + 1)'), why: /한 번씩/ },
      { name: '다른 형식', threadUrl: replying('Array.from({ length: t.count }, (_, i) => i)'), why: /한 번씩/ },
    ];
    for (const { name, why, ...o } of cases) {
      const { orders, fallbacks } = maker(o);
      expect([...(await orders.order(n, KEY))], name).toEqual(want);
      expect(fallbacks, name).toEqual([{ task: 'order', members: n, reason: expect.stringMatching(why) as string }]);
    }
  });
});

describe('Q-T6 참가자를 세우는 워커 스레드', () => {
  /** 차례가 없고 겹친 값이 셋 있는 참가자 n명 */
  const packedOf = (n: number): Uint8Array => {
    const packed = new Uint8Array(new SharedArrayBuffer((n + 3) * 32));
    for (let i = 0; i < n + 3; i++) packed.set(createHash('sha256').update(`member-${i % n}`).digest(), i * 32);
    return packed;
  };
  const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.compare(a, b) === 0;

  test('Q-T6 스레드가 세운 목록은 한 번에 세운 목록과 같고 입력을 바꾸지 않는다', SLOW, async () => {
    for (const n of [1_000, 70_000]) {
      const { orders, fallbacks } = maker();
      const packed = packedOf(n);
      const before = packed.slice();
      const sorted = await orders.sort(packed);
      expect(sorted.byteLength, `${n}명`).toBe(n * 32);
      expect(same(sorted, sortPacked(packed)), `${n}명`).toBe(true);
      expect(sorted.buffer, `${n}명: 루트를 세는 스레드가 함께 읽는다`).toBeInstanceOf(SharedArrayBuffer);
      expect(same(packed, before), `${n}명`).toBe(true);
      expect(fallbacks, `${n}명`).toEqual([]);
    }
  });

  test('Q-T6 65,536명부터 띄우고, 믿을 수 없으면 까닭을 알리고 주 스레드가 세운다', SLOW, async () => {
    const few = maker({ threadUrl: code('throw new Error("boom")') });
    await few.orders.sort(packedOf(65_532));
    expect(few.fallbacks).toEqual([]);
    const packed = packedOf(65_533);
    for (const [threadUrl, why] of [[code('throw new Error("boom")'), /boom/], [replying('new Uint8Array(33)'), /이어 붙인/], [replying('"x"'), /이어 붙인/]] as const) {
      const { orders, fallbacks } = maker({ threadUrl });
      expect(same(await orders.sort(packed), sortPacked(packed))).toBe(true);
      expect(fallbacks).toEqual([{ task: 'sort', members: 65_536, reason: expect.stringMatching(why) as string }]);
    }
  });
});

describe('Q-T6 순번이 정해진 참가자', () => {
  const hashes = ['0a1', '0a1f', 'fff', '000'].map((p) => p.padEnd(64, '7')).sort();
  // 순위 0이 셋째 자리, 1이 첫째, 2가 넷째, 3이 둘째
  const placed = new PlacedMembers(new Uint8Array(Buffer.from(hashes.join(''), 'hex')), Uint32Array.of(2, 0, 3, 1), 11);

  test('Q-T6 순위 차례로 번호를 주고 해시로 번호를 찾는다', () => {
    expect([...placed.entries()]).toEqual([2, 0, 3, 1].map((at, rank) => ({ tokenHash: hashes[at], seq: 11 + rank })));
    expect([...placed.hashes()]).toEqual(hashes);
    expect(hashes.map((h) => placed.seqOf(h))).toEqual([12, 14, 11, 13]);
    for (const p of ['00', '55', 'ff']) expect(placed.seqOf(p.repeat(32))).toBeUndefined();
  });

  test('Q-T6 앞자리 4,096개를 빠짐없이 내고 파일 안은 순위 차례이며 다시 돌 수 있다', () => {
    const files = new Map(placed.files);
    expect(files.size).toBe(4_096);
    expect(Object.entries(files.get('0a1')!)).toEqual([[hashes[2], 11], [hashes[1], 14]]);
    expect(files.get('000')).toEqual({ [hashes[0]!]: 12 });
    expect(files.get('fff')).toEqual({ [hashes[3]!]: 13 });
    expect([...files.values()].filter((f) => Object.keys(f).length > 0)).toHaveLength(3);
    expect(new Map(placed.files)).toEqual(files);
  });
});
