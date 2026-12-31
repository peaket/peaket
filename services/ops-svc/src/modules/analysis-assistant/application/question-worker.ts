// 접수한 질문을 요청과 따로 뒤에서 돌린다(docs/features/analytics.md §8.6.1). 맡은 파드가 멈추면 다시 돌리지 않고 실패로 보인다.
import { AsyncLocalStorage } from 'node:async_hooks';
import type { AssistantSignals, QuestionStore } from '../domain/ports.js';
import type { Outcome, Question, RunNotes } from '../domain/question.js';
import type { Permission, Solved } from './answer-question.js';

/** 다른 파드에서 [중지]를 눌렀는지 보는 간격 */
const CANCEL_CHECK_MS = 1_000;
const NO_NOTES: RunNotes = { calls: [], usedSqlWriter: false, sqlRewrites: 0, refusedSql: null, refusedReason: null, pickedByServer: false };

export interface WorkerDeps {
  readonly questions: Pick<QuestionStore, 'finish' | 'isRunning'>;
  readonly solver: { solve(question: Question, permission: Permission, signal: AbortSignal): Promise<Solved> };
  readonly signals: AssistantSignals;
  readonly onError: (error: unknown) => void;
  readonly now: () => number;
}

export class QuestionWorker {
  readonly #running = new Map<string, AbortController>();
  /** 만들 때의 맥락. 요청 안에서 시작해도 요청의 남은 시간(15초)에 걸리지 않는다 */
  readonly #outsideRequest = AsyncLocalStorage.snapshot();

  constructor(private readonly d: WorkerDeps) {}

  start(question: Question, permission: Permission): Promise<void> {
    return this.#outsideRequest(() => this.#run(question, permission));
  }

  /** 이 파드가 맡았으면 곧바로 끊는다. 다른 파드의 것은 그 파드가 1초 안에 알아챈다 */
  stop(questionId: string): void {
    this.#running.get(questionId)?.abort();
  }

  stopAll(): void {
    for (const controller of this.#running.values()) controller.abort();
  }

  async #run(question: Question, permission: Permission): Promise<void> {
    const controller = new AbortController();
    this.#running.set(question.questionId, controller);
    const watch = setInterval(() => void this.#checkCancelled(question.questionId, controller), CANCEL_CHECK_MS);
    try {
      const { outcome, notes } = await this.#solve(question, permission, controller.signal);
      if (controller.signal.aborted) return;
      const saved = await this.d.questions.finish(question.questionId, outcome, notes, this.d.now());
      if (saved) this.d.signals.answered(eventOf(question, outcome, notes, this.d.now()));
    } catch (error) {
      this.d.onError(error);
    } finally {
      clearInterval(watch);
      this.#running.delete(question.questionId);
    }
  }

  async #solve(question: Question, permission: Permission, signal: AbortSignal): Promise<Solved> {
    try {
      return await this.d.solver.solve(question, permission, signal);
    } catch (error) {
      if (!signal.aborted) this.d.onError(error);
      return { outcome: { status: 'FAILED' }, notes: NO_NOTES };
    }
  }

  async #checkCancelled(questionId: string, controller: AbortController): Promise<void> {
    try {
      if (!(await this.d.questions.isRunning(questionId))) controller.abort();
    } catch {
      // DB가 잠깐 끊겨도 답은 계속 만든다. 멈춘 질문이면 finish가 저장하지 않는다
    }
  }
}

/** §16의 운영 사건. 질문 글과 SQL은 싣지 않는다 */
function eventOf(question: Question, outcome: Outcome, notes: RunNotes, nowMs: number): Readonly<Record<string, string | number | boolean | null>> {
  const answer = outcome.status === 'ANSWERED' ? outcome.answer : undefined;
  const sum = (pick: (c: RunNotes['calls'][number]) => number): number => notes.calls.reduce((n, c) => n + pick(c), 0);
  return {
    questionId: question.questionId,
    eventId: question.eventId,
    result: outcome.status,
    reason: outcome.status === 'CANNOT_ANSWER' ? outcome.cannot.reason : null,
    refusedReason: notes.refusedReason,
    source: answer?.provenance.source ?? null,
    usedSqlWriter: notes.usedSqlWriter,
    pickedByServer: notes.pickedByServer,
    isPilot: question.isPilot,
    tierTotals: answer?.provenance.tierTotals ?? null,
    hasUntranslatedCondition: answer?.provenance.hasUntranslatedCondition ?? false,
    sqlRewrites: notes.sqlRewrites,
    isEmpty: answer ? answer.table.rows.length === 0 : false,
    template: answer?.blocks[0]?.template ?? null,
    tookMs: nowMs - question.askedAtMs,
    inputTokens: sum((c) => c.inputTokens),
    outputTokens: sum((c) => c.outputTokens),
    costMicros: sum((c) => c.costMicros),
  };
}
