// 질문과 확인 기록의 저장소(ops 0165, docs/data.md analysis_question). 상태를 바꾸는 문장은 '도는 중일 때만'을 조건에 넣어,
// 멈춘 질문에 뒤늦게 온 답이 저장되지 않게 한다(A-T30 ⑬⑭).
import type { Database } from '@peaket/platform';
import { and, asc, count, desc, eq, gte, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import { appendAuditIn } from '../../../audit/index.js';
import { RECENT_REVIEWS, type ReviewTally, type ReviewVerdict } from '../../domain/pilot.js';
import { QuestionInProgressError, type AssistantAudit, type ConversationSummary, type QuestionStore, type ReviewStore } from '../../domain/ports.js';
import type { Answer, AskBack, Calculation, CannotAnswer, Feedback, Outcome, Question, QuestionStatus, QuestionStep, RunNotes } from '../../domain/question.js';
import type { MonthSpend } from '../../domain/spend.js';
import { analysisConversation as conversation, analysisQuestion as question } from './schema.js';

const RUNNING_INDEX = 'analysis_question_running_uq';

const constraintOf = (error: unknown): string | undefined => {
  const e = error as { constraint?: string; cause?: { constraint?: string } } | undefined;
  return e?.constraint ?? e?.cause?.constraint;
};

const questionOf = (r: typeof question.$inferSelect): Question => ({
  questionId: r.id,
  conversationId: r.conversationId,
  askedBy: r.askedBy,
  askedAtMs: r.askedAt.getTime(),
  eventId: r.eventId,
  text: r.text,
  status: r.status as QuestionStatus,
  step: r.step as QuestionStep | null,
  isPilot: r.isPilot,
  aiVersion: r.aiVersion,
  answer: r.answer as Answer | null,
  calculation: r.calculation as Calculation | null,
  askBack: r.askBack as AskBack | null,
  cannot: r.cannot as CannotAnswer | null,
  feedback: r.feedback as Feedback | null,
  review: { expected: r.expected, expectedAtMs: r.expectedAt?.getTime() ?? null, expectedBy: r.expectedBy, verdict: r.verdict as ReviewVerdict | null, verdictAtMs: r.verdictAt?.getTime() ?? null, verdictBy: r.verdictBy },
  finishedAtMs: r.finishedAt?.getTime() ?? null,
});

const isRunning = (questionId: string) => and(eq(question.id, questionId), eq(question.status, 'RUNNING'));

export class DrizzleQuestionStore implements QuestionStore, ReviewStore {
  constructor(private readonly database: Database) {}

  async create(q: Question, audit: AssistantAudit): Promise<void> {
    const askedAt = new Date(q.askedAtMs);
    try {
      await this.database.transaction(async (tx) => {
        await tx.insert(conversation).values({ id: q.conversationId, ownerId: q.askedBy, lastAskedAt: askedAt }).onConflictDoUpdate({ target: conversation.id, set: { lastAskedAt: askedAt } });
        await tx.insert(question).values({
          id: q.questionId,
          conversationId: q.conversationId,
          askedBy: q.askedBy,
          askedAt,
          eventId: q.eventId,
          text: q.text,
          status: q.status,
          step: q.step,
          isPilot: q.isPilot,
          aiVersion: q.aiVersion,
          expected: q.review.expected,
          expectedAt: q.review.expectedAtMs === null ? null : new Date(q.review.expectedAtMs),
          expectedBy: q.review.expectedBy,
        });
        await appendAuditIn(tx, audit);
      });
    } catch (error) {
      if (constraintOf(error) === RUNNING_INDEX) throw new QuestionInProgressError();
      throw error;
    }
  }

  async get(questionId: string): Promise<Question | undefined> {
    const [row] = await this.database.db.select().from(question).where(eq(question.id, questionId)).limit(1);
    return row && questionOf(row);
  }

  async setStep(questionId: string, step: QuestionStep): Promise<void> {
    await this.database.db.update(question).set({ step }).where(isRunning(questionId));
  }

  async finish(questionId: string, outcome: Outcome, notes: RunNotes, nowMs: number): Promise<boolean> {
    const result =
      outcome.status === 'ANSWERED'
        ? { answer: outcome.answer, calculation: outcome.calculation, route: outcome.calculation.kind }
        : outcome.status === 'ASK_BACK'
          ? { askBack: outcome.askBack }
          : outcome.status === 'CANNOT_ANSWER'
            ? { cannot: outcome.cannot }
            : {};
    const rows = await this.database.db.update(question).set({ ...result, status: outcome.status, step: null, notes, finishedAt: new Date(nowMs) }).where(isRunning(questionId)).returning({ id: question.id });
    return rows.length > 0;
  }

  async addCost(questionId: string, spent: MonthSpend): Promise<void> {
    await this.database.db
      .update(question)
      .set({ routerMicros: sql`${question.routerMicros} + ${spent.routerMicros}`, sqlMicros: sql`${question.sqlMicros} + ${spent.sqlMicros}` })
      .where(eq(question.id, questionId));
  }

  async cancel(questionId: string, nowMs: number): Promise<boolean> {
    const rows = await this.database.db.update(question).set({ status: 'CANCELLED', step: null, finishedAt: new Date(nowMs) }).where(isRunning(questionId)).returning({ id: question.id });
    return rows.length > 0;
  }

  async isRunning(questionId: string): Promise<boolean> {
    const rows = await this.database.db.select({ id: question.id }).from(question).where(isRunning(questionId)).limit(1);
    return rows.length > 0;
  }

  async failStale(askedBeforeMs: number, nowMs: number): Promise<void> {
    await this.database.db.update(question).set({ status: 'FAILED', step: null, finishedAt: new Date(nowMs) }).where(and(eq(question.status, 'RUNNING'), lt(question.askedAt, new Date(askedBeforeMs))));
  }

  async recent(conversationId: string, before: string, limit: number): Promise<readonly Question[]> {
    const rows = await this.database.db
      .select()
      .from(question)
      .where(and(eq(question.conversationId, conversationId), ne(question.id, before), eq(question.status, 'ANSWERED')))
      .orderBy(desc(question.askedAt), desc(question.id))
      .limit(limit);
    return rows.map(questionOf);
  }

  async setFeedback(questionId: string, feedback: Feedback): Promise<void> {
    await this.database.db.update(question).set({ feedback }).where(eq(question.id, questionId));
  }

  async countSince(askedBy: string, sinceMs: number): Promise<number> {
    const [row] = await this.database.db.select({ n: count() }).from(question).where(and(eq(question.askedBy, askedBy), gte(question.askedAt, new Date(sinceMs))));
    return row?.n ?? 0;
  }

  async spentSince(sinceMs: number): Promise<MonthSpend> {
    const [row] = await this.database.db
      .select({ router: sql<string>`coalesce(sum(${question.routerMicros}), 0)`, sqlWriter: sql<string>`coalesce(sum(${question.sqlMicros}), 0)` })
      .from(question)
      .where(gte(question.askedAt, new Date(sinceMs)));
    return { routerMicros: Number(row?.router ?? 0), sqlMicros: Number(row?.sqlWriter ?? 0) };
  }

  async conversationOwner(conversationId: string): Promise<string | undefined> {
    const [row] = await this.database.db.select({ ownerId: conversation.ownerId }).from(conversation).where(eq(conversation.id, conversationId)).limit(1);
    return row?.ownerId;
  }

  async conversations(askedBy: string, limit: number): Promise<readonly ConversationSummary[]> {
    const rows = await this.database.db.select().from(conversation).where(eq(conversation.ownerId, askedBy)).orderBy(desc(conversation.lastAskedAt)).limit(limit);
    if (rows.length === 0) return [];
    // 대화마다 첫 질문과 질문 수를 한 번에 읽는다
    const firsts = await this.database.db
      .selectDistinctOn([question.conversationId], { conversationId: question.conversationId, text: question.text, questions: sql<string>`count(*) over (partition by ${question.conversationId})` })
      .from(question)
      .where(inArray(question.conversationId, rows.map((r) => r.id)))
      .orderBy(question.conversationId, asc(question.askedAt), asc(question.id));
    const byId = new Map(firsts.map((f) => [f.conversationId, f]));
    return rows.flatMap((r) => {
      const first = byId.get(r.id);
      return first ? [{ conversationId: r.id, firstQuestion: first.text, lastAskedAtMs: r.lastAskedAt.getTime(), questions: Number(first.questions) }] : [];
    });
  }

  async questionsOf(conversationId: string, limit: number): Promise<readonly Question[]> {
    const rows = await this.database.db.select().from(question).where(eq(question.conversationId, conversationId)).orderBy(desc(question.askedAt), desc(question.id)).limit(limit);
    return rows.map(questionOf).reverse();
  }

  async purge(askedBeforeMs: number, limit: number): Promise<number> {
    const before = new Date(askedBeforeMs);
    const old = this.database.db.select({ id: question.id }).from(question).where(lt(question.askedAt, before)).orderBy(question.askedAt).limit(limit);
    const { rowCount } = await this.database.db.delete(question).where(inArray(question.id, old));
    // 마지막 질문까지 지워진 대화만 지운다
    await this.database.db.delete(conversation).where(lt(conversation.lastAskedAt, before));
    return rowCount ?? 0;
  }

  // ── 확인 기록 ──
  async listSqlAnswers(limit: number): Promise<readonly Question[]> {
    const rows = await this.database.db
      .select()
      .from(question)
      .where(eq(question.route, 'SQL'))
      .orderBy(sql`(${question.verdict} is not null)`, desc(question.askedAt), desc(question.id))
      .limit(limit);
    return rows.map(questionOf);
  }

  setExpected(questionId: string, o: { expected: string; by: string; nowMs: number }, audit: AssistantAudit): Promise<boolean> {
    return this.#review({ expected: o.expected, expectedAt: new Date(o.nowMs), expectedBy: o.by }, and(eq(question.id, questionId), eq(question.route, 'SQL'), isNull(question.expected), isNull(question.verdict)), audit);
  }

  setVerdict(questionId: string, o: { verdict: ReviewVerdict; by: string; nowMs: number }, audit: AssistantAudit): Promise<boolean> {
    return this.#review({ verdict: o.verdict, verdictAt: new Date(o.nowMs), verdictBy: o.by }, and(eq(question.id, questionId), eq(question.route, 'SQL'), isNull(question.verdict)), audit);
  }

  #review(set: Partial<typeof question.$inferInsert>, where: ReturnType<typeof and>, audit: AssistantAudit): Promise<boolean> {
    return this.database.transaction(async (tx) => {
      const rows = await tx.update(question).set(set).where(where).returning({ id: question.id });
      if (rows.length === 0) return false;
      await appendAuditIn(tx, audit);
      return true;
    });
  }

  async tally(aiVersion: string): Promise<ReviewTally> {
    const decided = and(eq(question.aiVersion, aiVersion), inArray(question.verdict, ['CORRECT', 'WRONG']));
    const recent = this.database.db.select({ verdict: question.verdict }).from(question).where(decided).orderBy(desc(question.verdictAt), desc(question.id)).limit(RECENT_REVIEWS).as('recent');
    const [[all], [last]] = await Promise.all([
      this.database.db.select({ checked: count(), correct: sql<string>`count(*) filter (where ${question.verdict} = 'CORRECT')` }).from(question).where(decided),
      this.database.db.select({ wrong: sql<string>`count(*) filter (where ${recent.verdict} = 'WRONG')` }).from(recent),
    ]);
    return { checked: all?.checked ?? 0, correct: Number(all?.correct ?? 0), recentWrong: Number(last?.wrong ?? 0) };
  }
}
