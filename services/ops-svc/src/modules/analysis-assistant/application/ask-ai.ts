// AI 하나를 정한 횟수만 부르고 쓴 돈을 센다(docs/features/analytics.md §8.6.6의 표).
import { costMicros } from '../domain/spend.js';
import type { AiClient, AiFailure, AiFormat, QuestionStore } from '../domain/ports.js';
import type { AiCall } from '../domain/question.js';

export type Purpose = AiCall['purpose'];

export const ROUTER_TIMEOUT_MS = 20_000;
export const SQL_TIMEOUT_MS = 40_000;
/** 지표 길과 SQL 길의 질문 하나의 마감 */
export const METRIC_DEADLINE_MS = 60_000;
export const SQL_DEADLINE_MS = 90_000;
/** 이만큼도 남지 않았으면 부르지 않는다. 답을 받기 전에 끊겨 돈만 든다 */
const WORTH_CALLING_MS = 3_000;

/** 다시 부르면 될 수 있는 실패. 키·잔액과 내용 심사는 다시 불러도 같다 */
const RETRYABLE: ReadonlySet<AiFailure> = new Set(['BUSY', 'TIMEOUT', 'UNUSABLE']);
export const isRetryable = (failure: AiFailure): boolean => RETRYABLE.has(failure);

export type Reply<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: AiFailure };

export interface AskOnce<T> {
  readonly purpose: Purpose;
  readonly rules: string;
  readonly message: string;
  readonly formats: readonly AiFormat[];
  /** 형식이 틀렸으면 undefined */
  readonly read: (format: string, value: unknown) => T | undefined;
}

/** 질문 하나가 AI를 부르는 자리. 부를 때마다 시간과 돈을 적는다 */
export class AiSession {
  readonly calls: AiCall[] = [];
  #deadlineMs: number;

  constructor(
    private readonly o: { questionId: string; store: Pick<QuestionStore, 'addCost'>; signal: AbortSignal; now: () => number; startedAtMs: number },
  ) {
    this.#deadlineMs = o.startedAtMs + METRIC_DEADLINE_MS;
  }

  /** SQL이 필요한 질문은 더 오래 기다린다 */
  extendForSql(): void {
    this.#deadlineMs = this.o.startedAtMs + SQL_DEADLINE_MS;
  }

  get signal(): AbortSignal {
    return this.o.signal;
  }

  canCall(): boolean {
    return !this.o.signal.aborted && this.#deadlineMs - this.o.now() >= WORTH_CALLING_MS;
  }

  async once<T>(client: AiClient, ask: AskOnce<T>): Promise<Reply<T>> {
    if (!this.canCall()) return { ok: false, failure: this.o.signal.aborted ? 'CANCELLED' : 'TIMEOUT' };
    const { purpose, read, ...request } = ask;
    const startedAt = this.o.now();
    const cap = purpose === 'WRITE_SQL' ? SQL_TIMEOUT_MS : ROUTER_TIMEOUT_MS;
    const reply = await client.ask({ ...request, signal: this.o.signal, timeoutMs: Math.min(cap, this.#deadlineMs - startedAt) });
    const value = reply.ok ? read(reply.format, reply.value) : undefined;
    const result: Reply<T> = reply.ok ? (value === undefined ? { ok: false, failure: 'UNUSABLE' } : { ok: true, value }) : { ok: false, failure: reply.failure };
    const cost = costMicros(client.model, reply.tokens);
    this.calls.push({
      purpose,
      model: client.model,
      result: result.ok ? 'OK' : result.failure,
      inputTokens: reply.tokens.input + reply.tokens.cachedInput + reply.tokens.cacheWrite,
      outputTokens: reply.tokens.output,
      costMicros: cost,
      tookMs: Math.round(this.o.now() - startedAt),
    });
    if (cost > 0) await this.o.store.addCost(this.o.questionId, purpose === 'WRITE_SQL' ? { routerMicros: 0, sqlMicros: cost } : { routerMicros: cost, sqlMicros: 0 });
    return result;
  }

  /** 다시 부르면 될 실패면 한 번 더 부른다 */
  async twice<T>(client: AiClient, ask: AskOnce<T>): Promise<Reply<T>> {
    const first = await this.once(client, ask);
    return first.ok || !isRetryable(first.failure) ? first : this.once(client, ask);
  }
}
