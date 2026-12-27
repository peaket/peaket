// 로비·동시 도착 묶음 셔플의 재현 규격(ADR-0050 결정 7, docs/features/queue-admission.md §2·§3 '묶음의 첫 구현').
// 검증 화면(SCR-019)과 공개 스크립트(reference/shuffle.py)가 같은 결과를 내도록 바이트 단위로 정한다.
// - 토큰 해시·시드·비콘·머클 루트는 바이트(16진을 푼 32바이트), 회차 ID는 UTF-8 바이트다
// - 커밋 = SHA-256("PEAKET-shuffle-v1" ‖ 회차 ID ‖ 시드), 결합 키 K = SHA-256(시드 ‖ 비콘 ‖ 머클 루트 ‖ 회차 ID)
// - 난수는 SHA-256(K ‖ i) 블록(i는 0부터 세는 64비트 큰 끝)의 32비트 큰 끝 단어 여덟 개를 차례로 쓴다
// - Fisher–Yates는 뒤에서부터 j를 [0, i]에서 뽑고, 단어 r이 floor(2^32 ÷ (i+1)) × (i+1) 이상이면 버린다(편향 없는 거부 표본추출)
// - 머클 트리는 RFC 6962(잎 0x00, 노드 0x01, n보다 작은 가장 큰 2의 거듭제곱에서 나눔). 빈 목록은 SHA-256("")
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';

/** drand quicknet의 공개 값(3초 주기, 서명만으로 검증하는 unchained 체인, ADR-0231 결정 7). 체인·판을 바꾸면 커밋에 공시한 값도 바뀐다 */
export const DRAND_CHAIN = 'quicknet';
export const DRAND_CHAIN_HASH = '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971';
export const DRAND_GENESIS_MS = 1_692_803_367_000;
export const DRAND_PERIOD_MS = 3_000;
/** 목록 고정 뒤 기다리는 최소 시간 3초 [가정, Phase 2 2.4.1에서 확정] */
export const BEACON_MIN_DELAY_MS = 3_000;
export const drandRoundTimeMs = (round: number): number => DRAND_GENESIS_MS + (round - 1) * DRAND_PERIOD_MS;
/** 시각 atMs + minDelayMs 이후(같아도 된다)의 첫 라운드 */
export const drandRoundAfter = (atMs: number, minDelayMs: number = BEACON_MIN_DELAY_MS): number => Math.ceil((atMs + minDelayMs - DRAND_GENESIS_MS) / DRAND_PERIOD_MS) + 1;

/** 셔플 구간: 로비(`lobby`)와 동시 도착 묶음 번호(한 회차는 1) */
export type ShuffleGroup = 'lobby' | number;
/** 봉인의 용도 표시(KMS 암호화 컨텍스트의 purpose, 시험 대역의 AAD) */
export const SEAL_PURPOSE = 'peaket-shuffle-seed-v1';
/** 시드 봉인(queue-svc). 운영은 KMS Encrypt만 부른다(ADR-0239 결정 1). local·ci·demo는 TestSeedSealer */
export interface SeedSealer {
  seal(eventId: string, group: ShuffleGroup, seed: Uint8Array): Promise<string>;
}
/** 시드 봉인 풀기(admission-ctrl). 운영은 KMS Decrypt만 부른다(ADR-0239 결정 1) */
export interface SeedOpener {
  open(eventId: string, group: ShuffleGroup, sealed: string): Promise<Buffer>;
}
/** KMS 암호화 컨텍스트(문자열 값만 받는다). 다른 회차·구간의 봉인 값은 풀리지 않는다 */
export const sealContext = (eventId: string, group: ShuffleGroup): { purpose: string; eventId: string; group: string } => ({ purpose: SEAL_PURPOSE, eventId, group: String(group) });

/** 시험 봉인을 켜는 값(base64 32바이트 이상, 묶음 시험 시드·비콘과 같은 값, local·ci·demo만) */
export const TEST_SEAL_ENV = 'PEAKET_TEST_BATCH_RANDOMNESS';
const TEST_SEAL_ENVS = ['local', 'ci', 'demo'];

/** local·ci·demo의 시험 봉인: AES-256-GCM과 회차·구간을 묶은 AAD. 비밀을 아는 사람이 풀 수 있어 공정성 증명이 되지 않는다 */
export class TestSeedSealer implements SeedSealer, SeedOpener {
  readonly #key: Buffer;

  constructor(secret: Buffer) {
    if (secret.length < 32) throw new Error('시험 봉인 비밀은 32바이트 이상이다');
    this.#key = createHmac('sha256', secret).update('seed-sealer').digest();
  }

  static fromEnv(env: Record<string, string | undefined>): TestSeedSealer {
    if (!TEST_SEAL_ENVS.includes(env.PEAKET_ENV ?? '')) throw new Error('시험 봉인은 local·ci·demo에서만 켠다(운영은 KMS, ADR-0239)');
    const raw = env[TEST_SEAL_ENV];
    if (!raw) throw new Error(`${TEST_SEAL_ENV}가 없다(base64 32바이트 이상)`);
    return new TestSeedSealer(Buffer.from(raw, 'base64'));
  }

  async seal(eventId: string, group: ShuffleGroup, seed: Uint8Array): Promise<string> {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.#key, iv).setAAD(aadOf(eventId, group));
    const body = Buffer.concat([c.update(seed), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
  }

  async open(eventId: string, group: ShuffleGroup, sealed: string): Promise<Buffer> {
    const b = Buffer.from(sealed, 'base64');
    const d = createDecipheriv('aes-256-gcm', this.#key, b.subarray(0, 12)).setAAD(aadOf(eventId, group));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]);
  }
}

const aadOf = (eventId: string, group: ShuffleGroup): Buffer => Buffer.from(`${SEAL_PURPOSE}\0${eventId}\0${group}`, 'utf8');

/** 시드 공개: 오픈 60분 뒤(POL-005, ADR-0232 결정 7) */
export const SEED_REVEAL_AFTER_MS = 60 * 60_000;

/** 알고리즘 판(커밋과 함께 공시한다) */
export const ALGORITHM = 'v1';
const COMMIT_DOMAIN = Buffer.from('PEAKET-shuffle-v1', 'utf8');
const LEAF = Buffer.from([0x00]);
const NODE = Buffer.from([0x01]);
const TWO32 = 2 ** 32;

const sha256 = (...parts: Uint8Array[]): Buffer => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest();
};

/**
 * 시드만 쓰는 비상 셔플(RB-35)을 받는 멈춤 이유. 정본(ADR-0050 결정 7)은 비콘 지연만 대상으로 한다.
 * 목록은 여기 하나이고, 적용·게시 직전 재검증(admission-ctrl)과 공시(queue-svc)가 모두 이 값을 본다(ADR-0239 결정 9)
 */
export const EMERGENCY_STOP_REASONS: readonly string[] = ['beacon'];
export const isEmergencyStopReason = (reason: unknown): boolean => typeof reason === 'string' && EMERGENCY_STOP_REASONS.includes(reason);

/** 시드만 쓰는 비상 셔플(RB-35, ADR-0239 결정 11)의 비콘 값 자리에 넣는 고정값. 재현 규격의 입력 길이를 그대로 둔다 */
export const EMERGENCY_BEACON: Buffer = sha256(Buffer.from('PEAKET-shuffle-v1-no-beacon', 'utf8'));

/** 커밋: SHA-256("PEAKET-shuffle-v1" ‖ 회차 ID ‖ 시드). 목록을 고정하기 전에 공시하는 값이다 */
export function commitment(eventId: string, seed: Uint8Array): Buffer {
  return sha256(COMMIT_DOMAIN, Buffer.from(eventId, 'utf8'), seed);
}

/**
 * 정렬한 잎(토큰 해시 바이트)의 머클 루트. 아래에서 위로 둘씩 묶고 짝이 없는 끝 마디는 그대로 올린다.
 * 이 방식은 RFC 6962의 '가장 큰 2의 거듭제곱에서 나누기'와 같은 값을 낸다(참조 구현과 견주는 시험)
 */
export function merkleRoot(sortedLeaves: readonly Uint8Array[]): Buffer {
  if (sortedLeaves.length === 0) return sha256();
  return foldRoots(sortedLeaves.map((l) => sha256(LEAF, l)));
}

/**
 * 같은 크기(2의 거듭제곱)로 자른 부분 나무의 루트들을 조각 차례로 받아 전체 루트로 합친다(ADR-0459 결정 3). 마지막 조각만 작아도 된다.
 * 크기가 2의 거듭제곱이 아니면 RFC 6962의 나누는 자리와 달라 루트가 달라진다
 */
export function foldRoots(digests: readonly Uint8Array[]): Buffer {
  if (digests.length === 0) throw new RangeError('합칠 부분 루트가 없다');
  let level = digests;
  while (level.length > 1) {
    const next: Uint8Array[] = [];
    for (let i = 0; i < level.length; i += 2) next.push(i + 1 < level.length ? sha256(NODE, level[i]!, level[i + 1]!) : level[i]!);
    level = next;
  }
  return Buffer.from(level[0]!);
}

/** 결합 키 K: SHA-256(시드 ‖ 비콘 ‖ 머클 루트 ‖ 회차 ID). 이 키의 단어 흐름으로 섞는다 */
export function combinedKey(seed: Uint8Array, beacon: Uint8Array, root: Uint8Array, eventId: string): Buffer {
  return sha256(seed, beacon, root, Buffer.from(eventId, 'utf8'));
}

/** 32비트 큰 끝 단어의 흐름: SHA-256(K ‖ u64be(i)) 블록마다 여덟 개, i는 0부터 */
export function* wordStream(key: Uint8Array): Generator<number> {
  const counter = Buffer.alloc(8);
  for (let i = 0n; ; i++) {
    counter.writeBigUInt64BE(i);
    const block = sha256(key, counter);
    for (let o = 0; o < 32; o += 4) yield block.readUInt32BE(o);
  }
}

/** 편향 없는 Fisher–Yates. 입력은 바꾸지 않고 섞은 사본을 돌려준다 */
export function shuffle<T>(items: readonly T[], key: Uint8Array): T[] {
  return shuffleWith(items, wordsOf(key));
}

/** 0부터 count - 1까지의 자리를 섞은 값: 순위 → 정렬한 목록의 자리. 같은 키면 shuffle과 같은 차례다. 스레드 사이를 복사 없이 옮기게 형식 배열로 준다(ADR-0624) */
export function shuffleOrder(count: number, key: Uint8Array): Uint32Array<ArrayBuffer> {
  const order = Uint32Array.from({ length: count }, (_, i) => i);
  swapInPlace(order, wordsOf(key));
  return order;
}

const wordsOf = (key: Uint8Array): (() => number) => {
  const w = wordStream(key);
  return () => w.next().value as number;
};

/** 단어를 주는 함수로 섞는다. 거부 표본추출은 2^32분의 몇 확률이라 시험은 이 함수에 고른 단어를 넣어 일으킨다 */
export function shuffleWith<T>(items: readonly T[], next: () => number): T[] {
  const a = [...items];
  swapInPlace(a, next);
  return a;
}

function swapInPlace<T>(a: { readonly length: number; [i: number]: T }, next: () => number): void {
  for (let i = a.length - 1; i > 0; i--) {
    const bound = i + 1;
    const limit = Math.floor(TWO32 / bound) * bound;
    let r = next();
    while (r >= limit) r = next();
    const j = r % bound;
    const t = a[i]!;
    a[i] = a[j]!;
    a[j] = t;
  }
}

/** 셔플 전 배열: 토큰 해시(16진 소문자)의 오름차순. 바이트 순서와 같다 */
export function sortHashes(hexes: readonly string[]): string[] {
  return [...hexes].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
}

/** 토큰 해시 하나의 바이트 수(SHA-256) */
const HASH_BYTES = 32;
/** 배정밀도 수가 정확히 담는 정수의 비트 수. 정렬 열쇠 = 해시 앞자리 ‖ 자리 번호를 이 안에 넣는다 */
const KEY_BITS = 53;
const PREFIX_BITS = 32;

const bufferOver = (b: Uint8Array): Buffer => Buffer.from(b.buffer, b.byteOffset, b.byteLength);

/**
 * 32바이트씩 이어 붙인 해시를 바이트 오름차순으로 세우고 겹친 값을 하나로 줄인 사본(ADR-0459 결정 3). 차례는 sortHashes와 같다.
 * 결과는 작업 스레드가 베끼지 않고 함께 읽게 SharedArrayBuffer 위에 둔다. 입력은 바꾸지 않는다
 */
export function sortPacked(packed: Uint8Array): Uint8Array {
  if (packed.byteLength % HASH_BYTES !== 0) throw new RangeError(`이어 붙인 해시의 길이(${packed.byteLength})가 ${HASH_BYTES}의 배수가 아니다`);
  const n = packed.byteLength / HASH_BYTES;
  const b = bufferOver(packed);
  // 해시 앞 32비트와 자리 번호를 수 하나로 묶으면 형식 배열의 수 정렬로 끝난다(비교 함수를 부르지 않는다). 자리 번호가 커서 다 못 담으면 앞자리를 줄인다
  const indexBits = Math.ceil(Math.log2(Math.max(n, 1)));
  const droppedBits = Math.max(0, indexBits + PREFIX_BITS - KEY_BITS);
  const indexSpan = 2 ** indexBits;
  const order = new Float64Array(n);
  for (let i = 0; i < n; i++) order[i] = (b.readUInt32BE(i * HASH_BYTES) >>> droppedBits) * indexSpan + i;
  order.sort();

  const compareAt = (x: number, y: number): number => b.compare(b, y * HASH_BYTES, (y + 1) * HASH_BYTES, x * HASH_BYTES, (x + 1) * HASH_BYTES);
  const prefixAt = (k: number): number => Math.floor(order[k]! / indexSpan);
  const kept = new Uint32Array(n);
  let count = 0;
  for (let from = 0; from < n; ) {
    const prefix = prefixAt(from);
    let to = from + 1;
    while (to < n && prefixAt(to) === prefix) to += 1;
    if (to - from === 1) {
      kept[count++] = order[from]! % indexSpan;
    } else {
      // 앞자리가 같은 값들만 32바이트를 모두 견준다. 겹친 값은 언제나 이 안에서 이웃한다
      const run = Array.from(order.subarray(from, to), (key) => key % indexSpan).sort(compareAt);
      for (const [k, at] of run.entries()) if (k === 0 || compareAt(run[k - 1]!, at) !== 0) kept[count++] = at;
    }
    from = to;
  }
  const out = new Uint8Array(new SharedArrayBuffer(count * HASH_BYTES));
  for (let i = 0; i < count; i++) out.set(packed.subarray(kept[i]! * HASH_BYTES, (kept[i]! + 1) * HASH_BYTES), i * HASH_BYTES);
  return out;
}

/** 이어 붙인 해시를 16진 소문자 64자씩 푼다 */
export function unpackHashes(packed: Uint8Array): string[] {
  const b = bufferOver(packed);
  return Array.from({ length: Math.floor(b.length / HASH_BYTES) }, (_, i) => b.toString('hex', i * HASH_BYTES, (i + 1) * HASH_BYTES));
}

export { PLAIN_FIFO_ENV, plainFifoFromEnv } from './plain-fifo.js';
