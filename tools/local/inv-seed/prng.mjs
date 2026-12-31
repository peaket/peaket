// 고정 시드 의사난수(xoshiro128**). 정본: docs/features/forensic-replay.md §5.5·§8 FX-T1.
// 32비트 정수 연산과 Math.imul만 쓴다. 실행 중 난수·시계를 쓰지 않는다(린트가 막는다).
// 같은 시드 문자열은 네 낱말 상태로 바뀌고, 같은 상태는 같은 열을 낸다.

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const SALTS = [0x9e3779b9, 0x85ebca6b, 0xc2b2ae35, 0x27d4eb2f];

/** 문자열을 128비트(네 낱말) 상태로 바꾼다. FNV-1a를 낱말마다 다른 소금으로 돌린다 */
export function hashSeed(text) {
  return SALTS.map((salt) => {
    let h = (FNV_OFFSET ^ salt) >>> 0;
    for (let i = 0; i < text.length; i += 1) {
      h = (h ^ text.charCodeAt(i)) >>> 0;
      h = Math.imul(h, FNV_PRIME) >>> 0;
    }
    return h;
  });
}

function rotl(value, bits) {
  return ((value << bits) | (value >>> (32 - bits))) >>> 0;
}

export class Xoshiro128 {
  #s;

  /** @param {string | readonly number[]} seed 시드 글이나 네 낱말 상태 */
  constructor(seed) {
    const state = typeof seed === 'string' ? hashSeed(seed) : seed;
    if (state.length !== 4) throw new Error('xoshiro128** 시드는 네 낱말이어야 한다');
    const words = state.map((w) => w >>> 0);
    // 네 낱말이 모두 0이면 0만 나오므로 정해 둔 상태로 바꾼다
    this.#s = words.every((w) => w === 0) ? [0x9e3779b9, 0x243f6a88, 0xb7e15162, 0xdeadbeef] : words;
  }

  nextUint32() {
    const s = this.#s;
    const result = Math.imul(rotl(Math.imul(s[1], 5), 7), 9) >>> 0;
    const t = (s[1] << 9) >>> 0;
    s[2] = (s[2] ^ s[0]) >>> 0;
    s[3] = (s[3] ^ s[1]) >>> 0;
    s[1] = (s[1] ^ s[2]) >>> 0;
    s[0] = (s[0] ^ s[3]) >>> 0;
    s[2] = (s[2] ^ t) >>> 0;
    s[3] = rotl(s[3], 11);
    return result;
  }

  /** 0 이상 1 미만. 위 24비트만 쓴다 */
  nextUnit() {
    return (this.nextUint32() >>> 8) / 0x1000000;
  }

  /** 0 이상 maxExclusive 미만의 정수. 나머지 편향을 거절 표본으로 없앤다 */
  nextInt(maxExclusive) {
    if (!Number.isInteger(maxExclusive) || maxExclusive <= 0 || maxExclusive > 0x100000000) {
      throw new Error('nextInt 상한은 1 이상 2^32 이하의 정수여야 한다');
    }
    const limit = 0x100000000 - (0x100000000 % maxExclusive);
    let value = this.nextUint32();
    while (value >= limit) value = this.nextUint32();
    return value % maxExclusive;
  }
}
