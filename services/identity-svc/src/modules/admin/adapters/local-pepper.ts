// 로컬·CI의 관리자 비밀번호 페퍼(KMS 대신 설정의 키 값으로 HMAC-SHA256, BUILD_ORDER BOT-110). 운영은 KmsPepper다.
// 페퍼는 비밀번호 해시에 덧대는 서버 쪽 비밀 값이다. DB가 통째로 새도 페퍼 없이는 원문을 되살리기 어렵게 한다.
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { AdminPepper } from '../domain/ports.js';

export class LocalPepper implements AdminPepper {
  readonly #keys: Map<number, Buffer>;
  constructor(
    keys: Map<number, Buffer>,
    readonly writeVersion: number,
  ) {
    for (const [v, k] of keys) {
      if (!(Number.isInteger(v) && v > 0)) throw new Error('페퍼 판은 양의 정수다');
      if (k.length !== 32) throw new Error('페퍼 키는 32바이트다');
    }
    if (!keys.has(writeVersion)) throw new Error(`쓰기 판 ${writeVersion}의 페퍼 키가 없다`);
    this.#keys = new Map([...keys].map(([v, k]) => [v, Buffer.from(k)]));
  }

  has(version: number): boolean {
    return this.#keys.has(version);
  }

  async mac(version: number, message: Uint8Array): Promise<Buffer> {
    const k = this.#keys.get(version);
    if (!k) throw new Error(`페퍼 판 ${version}이(가) 없다`);
    return createHmac('sha256', k).update(message).digest();
  }

  async verify(version: number, message: Uint8Array, mac: Uint8Array): Promise<boolean> {
    if (!this.#keys.has(version)) return false;
    // 길이를 먼저 비교하는 것은 timingSafeEqual이 길이가 다르면 던지기 때문이다. 값 비교 자체는 시간이 일정하다.
    const want = await this.mac(version, message);
    return want.length === mac.length && timingSafeEqual(want, Buffer.from(mac));
  }

  /** 실수로 로그·직렬화에 실려도 키 값이 나가지 않게 한다 */
  toJSON(): string {
    return '[LocalPepper]';
  }
}
