// F-06-6 GAT-250 대행사 초당 한도 토큰 버킷. 대행사 계약 값(ratePerSec)을 넘으면 대행사를 부르지 않고
// 우리 쪽 한도 거절(MailLocalRateLimited·SmsLocalRateLimited)로 돌려준다. 워커는 시도로 세지 않고 1초 [가정] 뒤로 미룬다
// (F-06-9-load, notify §4.1 '부하를 받는 워커 바퀴'). 시계는 주입해 시험에서 기다리지 않는다.
export class RefillingRateLimiter {
  #tokens: number;
  #lastMs: number;

  constructor(private readonly o: { ratePerSec: number; clock: () => number }) {
    if (!Number.isInteger(o.ratePerSec) || o.ratePerSec <= 0) throw new Error('ratePerSec는 1 이상 정수여야 합니다');
    this.#tokens = o.ratePerSec;
    this.#lastMs = o.clock();
  }

  /** 1초 창에 ratePerSec개까지 true. 시간이 지나면 초당 ratePerSec 비율로 다시 채운다 */
  take(): boolean {
    const now = this.o.clock();
    const elapsed = Math.max(0, now - this.#lastMs);
    this.#lastMs = now;
    this.#tokens = Math.min(this.o.ratePerSec, this.#tokens + (elapsed * this.o.ratePerSec) / 1_000);
    if (this.#tokens < 1) return false;
    this.#tokens -= 1;
    return true;
  }
}
