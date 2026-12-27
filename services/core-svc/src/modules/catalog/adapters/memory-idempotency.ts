// 메모리 멱등 기록(시험·로컬). 플랫폼 IdempotencyStore와 같은 답을 준다: 다른 지문은 422, 앞에서 끝난 요청은 결과 참조.
// 부르는 쪽이 같은 대상의 쓰기를 한 줄로 세우므로 처리 중(409)은 흉내 내지 않는다.
import { timingSafeEqual } from 'node:crypto';
import { idempotencyKeyReused } from '@peaket/platform';
import type { OnceSteps, RequestOnce } from '../domain/ports.js';

const scopeOf = (once: RequestOnce) => `${once.accountRef}\n${once.operation}\n${once.key}`;

export class MemoryIdempotency {
  readonly #records = new Map<string, { hash: Buffer; resultRef: string }>();

  find(once: RequestOnce): string | undefined {
    const seen = this.#records.get(scopeOf(once));
    if (!seen) return undefined;
    const hash = Buffer.from(once.requestHash);
    if (seen.hash.length !== hash.length || !timingSafeEqual(seen.hash, hash)) throw idempotencyKeyReused();
    return seen.resultRef;
  }

  /** commit은 기록을 적는 일을 업무 쓰기와 함께 미룰 때 쓴다(기본은 바로 적는다) */
  async run<T>(once: RequestOnce, steps: OnceSteps<T>, commit: (write: () => void) => void = (write) => write()): Promise<T> {
    const seen = this.find(once);
    if (seen !== undefined) return steps.replay(seen);
    const out = await steps.execute();
    commit(() => this.#records.set(scopeOf(once), { hash: Buffer.from(once.requestHash), resultRef: out.resultRef }));
    return out.value;
  }
}
