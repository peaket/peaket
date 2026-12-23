// 확인 스캔 대기(offline-gate §9.1): 켠 뒤 다음 한 번에만 적용되고 60초 [가정]가 지나면 풀린다.

export type ScanMode = 'ENTRY' | 'VERIFY';

export const VERIFY_WINDOW_MS = 60_000;

export class VerifyMode {
  #armedAtMs: number | undefined;

  arm(nowMs: number): void {
    this.#armedAtMs = nowMs;
  }

  /** 60,000ms 정각에는 이미 풀려 있다 */
  active(nowMs: number): boolean {
    return this.#armedAtMs !== undefined && nowMs - this.#armedAtMs < VERIFY_WINDOW_MS;
  }

  cancel(): void {
    this.#armedAtMs = undefined;
  }

  /** 이번 스캔의 방식을 주고 대기를 푼다 */
  take(nowMs: number): ScanMode {
    const mode: ScanMode = this.active(nowMs) ? 'VERIFY' : 'ENTRY';
    this.cancel();
    return mode;
  }
}
