// 시험용 후보 중복 표시(F-04-21-consume, 계획 §3.2·§6.1). Valkey의 tr:rc:{eventKey}와 같은 10분 만료 규칙을 메모리로 둔다.
import type { Clock } from '@peaket/platform';
import { REASSESS_WINDOW_MS } from '../domain/reassess-ports.js';
import type { CandidateDedupe } from '../domain/reassess-ports.js';

export class MemoryCandidateDedupe implements CandidateDedupe {
  readonly #until = new Map<string, number>();

  constructor(private readonly clock: Clock) {}

  async has(eventKey: string): Promise<boolean> {
    const until = this.#until.get(eventKey);
    if (until === undefined) return false;
    if (this.clock.now() >= until) {
      this.#until.delete(eventKey);
      return false;
    }
    return true;
  }

  async mark(eventKey: string): Promise<void> {
    this.#until.set(eventKey, this.clock.now() + REASSESS_WINDOW_MS);
  }
}
