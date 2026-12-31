// 사람이 AI의 계산을 확인하는 일(ADR-0669 '시범 운영 기준' 6·9·10, ADR-0714). 정답을 먼저 적은 뒤에만 AI의 숫자를 본다.
import { aiVersionOf, mustStop, type ReviewVerdict } from '../domain/pilot.js';
import type { AssistantAudit, AssistantAuditLog, QuestionStore, ReviewStore, SettingsStore } from '../domain/ports.js';
import type { Question } from '../domain/question.js';
import { redact } from '../domain/redact.js';
import type { Actor, AssistantAccess } from './access.js';
import { notFound, notReviewer, wrongReviewStep } from './problems.js';

const LIST_MAX = 50;

export type ReviewStatus = 'WAITING_EXPECTED' | 'WAITING_VERDICT' | 'DONE' | 'CANNOT_CHECK';

export interface ReviewItem {
  readonly question: Question;
  readonly isMine: boolean;
  readonly status: ReviewStatus;
  /** 정답을 적기 전에는 답을 싣지 않는다 */
  readonly showsAnswer: boolean;
}

export interface ReviewsDeps {
  readonly access: AssistantAccess;
  readonly settings: SettingsStore;
  readonly questions: Pick<QuestionStore, 'get'>;
  readonly reviews: ReviewStore;
  readonly auditLog: AssistantAuditLog;
  readonly now: () => number;
}

/** 묻는 사람은 답을 받을 때 AI의 숫자를 본다. 물을 때 스스로 정답을 적지 않았으면, 다른 담당자가 나중에 적었어도 확인할 수 없다 */
function statusOf(q: Question, isMine: boolean): ReviewStatus {
  if (q.review.verdict !== null) return 'DONE';
  if (isMine && q.review.expectedBy !== q.askedBy) return 'CANNOT_CHECK';
  return q.review.expected !== null ? 'WAITING_VERDICT' : 'WAITING_EXPECTED';
}

export class Reviews {
  constructor(private readonly d: ReviewsDeps) {}

  async list(actor: Actor): Promise<readonly ReviewItem[]> {
    await this.#authorize(actor);
    return (await this.d.reviews.listSqlAnswers(LIST_MAX)).map((q) => itemOf(q, actor));
  }

  async open(actor: Actor, questionId: string): Promise<ReviewItem> {
    const item = await this.#find(actor, questionId);
    await this.d.auditLog.append(this.#audit('ANALYSIS_REVIEW_OPENED', item.question, actor));
    return item;
  }

  async setExpected(actor: Actor, questionId: string, expectedAnswer: string): Promise<ReviewItem> {
    const { question, status } = await this.#find(actor, questionId);
    const expected = redact(expectedAnswer.trim());
    if (status !== 'WAITING_EXPECTED' || expected === '') throw wrongReviewStep();
    const saved = await this.d.reviews.setExpected(questionId, { expected, by: actor.accountId, nowMs: this.d.now() }, this.#audit('ANALYSIS_EXPECTED_ANSWER_SET', question, actor));
    if (!saved) throw wrongReviewStep();
    return this.#find(actor, questionId);
  }

  async setVerdict(actor: Actor, questionId: string, verdict: ReviewVerdict): Promise<ReviewItem> {
    const { question, status } = await this.#find(actor, questionId);
    const canDecide = status === 'WAITING_VERDICT' || (status !== 'DONE' && verdict === 'UNKNOWN');
    if (!canDecide) throw wrongReviewStep();
    const saved = await this.d.reviews.setVerdict(questionId, { verdict, by: actor.accountId, nowMs: this.d.now() }, this.#audit('ANALYSIS_VERDICT_SET', question, actor, { verdict }));
    if (!saved) throw wrongReviewStep();
    if (verdict === 'WRONG') await this.#stopIfTooWrong();
    return this.#find(actor, questionId);
  }

  /** 최근 스무 답 가운데 여덟이 틀리면 설정까지 끈다. 저장을 놓쳐도 access가 같은 규칙으로 막는다 */
  async #stopIfTooWrong(): Promise<void> {
    const [tally, settings] = await Promise.all([this.d.reviews.tally(aiVersionOf(this.d.access.versions)), this.d.settings.get()]);
    if (settings.sqlMode === 'OFF' || !mustStop(tally)) return;
    const nowMs = this.d.now();
    await this.d.settings.save(
      { ...settings, sqlMode: 'OFF', stoppedReason: 'WRONG_ANSWERS', changedAtMs: nowMs },
      { recordType: 'ANALYSIS_SQL_STOPPED', recordId: SETTINGS_RECORD_ID, payload: { reason: 'WRONG_ANSWERS', recentWrong: tally.recentWrong }, nowMs },
    );
  }

  async #authorize(actor: Actor): Promise<void> {
    if (!this.d.access.isReviewer(await this.d.settings.get(), actor)) throw notReviewer();
  }

  async #find(actor: Actor, questionId: string): Promise<ReviewItem> {
    await this.#authorize(actor);
    const question = await this.d.questions.get(questionId);
    // 지표로 답한 질문은 확인 담당자에게도 없는 것과 같다
    if (question?.status !== 'ANSWERED' || question.calculation?.kind !== 'SQL') throw notFound();
    return itemOf(question, actor);
  }

  #audit(recordType: string, q: Question, actor: Actor, extra: Record<string, unknown> = {}): AssistantAudit {
    return { recordType, recordId: q.questionId, payload: { questionId: q.questionId, eventId: q.eventId, actorId: actor.accountId, role: actor.role, ...extra }, nowMs: this.d.now() };
  }
}

/** 설정은 한 줄이라 감사 기록의 대상 번호도 하나다 */
export const SETTINGS_RECORD_ID = '00000000-0000-4000-8000-000000000669';

function itemOf(question: Question, actor: Actor): ReviewItem {
  const isMine = question.askedBy === actor.accountId;
  const status = statusOf(question, isMine);
  return { question, isMine, status, showsAnswer: status !== 'WAITING_EXPECTED' };
}
