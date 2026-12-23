// 시험·로컬용 회차 목록 받기 한도(offline-gate §6.3). 운영은 RedisPackageRateLimiter가 파드 사이를 함께 센다.
import type { PackageRateLimiter } from '../domain/ports.js';
import { SCANNER_PACKAGE_LIMIT, SCANNER_PACKAGE_WINDOW_MS } from '../domain/scanner-gate.js';

/** 창이 이만큼 쌓이면 끝난 창을 지운다(오래 켜 둔 프로세스에서 지도가 끝없이 자라지 않게) */
const PRUNE_AT = 1024;

interface Window {
  count: number;
  endsAtMs: number;
}

export class MemoryPackageRateLimiter implements PackageRateLimiter {
  readonly #windows = new Map<string, Window>();

  async take(i: { eventId: string; deviceId: string; nowMs: number }): Promise<{ allowed: true } | { allowed: false; retryAfterSec: number }> {
    if (this.#windows.size >= PRUNE_AT) for (const [key, w] of this.#windows) if (w.endsAtMs <= i.nowMs) this.#windows.delete(key);
    const key = `${i.eventId}:${i.deviceId}`;
    const open = this.#windows.get(key);
    const window = open && open.endsAtMs > i.nowMs ? open : { count: 0, endsAtMs: i.nowMs + SCANNER_PACKAGE_WINDOW_MS };
    window.count++;
    this.#windows.set(key, window);
    if (window.count <= SCANNER_PACKAGE_LIMIT) return { allowed: true };
    return { allowed: false, retryAfterSec: Math.ceil((window.endsAtMs - i.nowMs) / 1000) };
  }
}
