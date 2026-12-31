// 질문을 받고 되묻고 멈추는 일, 지난 대화, 맞아요·틀려요, CSV(docs/features/analytics.md §8.6.1·§8.6.9).
import { createHash, randomUUID } from 'node:crypto';
import { QuestionInProgressError, type AssistantAudit, type AssistantAuditLog, type ConversationSummary, type QuestionStore } from '../domain/ports.js';
import { STALE_MS, type Feedback, type Question } from '../domain/question.js';
import { aiVersionOf } from '../domain/pilot.js';
import { redact } from '../domain/redact.js';
import type { AssistantAccess, Actor, Allowance } from './access.js';
import { csvOf, type CsvFile } from './csv.js';
import { assistantClosed, emptyQuestion, limitReached, notFound, questionRunning } from './problems.js';
import type { QuestionWorker } from './question-worker.js';

const LIST_MAX = 50;
/** 자주 묻는 질문 넷. 모두 지표로 답할 수 있어 조회 SQL 작성이 꺼져 있어도 답이 나온다 */
export const SUGGESTIONS = ['얼마나 팔렸고 매출은 얼마인가요?', '매진까지 얼마나 걸렸나요?', '어느 단계에서 많이 떠났나요?', '결제가 실패한 까닭은 무엇인가요?'] as const;

export interface AskInput {
  readonly eventId: string;
  readonly text: string;
  readonly conversationId?: string;
  readonly expectedAnswer?: string;
}

export interface QuestionsDeps {
  readonly access: AssistantAccess;
  readonly questions: QuestionStore;
  readonly worker: Pick<QuestionWorker, 'start' | 'stop'>;
  readonly auditLog: AssistantAuditLog;
  readonly now: () => number;
}

export class Questions {
  constructor(private readonly d: QuestionsDeps) {}

  async ask(actor: Actor, input: AskInput): Promise<Question> {
    const text = redact(input.text.trim());
    if (text === '') throw emptyQuestion();
    const nowMs = this.d.now();
    // 멈춘 파드가 남긴 질문이 새 질문을 막지 않게 먼저 정리한다
    await this.d.questions.failStale(nowMs - STALE_MS, nowMs);
    const allowance = await this.#open(actor);
    if (input.conversationId !== undefined && (await this.d.questions.conversationOwner(input.conversationId)) !== actor.accountId) throw notFound();

    const expected = input.expectedAnswer ? redact(input.expectedAnswer.trim()) : null;
    const question: Question = {
      questionId: randomUUID(),
      conversationId: input.conversationId ?? randomUUID(),
      askedBy: actor.accountId,
      askedAtMs: nowMs,
      eventId: input.eventId.toLowerCase(),
      text,
      status: 'RUNNING',
      step: 'UNDERSTANDING',
      isPilot: allowance.isPilot,
      aiVersion: aiVersionOf(this.d.access.versions),
      answer: null,
      calculation: null,
      askBack: null,
      cannot: null,
      feedback: null,
      review: { expected, expectedAtMs: expected === null ? null : nowMs, expectedBy: expected === null ? null : actor.accountId, verdict: null, verdictAtMs: null, verdictBy: null },
      finishedAtMs: null,
    };
    try {
      await this.d.questions.create(question, askedAudit(question, actor));
    } catch (error) {
      if (error instanceof QuestionInProgressError) throw questionRunning();
      throw error;
    }
    void this.d.worker.start(question, { sqlWriting: allowance.canUseSql });
    return question;
  }

  async #open(actor: Actor): Promise<Allowance> {
    const allowance = await this.d.access.allowance(actor);
    if (allowance.state === 'LIMIT_REACHED') throw limitReached();
    if (allowance.state !== 'READY') throw assistantClosed();
    return allowance;
  }

  async get(actor: Actor, questionId: string): Promise<Question> {
    const nowMs = this.d.now();
    const found = await this.#own(actor, questionId);
    if (found.status !== 'RUNNING' || nowMs - found.askedAtMs < STALE_MS) return found;
    await this.d.questions.failStale(nowMs - STALE_MS, nowMs);
    return this.#own(actor, questionId);
  }

  async cancel(actor: Actor, questionId: string): Promise<Question> {
    await this.#own(actor, questionId);
    if (await this.d.questions.cancel(questionId, this.d.now())) this.d.worker.stop(questionId);
    return this.#own(actor, questionId);
  }

  async setFeedback(actor: Actor, questionId: string, feedback: Feedback): Promise<Question> {
    await this.answered(actor, questionId);
    await this.d.questions.setFeedback(questionId, feedback);
    return this.#own(actor, questionId);
  }

  async exportCsv(actor: Actor, questionId: string): Promise<CsvFile> {
    const question = await this.answered(actor, questionId);
    const file = csvOf(question);
    await this.d.auditLog.append({ recordType: 'ANALYSIS_ANSWER_EXPORTED', recordId: questionId, payload: { ...whoAsked(question, actor), rows: question.answer.table.rows.length, source: question.answer.provenance.source }, nowMs: this.d.now() });
    return file;
  }

  conversations(actor: Actor): Promise<readonly ConversationSummary[]> {
    return this.d.questions.conversations(actor.accountId, LIST_MAX);
  }

  async conversation(actor: Actor, conversationId: string): Promise<readonly Question[]> {
    if ((await this.d.questions.conversationOwner(conversationId)) !== actor.accountId) throw notFound();
    return this.d.questions.questionsOf(conversationId, LIST_MAX);
  }

  /** 답이 있는 내 질문 */
  async answered(actor: Actor, questionId: string): Promise<Question & { readonly answer: NonNullable<Question['answer']>; readonly calculation: NonNullable<Question['calculation']> }> {
    const question = await this.#own(actor, questionId);
    const { answer, calculation } = question;
    if (!answer || !calculation) throw notFound();
    return { ...question, answer, calculation };
  }

  /** 남의 질문은 없는 것과 같다 */
  async #own(actor: Actor, questionId: string): Promise<Question> {
    const found = await this.d.questions.get(questionId);
    if (!found || found.askedBy !== actor.accountId) throw notFound();
    return found;
  }
}

const whoAsked = (q: Question, actor: Actor) => ({ questionId: q.questionId, eventId: q.eventId, actorId: actor.accountId, role: actor.role });

/** 감사 기록은 지우지 않으므로 질문 글은 넣지 않고, 90일 동안 남는 글과 맞춰 볼 해시만 둔다(ADR-0715) */
const askedAudit = (q: Question, actor: Actor): AssistantAudit => ({
  recordType: 'ANALYSIS_QUESTION_ASKED',
  recordId: q.questionId,
  payload: { ...whoAsked(q, actor), textSha256: createHash('sha256').update(q.text).digest('hex') },
  nowMs: q.askedAtMs,
});
