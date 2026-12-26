// 확인 스캔 대기(offline-gate §9.1): 켠 뒤 다음 한 번에만 적용되고 60초 [가정]가 지나면 풀린다.

export type ScanMode = 'ENTRY' | 'VERIFY';

export const VERIFY_WINDOW_MS = 60_000;

export class VerifyMode {
  #armedAtMs: number | undefined;
  /** 마지막 take가 쓴 대기의 켠 시각. 그 뒤 켜거나 끄면 되돌릴 것이 없다 */
  #takenAtMs: number | undefined;

  arm(nowMs: number): void {
    this.#armedAtMs = nowMs;
    this.#takenAtMs = undefined;
  }

  /** 60,000ms 정각에는 이미 풀려 있다 */
  active(nowMs: number): boolean {
    return this.#armedAtMs !== undefined && nowMs - this.#armedAtMs < VERIFY_WINDOW_MS;
  }

  cancel(): void {
    this.#armedAtMs = undefined;
    this.#takenAtMs = undefined;
  }

  /** readAtMs에 읽은 프레임의 방식. 확인 스캔이면 대기를 쓴다. 켜기 전에 읽은 프레임은 입장이고 대기는 남는다 */
  take(readAtMs: number): ScanMode {
    this.#takenAtMs = undefined;
    if (this.#armedAtMs === undefined || readAtMs < this.#armedAtMs || !this.active(readAtMs)) return 'ENTRY';
    this.#takenAtMs = this.#armedAtMs;
    this.#armedAtMs = undefined;
    return 'VERIFY';
  }

  /** 판정하지 못한 확인 스캔(다시 찍기)을 되돌린다. 남은 시간은 처음 켠 때부터 센 그대로다 */
  restore(): void {
    if (this.#takenAtMs !== undefined) this.#armedAtMs = this.#takenAtMs;
    this.#takenAtMs = undefined;
  }
}
