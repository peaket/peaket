// 시험·로컬용 부스 코드 실패 제한(IR-11). 운영은 RedisBoothAttemptLimiter가 파드 사이를 함께 센다.
// 창(10분 [가정])이 지난 항목은 지워 오래 켜 둔 프로세스에서도 지도가 무한히 자라지 않게 한다.
import { BOOTH_FAILURE_LIMIT, BOOTH_FAILURE_WINDOW_MS, type BoothAttemptLimiter } from '../domain/booth.js';

interface Window {
  count: number;
  resetAtMs: number;
}

export class MemoryBoothAttemptLimiter implements BoothAttemptLimiter {
  readonly #byKey = new Map<string, Window>();

  /** 시험·점검용: 지금 센 키 수(창이 지난 항목은 allowed에서 지운다) */
  get size(): number {
    return this.#byKey.size;
  }

  #prune(nowMs: number): void {
    if (this.#byKey.size < 1024) return;
    for (const [key, w] of this.#byKey) if (w.resetAtMs <= nowMs) this.#byKey.delete(key);
  }

  async allowed(key: string, nowMs: number): Promise<boolean> {
    this.#prune(nowMs);
    const w = this.#byKey.get(key);
    return w === undefined || w.resetAtMs <= nowMs || w.count < BOOTH_FAILURE_LIMIT;
  }

  async failed(key: string, nowMs: number): Promise<void> {
    const w = this.#byKey.get(key);
    this.#byKey.set(key, w && w.resetAtMs > nowMs ? { count: w.count + 1, resetAtMs: w.resetAtMs } : { count: 1, resetAtMs: nowMs + BOOTH_FAILURE_WINDOW_MS });
  }

  async succeeded(key: string): Promise<void> {
    this.#byKey.delete(key);
  }
}
