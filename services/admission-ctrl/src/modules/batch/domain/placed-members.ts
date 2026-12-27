// 순번이 정해진 참가자(ADR-0624). 100만 명의 글과 객체를 한꺼번에 만들지 않고, 결과를 쓰는 쪽이 하나씩 꺼낼 때 만든다.
// 그래서 결과 키 1,000개나 결과 파일 하나를 쓸 때마다 이벤트 루프가 다른 일을 한다.
import { type BatchEntry, HASH_BYTES, RESULT_PREFIX_LEN } from './ports.js';

/** 파일 앞자리(16진 세 자리 = 해시의 앞 12비트) */
const PREFIX_COUNT = 16 ** RESULT_PREFIX_LEN;

export class PlacedMembers {
  readonly size: number;
  readonly #bytes: Buffer;
  /** 정렬한 목록의 자리 → 순위 */
  readonly #rankOf: Uint32Array;

  /**
   * @param sorted 오름차순으로 이어 붙인 참가자 해시(겹침 없음)
   * @param order 순위 → 정렬한 목록의 자리
   * @param first 순위 0이 받는 번호
   */
  constructor(sorted: Uint8Array, private readonly order: Uint32Array, private readonly first: number) {
    this.size = sorted.byteLength / HASH_BYTES;
    this.#bytes = Buffer.from(sorted.buffer, sorted.byteOffset, sorted.byteLength);
    this.#rankOf = new Uint32Array(this.size);
    for (let rank = 0; rank < this.size; rank++) this.#rankOf[order[rank]!] = rank;
  }

  /** 순위 차례의 사람별 번호 */
  *entries(): Generator<BatchEntry> {
    for (let rank = 0; rank < this.size; rank++) yield { tokenHash: this.#hashAt(this.order[rank]!), seq: this.first + rank };
  }

  /** 해시 오름차순의 참가자 */
  *hashes(): Generator<string> {
    for (let at = 0; at < this.size; at++) yield this.#hashAt(at);
  }

  /** 참가자의 번호. 목록에 없으면 undefined */
  seqOf(tokenHash: string): number | undefined {
    const want = Buffer.from(tokenHash, 'hex');
    let low = 0;
    let high = this.size;
    while (low < high) {
      const mid = (low + high) >>> 1;
      const diff = this.#bytes.compare(want, 0, HASH_BYTES, mid * HASH_BYTES, (mid + 1) * HASH_BYTES);
      if (diff === 0) return this.first + this.#rankOf[mid]!;
      if (diff < 0) low = mid + 1;
      else high = mid;
    }
    return undefined;
  }

  /** 앞자리마다 파일 하나(빈 앞자리는 빈 표). 해시로 정렬돼 있어 같은 앞자리는 이웃한다. 파일 안은 순위 차례다. 여러 번 돌 수 있다 */
  readonly files: Iterable<readonly [string, Record<string, number>]> = { [Symbol.iterator]: () => this.#eachFile() };

  *#eachFile(): Generator<readonly [string, Record<string, number>]> {
    let at = 0;
    for (let prefix = 0; prefix < PREFIX_COUNT; prefix++) {
      const from = at;
      while (at < this.size && this.#bytes.readUInt16BE(at * HASH_BYTES) >>> 4 === prefix) at += 1;
      const body: Record<string, number> = {};
      for (const rank of this.#rankOf.slice(from, at).sort()) body[this.#hashAt(this.order[rank]!)] = this.first + rank;
      yield [prefix.toString(16).padStart(RESULT_PREFIX_LEN, '0'), body];
    }
  }

  #hashAt(at: number): string {
    return this.#bytes.toString('hex', at * HASH_BYTES, (at + 1) * HASH_BYTES);
  }
}
