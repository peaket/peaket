/**
 * 토큰 버킷(token bucket) 방식의 레이트 리밋 예제.
 *
 * 버킷에는 정해진 수만큼 토큰이 담긴다. 요청이 올 때마다 토큰 하나를 꺼내고,
 * 토큰이 없으면 요청을 거절한다. 토큰은 시간이 지나면 일정한 속도로 다시 채워진다.
 * 그래서 짧은 순간에는 버킷 크기만큼 몰아서 통과시키고, 오래 보면 정해진 속도로 제한한다.
 *
 * 실행: node ./docs/study/examples/26-rate-limit.ts
 */

class TokenBucket {
  private readonly capacity: number;
  private readonly refillPerSecond: number;
  private tokens: number;
  private lastRefillMs: number;

  constructor(capacity: number, refillPerSecond: number, nowMs: number) {
    this.capacity = capacity;
    this.refillPerSecond = refillPerSecond;
    this.tokens = capacity;
    this.lastRefillMs = nowMs;
  }

  /** 지금 시각에 요청 하나를 받아도 되는지 판정한다. */
  tryTake(nowMs: number): boolean {
    const elapsedMs = nowMs - this.lastRefillMs;
    const refilled = (elapsedMs / 1000) * this.refillPerSecond;
    this.tokens = Math.min(this.capacity, this.tokens + refilled);
    this.lastRefillMs = nowMs;

    if (this.tokens < 1) {
      return false;
    }

    this.tokens -= 1;
    return true;
  }

  get remaining(): number {
    return Math.floor(this.tokens * 100) / 100;
  }
}

const capacity = 3;
const refillPerSecond = 1;
const bucket = new TokenBucket(capacity, refillPerSecond, 0);

for (let index = 0; index < 6; index += 1) {
  const nowMs = index * 500;
  const allowed = bucket.tryTake(nowMs);
  const result = allowed ? "통과" : "거절(429)";
  console.log(
    `${String(nowMs).padStart(4)}ms 요청 ${index + 1}: ${result}, 남은 토큰 ${bucket.remaining}`,
  );
}
