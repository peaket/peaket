// 분석 도우미 저장소의 메모리 판. DB 없이 도는 시험과 로컬 조립이 쓴다. DB 판과 같은 계약 시험을 지난다(test/analysis-stores-contract.ts).
import type { AuditChain } from '../../audit/index.js';
import { RECENT_REVIEWS, type ReviewTally, type ReviewVerdict } from '../domain/pilot.js';
import { QuestionInProgressError, type AssistantAudit, type AssistantAuditLog, type AssistantSettings, type ConversationSummary, type PinStore, type QuestionStore, type ReviewStore, type SettingsStore } from '../domain/ports.js';
import type { Feedback, Outcome, Pin, Question, QuestionStep, RunNotes } from '../domain/question.js';
import type { MonthSpend } from '../domain/spend.js';

const newestFirst = (a: Question, b: Question): number => b.askedAtMs - a.askedAtMs;

export class ChainAuditLog implements AssistantAuditLog {
  constructor(private readonly chain: AuditChain) {}

  async append(audit: AssistantAudit): Promise<void> {
    await this.chain.append(audit);
  }
}

export class MemoryQuestionStore implements QuestionStore, ReviewStore {
  readonly #questions = new Map<string, Question>();
  readonly #spent = new Map<string, MonthSpend>();
  /** 시험이 들여다보는 기록 */
  readonly notes = new Map<string, RunNotes>();

  constructor(private readonly audit: AssistantAuditLog) {}

  #all(): readonly Question[] {
    return [...this.#questions.values()];
  }

  #change(questionId: string, change: Partial<Question>, when: (q: Question) => boolean = () => true): boolean {
    const found = this.#questions.get(questionId);
    if (!found || !when(found)) return false;
    this.#questions.set(questionId, { ...found, ...change });
    return true;
  }

  async create(q: Question, audit: AssistantAudit): Promise<void> {
    if (this.#all().some((other) => other.askedBy === q.askedBy && other.status === 'RUNNING')) throw new QuestionInProgressError();
    this.#questions.set(q.questionId, q);
    await this.audit.append(audit);
  }

  async get(questionId: string): Promise<Question | undefined> {
    return this.#questions.get(questionId);
  }

  async setStep(questionId: string, step: QuestionStep): Promise<void> {
    this.#change(questionId, { step }, (q) => q.status === 'RUNNING');
  }

  async finish(questionId: string, outcome: Outcome, notes: RunNotes, nowMs: number): Promise<boolean> {
    const { status, ...result } = outcome;
    const saved = this.#change(questionId, { ...result, status, step: null, finishedAtMs: nowMs }, (q) => q.status === 'RUNNING');
    if (saved) this.notes.set(questionId, notes);
    return saved;
  }

  async addCost(questionId: string, spent: MonthSpend): Promise<void> {
    const before = this.#spent.get(questionId) ?? { routerMicros: 0, sqlMicros: 0 };
    this.#spent.set(questionId, { routerMicros: before.routerMicros + spent.routerMicros, sqlMicros: before.sqlMicros + spent.sqlMicros });
  }

  async cancel(questionId: string, nowMs: number): Promise<boolean> {
    return this.#change(questionId, { status: 'CANCELLED', step: null, finishedAtMs: nowMs }, (q) => q.status === 'RUNNING');
  }

  async isRunning(questionId: string): Promise<boolean> {
    return this.#questions.get(questionId)?.status === 'RUNNING';
  }

  async failStale(askedBeforeMs: number, nowMs: number): Promise<void> {
    for (const q of this.#all()) this.#change(q.questionId, { status: 'FAILED', step: null, finishedAtMs: nowMs }, (it) => it.status === 'RUNNING' && it.askedAtMs < askedBeforeMs);
  }

  async recent(conversationId: string, before: string, limit: number): Promise<readonly Question[]> {
    return this.#all().filter((q) => q.conversationId === conversationId && q.questionId !== before && q.status === 'ANSWERED').sort(newestFirst).slice(0, limit);
  }

  async setFeedback(questionId: string, feedback: Feedback): Promise<void> {
    this.#change(questionId, { feedback });
  }

  async countSince(askedBy: string, sinceMs: number): Promise<number> {
    return this.#all().filter((q) => q.askedBy === askedBy && q.askedAtMs >= sinceMs).length;
  }

  async spentSince(sinceMs: number): Promise<MonthSpend> {
    const spent = this.#all().filter((q) => q.askedAtMs >= sinceMs).map((q) => this.#spent.get(q.questionId) ?? { routerMicros: 0, sqlMicros: 0 });
    return { routerMicros: spent.reduce((n, s) => n + s.routerMicros, 0), sqlMicros: spent.reduce((n, s) => n + s.sqlMicros, 0) };
  }

  async conversationOwner(conversationId: string): Promise<string | undefined> {
    return this.#all().find((q) => q.conversationId === conversationId)?.askedBy;
  }

  async conversations(askedBy: string, limit: number): Promise<readonly ConversationSummary[]> {
    const mine = this.#all().filter((q) => q.askedBy === askedBy).toSorted(newestFirst);
    return [...new Set(mine.map((q) => q.conversationId))]
      .map((conversationId) => {
        const questions = mine.filter((q) => q.conversationId === conversationId);
        return { conversationId, firstQuestion: questions.at(-1)!.text, lastAskedAtMs: questions[0]!.askedAtMs, questions: questions.length };
      })
      .sort((a, b) => b.lastAskedAtMs - a.lastAskedAtMs)
      .slice(0, limit);
  }

  async questionsOf(conversationId: string, limit: number): Promise<readonly Question[]> {
    return this.#all().filter((q) => q.conversationId === conversationId).sort(newestFirst).slice(0, limit).reverse();
  }

  async purge(askedBeforeMs: number, limit: number): Promise<number> {
    const old = this.#all().filter((q) => q.askedAtMs < askedBeforeMs).slice(0, limit);
    for (const q of old) this.#questions.delete(q.questionId);
    return old.length;
  }

  async listSqlAnswers(limit: number): Promise<readonly Question[]> {
    return this.#all().filter((q) => q.calculation?.kind === 'SQL').sort((a, b) => Number(a.review.verdict !== null) - Number(b.review.verdict !== null) || newestFirst(a, b)).slice(0, limit);
  }

  async setExpected(questionId: string, o: { expected: string; by: string; nowMs: number }, audit: AssistantAudit): Promise<boolean> {
    return this.#review(questionId, (q) => ({ ...q.review, expected: o.expected, expectedAtMs: o.nowMs, expectedBy: o.by }), (q) => q.review.expected === null && q.review.verdict === null, audit);
  }

  async setVerdict(questionId: string, o: { verdict: ReviewVerdict; by: string; nowMs: number }, audit: AssistantAudit): Promise<boolean> {
    // DB의 CHECK와 같다
    if (o.verdict !== 'UNKNOWN' && this.#questions.get(questionId)?.review.expected === null) throw new Error('정답을 먼저 적은 답만 맞고 틀림을 정한다');
    return this.#review(questionId, (q) => ({ ...q.review, verdict: o.verdict, verdictAtMs: o.nowMs, verdictBy: o.by }), (q) => q.review.verdict === null, audit);
  }

  async #review(questionId: string, change: (q: Question) => Question['review'], when: (q: Question) => boolean, audit: AssistantAudit): Promise<boolean> {
    const found = this.#questions.get(questionId);
    if (!found || found.calculation?.kind !== 'SQL' || !this.#change(questionId, { review: change(found) }, when)) return false;
    await this.audit.append(audit);
    return true;
  }

  async tally(aiVersion: string): Promise<ReviewTally> {
    const decided = this.#all()
      .filter((q) => q.aiVersion === aiVersion && (q.review.verdict === 'CORRECT' || q.review.verdict === 'WRONG'))
      .sort((a, b) => b.review.verdictAtMs! - a.review.verdictAtMs!);
    return { checked: decided.length, correct: decided.filter((q) => q.review.verdict === 'CORRECT').length, recentWrong: decided.slice(0, RECENT_REVIEWS).filter((q) => q.review.verdict === 'WRONG').length };
  }
}

export class MemoryPinStore implements PinStore {
  readonly #pins = new Map<string, Pin>();

  async create(pin: Pin): Promise<void> {
    this.#pins.set(pin.pinId, pin);
  }

  async list(ownerId: string): Promise<readonly Pin[]> {
    return [...this.#pins.values()].filter((p) => p.ownerId === ownerId).sort((a, b) => b.createdAtMs - a.createdAtMs);
  }

  async get(pinId: string): Promise<Pin | undefined> {
    return this.#pins.get(pinId);
  }

  async delete(pinId: string, ownerId: string): Promise<boolean> {
    return this.#pins.get(pinId)?.ownerId === ownerId && this.#pins.delete(pinId);
  }
}

export const CLOSED_SETTINGS: AssistantSettings = { version: 1, enabled: false, sqlMode: 'OFF', stoppedReason: null, pilotMembers: [], reviewers: [], evaluation: null, changedAtMs: null };

export class MemorySettingsStore implements SettingsStore {
  #settings: AssistantSettings;

  constructor(
    private readonly audit: AssistantAuditLog,
    initial: AssistantSettings = CLOSED_SETTINGS,
  ) {
    this.#settings = initial;
  }

  async get(): Promise<AssistantSettings> {
    return this.#settings;
  }

  async save(next: AssistantSettings, audit: AssistantAudit): Promise<boolean> {
    if (next.version !== this.#settings.version) return false;
    this.#settings = { ...next, version: next.version + 1 };
    await this.audit.append(audit);
    return true;
  }
}
