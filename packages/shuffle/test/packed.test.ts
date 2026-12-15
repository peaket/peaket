// 이어 붙인 해시(32바이트씩)로 정렬하고 나눠 센 머클 루트(ADR-0459 결정 3, docs/features/queue-admission.md §2 '루트를 공시할 시간').
// 정답은 지금 쓰는 sortHashes·merkleRoot와 독립 참조 구현(reference/shuffle.py)이다. 루트 값은 공시 약속이라 한 글자도 바뀌면 안 된다.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { foldRoots, merkleRoot, sortHashes, sortPacked, unpackHashes } from '../src/index.js';

const v = JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url), 'utf8')) as { tokens: string[]; roots: Record<string, string> };
const bytes = (h: string): Buffer => Buffer.from(h, 'hex');
const pack = (hexes: readonly string[]): Uint8Array => new Uint8Array(Buffer.concat(hexes.map(bytes)));
/** 시험용 참가자 해시. 아래 REFERENCE_ROOTS도 이 식으로 만든 목록이다 */
const member = (i: number): string => createHash('sha256').update(`member-${i}`).digest('hex');
const membersOf = (n: number): string[] => Array.from({ length: n }, (_, i) => member(i));
const chunksOf = <T>(list: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
/** 조각마다 따로 센 부분 나무의 루트 */
const pieceRoots = (leaves: readonly Buffer[], size: number): Buffer[] => chunksOf(leaves, size).map((piece) => merkleRoot(piece));

/** 정렬한 해시 하나를 자리마다 바꿔 가며 앞자리가 같은 값들을 만든다 */
const withByte = (hex: string, at: number, value: number): string => {
  const b = bytes(hex);
  b[at] = value;
  return b.toString('hex');
};

test('Q-T6 이어 붙인 해시의 정렬은 16진 정렬과 같고 겹친 값은 하나다', () => {
  const base = 'a1b2c3d0'.repeat(8);
  const cases: Record<string, string[]> = {
    '0개': [],
    '1개': [member(1)],
    '2개(거꾸로)': sortHashes([member(1), member(2)]).reverse(),
    '2개(같은 값)': [member(1), member(1)],
    '1,000개': membersOf(1_000),
    '이미 정렬된 값': sortHashes(membersOf(1_000)),
    '거꾸로 된 값': sortHashes(membersOf(1_000)).reverse(),
    // 앞 28비트가 같고 그 뒤 4비트만 다르다
    '앞 28비트가 같음': [0xdf, 0xd0, 0xd8, 0xd1, 0xd7].map((b) => withByte(base, 3, b)),
    // 앞 31비트가 같고 32번째 비트만 다르다. 뒤쪽 바이트는 순서를 거꾸로 당긴다
    '앞 31비트가 같음': [withByte(withByte(base, 3, 0xd1), 31, 0x00), withByte(withByte(base, 3, 0xd0), 31, 0xff)],
    // 앞 4·6·8바이트가 같고 그다음 바이트에서 갈린다. 앞자리만 열쇠로 쓰고 다시 견주지 않으면 틀린다
    '앞 4·6·8바이트가 같음': [4, 6, 8].flatMap((at) => [0xff, 0x00, 0x80, 0x7f].map((b) => withByte(base, at, b))),
    '마지막 바이트만 다름': Array.from({ length: 256 }, (_, i) => withByte(base, 31, (i * 167) % 256)),
    '떨어져 있는 겹친 값 셋': [member(7), ...membersOf(5), member(7), ...membersOf(3), member(7)],
    // 부호 있는 수로 견주면 0x80 이상이 앞으로 온다
    '첫 바이트 경계': [0x80, 0x7f, 0xff, 0x00, 0x01].map((b) => withByte(base, 0, b)),
  };
  for (const [name, hexes] of Object.entries(cases)) {
    const input = pack(hexes);
    const before = input.slice();
    const sorted = sortPacked(input);
    const want = sortHashes([...new Set(hexes)]);
    expect(unpackHashes(sorted), name).toEqual(want);
    expect(sorted.byteLength, name).toBe(want.length * 32);
    expect(input, `${name}: 입력을 바꾸지 않는다`).toEqual(before);
    // 작업 스레드가 베끼지 않고 함께 읽는다
    expect(sorted.buffer, name).toBeInstanceOf(SharedArrayBuffer);
    expect(sorted.buffer, name).not.toBe(input.buffer);
  }
}, 60_000);

test('Q-T6 이어 붙인 해시가 버퍼 가운데에서 시작해도 그 구간만 정렬한다', () => {
  // Buffer는 공용 버퍼의 어느 자리에서든 시작할 수 있다(4의 배수가 아닌 자리 포함)
  const hexes = membersOf(50);
  const wide = new Uint8Array(5 + 50 * 32 + 7).fill(0xee);
  wide.set(pack(hexes), 5);
  expect(unpackHashes(sortPacked(wide.subarray(5, 5 + 50 * 32)))).toEqual(sortHashes(hexes));
  // 정렬한 값의 일부만 봐도 그 구간만 푼다
  const sorted = sortPacked(pack(hexes));
  expect(unpackHashes(sorted.subarray(32, 96))).toEqual(sortHashes(hexes).slice(1, 3));
});

test('Q-T6 길이가 32의 배수가 아니면 던진다', () => {
  for (const n of [31, 33, 63]) expect(() => sortPacked(new Uint8Array(n)), `${n}바이트`).toThrow(RangeError);
});

test('Q-T6 나눠 센 루트는 참조 구현과 같다', () => {
  const counts = Object.entries(v.roots).filter(([n]) => n !== '0');
  expect(counts.map(([n]) => Number(n))).toEqual([1, 2, 3, 5, 7, 8]);
  for (const [n, want] of counts) {
    const leaves = v.tokens.slice(0, Number(n)).map(bytes);
    for (const size of [1, 2, 4, 8]) expect(foldRoots(pieceRoots(leaves, size)).toString('hex'), `잎 ${n}개, 조각 ${size}`).toBe(want);
  }
  // 홀수 조각, 마지막 조각이 하나뿐인 경우까지 모든 수를 본다
  const leaves = sortHashes(membersOf(70)).map(bytes);
  for (let n = 1; n <= leaves.length; n++) {
    const part = leaves.slice(0, n);
    const want = merkleRoot(part).toString('hex');
    for (const size of [1, 2, 4, 8, 16]) expect(foldRoots(pieceRoots(part, size)).toString('hex'), `잎 ${n}개, 조각 ${size}`).toBe(want);
  }
});

test('Q-T6 부분 루트를 합치는 함수는 빈 목록을 거절하고 입력을 바꾸지 않는다', () => {
  expect(() => foldRoots([])).toThrow(RangeError);
  const pieces = pieceRoots(membersOf(5).map(bytes), 1);
  const before = pieces.map((p) => p.toString('hex'));
  foldRoots(pieces);
  expect(pieces.map((p) => p.toString('hex'))).toEqual(before);
  // 하나면 그 값 그대로다(다시 해시하지 않는다)
  expect(foldRoots([pieces[0]!]).toString('hex')).toBe(before[0]);
});

/** reference/shuffle.py의 mth()로 센 루트(정렬한 sha256('member-{i}') n개, 2026-12-14). merkleRoot를 고쳐도 공시 값이 그대로인지 본다 */
const REFERENCE_ROOTS: Record<number, string> = {
  4_095: '4e35ac9343ad45429f0951a2a589b9edfd18c6dd46c520dd1898cc2b03a69c78',
  4_096: 'd0af1452b2be59c2fb65cb2e692ea2c9c3b006bbd8479aa73cd65bc47cf5ddff',
  16_385: 'ff0635c62abac242a1462b2daed9bb76253f2530e6d9613ab905e6faea879133',
  40_000: 'd3678aa7e98b794eff5886d8ef19eae47accf4a61612bda3587d2a624518a5af',
};

test('Q-T6 큰 목록도 한 번에 센 루트와 16,384명씩 나눠 센 루트가 참조 구현의 값과 글자까지 같다', () => {
  for (const [n, want] of Object.entries(REFERENCE_ROOTS)) {
    const leaves = unpackHashes(sortPacked(pack(membersOf(Number(n))))).map(bytes);
    expect(merkleRoot(leaves).toString('hex'), `${n}명 한 번에`).toBe(want);
    expect(foldRoots(pieceRoots(leaves, 16_384)).toString('hex'), `${n}명 나눠서`).toBe(want);
  }
}, 60_000);
