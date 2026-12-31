// 질문 하나를 뒤에서 푼다(docs/features/analytics.md §8.6.1). 고르기 → (조회 SQL 작성) → 셈 → 답변 모양의 차례는 코드가 정하고,
// 결과를 본 AI가 다음 할 일을 고르지 못한다. 결과를 본 뒤에는 답변 설정값만 받는다(A-T30 ④).
import { offeredFollowUps, subjectsOf } from '../domain/follow-ups.js';
import type { AiClient, AnalyticsReader, AssistantSignals, EventDirectory, EventFacts, QuestionStore } from '../domain/ports.js';
import { AssistantStoreError } from '../domain/ports.js';
import { RESTATED_MAX, type AskBack, type CannotAnswer, type CannotReason, type Calculation, type Compare, type Method, type Outcome, type Provenance, type Question, type QuestionStep, type RunNotes } from '../domain/question.js';
import type { ResultTable } from '../domain/result-table.js';
import type { SqlAnalysis } from '../domain/sql-check.js';
import { compareTierTotals, type TierTotalResult } from '../domain/tier-totals.js';
import { CHOICE_FORMATS, SQL_FORMAT, choiceFrom, sqlFrom, type Choice, type WrittenSql } from './ai-formats.js';
import { AiSession, isRetryable } from './ask-ai.js';
import { answerWithoutWords, composeAnswer, type Calculated } from './compose-answer.js';
import { metricTotals, metricsOf, namedMetrics, readMetrics } from './metric-table.js';
import { CHOOSE_RULES, SQL_RULES, askMessage, fixMessage, type AskContext } from './prompts.js';
import { SqlRunner } from './run-sql.js';

const EARLIER_QUESTIONS = 3;
const SQL_CALLS_MAX = 2;
const SINCE_OPENING = '판매 시작부터 기준 시각까지';

export interface AnswerDeps {
  readonly router: AiClient;
  readonly sqlWriter?: AiClient;
  readonly reader: AnalyticsReader;
  readonly events: EventDirectory;
  readonly questions: QuestionStore;
  readonly signals: AssistantSignals;
  readonly now: () => number;
}

/** sqlWriting은 이 사람이 이 질문에 조회 SQL 작성을 쓸 수 있는지다 */
export interface Permission {
  readonly sqlWriting: boolean;
}

export interface Solved {
  readonly outcome: Outcome;
  readonly notes: RunNotes;
}

const cannot = (reason: CannotReason, instead: readonly string[] = [], missing: string | null = null): Outcome => ({ status: 'CANNOT_ANSWER', cannot: { reason, missing, instead: namedMetrics(instead) } satisfies CannotAnswer });
const askBack = (question: string, options: readonly string[]): Outcome => ({ status: 'ASK_BACK', askBack: { question, options } satisfies AskBack });

type Events = { readonly ok: true; readonly facts: readonly EventFacts[] } | { readonly ok: false; readonly outcome: Outcome };

export class QuestionSolver {
  readonly #sql: SqlRunner;

  constructor(private readonly d: AnswerDeps) {
    this.#sql = new SqlRunner(d.reader, (code) => d.signals.storeError(code));
  }

  async solve(question: Question, permission: Permission, signal: AbortSignal): Promise<Solved> {
    const session = new AiSession({ questionId: question.questionId, store: this.d.questions, signal, now: this.d.now, startedAtMs: question.askedAtMs });
    const work = new Solving(this.d, this.#sql, session, question, permission);
    const outcome = await work.run();
    return { outcome, notes: { calls: session.calls, ...work.notes } };
  }
}

/** 질문 하나를 푸는 동안의 상태 */
class Solving {
  notes: Omit<RunNotes, 'calls'> = { usedSqlWriter: false, sqlRewrites: 0, refusedSql: null, refusedReason: null, pickedByServer: false };

  constructor(
    private readonly d: AnswerDeps,
    private readonly sql: SqlRunner,
    private readonly session: AiSession,
    private readonly question: Question,
    private readonly permission: Permission,
  ) {}

  async run(): Promise<Outcome> {
    try {
      const [own, earlier] = await Promise.all([this.d.events.facts([this.question.eventId], this.session.signal), this.d.questions.recent(this.question.conversationId, this.question.questionId, EARLIER_QUESTIONS)]);
      if (own.length === 0) return cannot('NO_DATA', [], '마감한 집계');
      const context: AskContext = { question: this.question.text, now: new Date(this.d.now()), events: own, earlier };
      const reply = await this.session.twice(this.d.router, { purpose: 'CHOOSE', rules: CHOOSE_RULES, message: askMessage(context), formats: CHOICE_FORMATS, read: choiceFrom });
      if (!reply.ok) {
        if (reply.failure === 'ACCOUNT') this.d.signals.accountProblem('ROUTER');
        return reply.failure === 'REFUSED' ? cannot('UNRELATED') : { status: 'UNAVAILABLE' };
      }
      return await this.#follow(reply.value, context);
    } catch (error) {
      if (!(error instanceof AssistantStoreError)) throw error;
      this.d.signals.storeError(error.code);
      return { status: 'FAILED' };
    }
  }

  async #follow(choice: Choice, context: AskContext): Promise<Outcome> {
    if (choice.tool === 'ask_back') return askBack(choice.question, choice.options);
    if (choice.tool === 'cannot_answer') return cannot(choice.reason, choice.instead, choice.missing.trim() || null);
    const events = await this.#eventsToCompare(choice.compare, choice.compareWords, context.events);
    if (!events.ok) return events.outcome;
    if (choice.tool === 'use_metrics') return this.#byMetric(choice.metrics, choice.compare, events.facts);
    if (!this.permission.sqlWriting || !this.d.sqlWriter) return cannot('NOT_CALCULATED', choice.instead);
    return this.#bySql(this.d.sqlWriter, choice.compare, choice.instead, { ...context, events: events.facts });
  }

  /** AI는 질문에 나온 말만 옮기고, 어느 회차인지는 서버가 찾는다 */
  async #eventsToCompare(compare: Compare, words: string, own: readonly EventFacts[]): Promise<Events> {
    if (compare === 'none' || compare === 'same_size') return { ok: true, facts: own };
    const found = compare === 'previous' ? await this.#previous() : await this.d.events.find(words, this.question.eventId);
    const [first] = found;
    if (!first) return { ok: false, outcome: cannot('NO_DATA', [], compare === 'previous' ? '같은 공연의 앞 회차' : words.trim() || '견줄 회차') };
    if (found.length > 1) return { ok: false, outcome: askBack('어느 회차와 견줄까요?', found.slice(0, 4).map((e) => e.label)) };
    const other = await this.d.events.facts([first.eventId], this.session.signal);
    return other.length > 0 ? { ok: true, facts: [...own, ...other] } : { ok: false, outcome: cannot('NO_DATA', [], `${first.label}의 집계`) };
  }

  async #previous(): Promise<readonly { readonly eventId: string; readonly label: string }[]> {
    const eventId = await this.d.events.previousOf(this.question.eventId);
    return eventId ? [{ eventId, label: '앞 회차' }] : [];
  }

  async #step(step: QuestionStep): Promise<void> {
    await this.d.questions.setStep(this.question.questionId, step);
  }

  // ── 지표로 답하기 ──
  async #byMetric(names: readonly string[], compare: Compare, events: readonly EventFacts[]): Promise<Outcome> {
    await this.#step('CALCULATING');
    const metrics = [...new Set(names)];
    const table = await readMetrics(this.d.reader, { metrics, eventIds: events.map((e) => e.eventId), withBaseline: compare === 'same_size', signal: this.session.signal });
    const { provenance, method } = metricProvenance(metrics, compare, events);
    return this.#finish({ table, provenance, method, events }, { kind: 'METRIC', metrics, compare }, metrics);
  }

  // ── AI가 쓴 SQL로 답하기 ──
  async #bySql(writer: AiClient, compare: Compare, instead: readonly string[], context: AskContext): Promise<Outcome> {
    this.session.extendForSql();
    this.notes = { ...this.notes, usedSqlWriter: true };
    await this.#step('WRITING_SQL');
    let message = askMessage(context);
    let lastMistake: Extract<Awaited<ReturnType<SqlRunner['run']>>, { kind: 'MISTAKE' }> | undefined;
    for (let call = 0; call < SQL_CALLS_MAX; call += 1) {
      const reply = await this.session.once(writer, { purpose: 'WRITE_SQL', rules: SQL_RULES, message, formats: [SQL_FORMAT], read: (_, value) => sqlFrom(value) });
      if (!reply.ok) {
        if (reply.failure === 'ACCOUNT') this.d.signals.accountProblem('SQL');
        if (isRetryable(reply.failure)) continue;
        break;
      }
      const written = reply.value;
      if (written.sql === null) return cannot(written.cannotAnswer!.reason, instead, written.cannotAnswer!.missing.trim() || null);
      const run = await this.sql.run({ sql: written.sql, columns: written.columns, events: context.events, signal: this.session.signal });
      if (run.kind === 'DONE') return this.#sqlAnswer(run, written, compare, context.events);
      this.notes = { ...this.notes, refusedSql: written.sql, refusedReason: run.kind === 'MISTAKE' ? run.mistake.code : run.kind === 'REFUSED' ? run.reason : run.kind };
      if (run.kind === 'TOO_BIG') return cannot('TOO_BIG', instead);
      if (run.kind !== 'MISTAKE') return cannot('NOT_CALCULATED', instead);
      lastMistake = run;
      this.notes = { ...this.notes, sqlRewrites: this.notes.sqlRewrites + 1 };
      message = fixMessage(context, written.sql, run.mistake);
    }
    const { name, similar } = lastMistake?.mistake ?? {};
    if (lastMistake?.mistake.code === 'NAME_NOT_FOUND' && similar && similar.length > 1) return askBack(`이 회차에는 '${name}'이(가) 없습니다. 어느 것을 볼까요?`, similar);
    return cannot('NOT_CALCULATED', instead);
  }

  async #sqlAnswer(run: Extract<Awaited<ReturnType<SqlRunner['run']>>, { kind: 'DONE' }>, written: WrittenSql, compare: Compare, events: readonly EventFacts[]): Promise<Outcome> {
    await this.#step('CALCULATING');
    const { sql, analysis, table } = run;
    const restated = written.restated.slice(0, RESTATED_MAX);
    const calculation: Calculation = { kind: 'SQL', sql, compare, restated, columns: written.columns };
    const tierTotals = await tierTotalsOf(this.d.reader, analysis, table, events, this.session.signal);
    const provenance = sqlProvenance({ restated, analysis, tierTotals, events, needsCheck: this.question.isPilot });
    const method: Method = { metrics: [], sql };
    if (tierTotals === 'DIFFERENT') return this.#replacedByMetric(analysis, provenance, method, calculation, events);
    const sources = [...sql.matchAll(/ast_[a-z_]+/g)].map(([name]) => name);
    return this.#finish({ table, provenance, method, events }, calculation, sources);
  }

  /** 합계가 어긋나면 AI의 숫자와 문장을 버리고 정한 지표의 값을 보인다(ADR-0669 결정 14) */
  async #replacedByMetric(analysis: SqlAnalysis, provenance: Provenance, method: Method, calculation: Calculation, events: readonly EventFacts[]): Promise<Outcome> {
    const metrics = analysis.tierTotals.kind === 'COMPARE' ? [...new Set(analysis.tierTotals.measures.map((m) => m.metric))] : [];
    const table = await readMetrics(this.d.reader, { metrics, eventIds: events.map((e) => e.eventId), withBaseline: false, signal: this.session.signal });
    this.notes = { ...this.notes, pickedByServer: true };
    const answer = answerWithoutWords({ question: this.question.text, table, provenance, method: { ...method, metrics: methodMetrics(metrics) }, events, offered: [] });
    return { status: 'ANSWERED', answer, calculation };
  }

  // ── 답변 모양 ──
  async #finish(c: Omit<Calculated, 'question' | 'offered'>, calculation: Calculation, sources: readonly string[]): Promise<Outcome> {
    const calculated: Calculated = { ...c, question: this.question.text, offered: await this.#offered(c, calculation, sources) };
    // 나온 줄이 없으면 AI를 더 부르지 않는다(A-T30 ⑳)
    if (c.table.rows.length === 0) return { status: 'ANSWERED', answer: answerWithoutWords(calculated), calculation };
    await this.#step('EXPLAINING');
    const { answer, pickedByServer } = await composeAnswer(this.session, this.d.router, calculated);
    this.notes = { ...this.notes, pickedByServer };
    return { status: 'ANSWERED', answer, calculation };
  }

  async #offered({ table }: Pick<Calculated, 'table'>, calculation: Calculation, sources: readonly string[]) {
    const names = new Set(table.columns.map((c) => c.name));
    return offeredFollowUps({
      subjects: subjectsOf(sources),
      roles: new Set(table.columns.map((c) => c.role)),
      hasPreviousEvent: calculation.compare === 'none' && (await this.d.events.previousOf(this.question.eventId)) !== undefined,
      isCompared: calculation.compare !== 'none',
      hasBaseline: calculation.kind === 'METRIC',
      showsFailureReason: names.has('failure_name') || sources.includes('payment_failure_share'),
      showsDay: names.has('day'),
      canWriteSql: this.permission.sqlWriting && this.d.sqlWriter !== undefined,
    });
  }
}

const methodMetrics = (names: readonly string[]): Method['metrics'] => metricsOf(names).map(({ name, label, explain, period, hasSource }) => ({ name, label, explain, period, hasSource }));

const eventFields = (events: readonly EventFacts[]) => ({ closeStage: events[0]?.closeStage ?? '', asOf: events[0]?.asOf ?? null, events: events.map((e) => e.label) });

export function metricProvenance(names: readonly string[], compare: Compare, events: readonly EventFacts[]): { readonly provenance: Provenance; readonly method: Method } {
  const metrics = metricsOf(names);
  const compared = compare === 'same_size' ? ' · 같은 규모의 공연과 견줌' : events.length > 1 ? ` · ${events[1]!.label}와(과) 견줌` : '';
  return {
    method: { metrics: methodMetrics(names), sql: null },
    provenance: {
      source: 'METRIC',
      needsCheck: false,
      restated: `${metrics.map((m) => m.label).join(', ')}${compared}`,
      period: [...new Set(metrics.map((m) => m.period))].join(' · '),
      ...eventFields(events),
      conditions: [],
      hasUntranslatedCondition: false,
      tierTotals: null,
    },
  };
}

export async function tierTotalsOf(reader: AnalyticsReader, { tierTotals: plan }: SqlAnalysis, table: ResultTable, events: readonly EventFacts[], signal?: AbortSignal): Promise<TierTotalResult | null> {
  if (plan.kind === 'NOT_BY_TIER') return null;
  if (plan.kind === 'NO_MATCHING_METRIC') return 'NOT_CHECKED';
  const totals = await metricTotals(reader, plan.measures.map((m) => m.metric), events.map((e) => e.eventId), signal);
  return compareTierTotals(plan.measures, table.rows, totals);
}

export function sqlProvenance(o: { restated: string; analysis: SqlAnalysis; tierTotals: TierTotalResult | null; events: readonly EventFacts[]; needsCheck: boolean }): Provenance {
  const { conditions } = o.analysis;
  return {
    source: 'AI_SQL',
    needsCheck: o.needsCheck,
    restated: o.restated,
    period: conditions.period.join(' · ') || SINCE_OPENING,
    ...eventFields(o.events),
    conditions: conditions.texts,
    hasUntranslatedCondition: conditions.untranslated,
    tierTotals: o.tierTotals,
  };
}
