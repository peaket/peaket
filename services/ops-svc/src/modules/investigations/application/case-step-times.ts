// 사건의 단계 시각표와 계정 하나 펼치기(SCR-071 ⑨, docs/features/forensic-replay.md §2.3, FX-T25, ADR-0702).
import { ProblemError } from '@peaket/platform';
import { FraudGraphUnavailableError } from '../domain/fraud-graph.js';
import { activeMembers, problem, type FraudCaseRecord } from '../domain/investigation.js';
import { STEP_TIMES_ACCOUNT_LIMIT, journeysOf, stepTimesOf, type BehaviorSummary, type StepBaseline, type StepTimeSource } from '../domain/step-times.js';
import { ipExpiresAt, scheduleOf, sourceExpiresAt } from './case-schedule.js';
import type { InvestigationAccess } from './investigation-access.js';
import type { FraudActor, InvestigationsDeps } from './investigations.js';
import { iso } from './iso.js';

const RETRY_AFTER_SECONDS = 2;
const unavailable = () => new ProblemError({ type: 'dependency-unavailable', detail: '조사 기록을 잠시 읽을 수 없습니다', retryAfterSeconds: RETRY_AFTER_SECONDS });

/** 되고 안 됨이 있는 단계. 다른 단계의 결과 칸에는 사건의 종류가 들어 있다 */
const HAS_RESULT: readonly string[] = ['HOLD_TRY', 'PAY_TRY'];

const baselineView = (b: StepBaseline) => ({ step: b.step, journeyCount: b.journeyCount, p1Ms: b.p1Ms, p50Ms: b.p50Ms, p99Ms: b.p99Ms });

/** 원천이 살아 있는 사건 하나와 읽을 범위 */
interface OpenedCase {
  readonly case: FraudCaseRecord;
  readonly source: StepTimeSource;
  readonly saleStartMs: number;
  readonly frozenAtMs: number;
  readonly behaviorAvailable: boolean;
}

export class CaseStepTimes {
  constructor(
    private readonly d: Pick<InvestigationsDeps, 'store' | 'schedule' | 'now' | 'stepTimes' | 'keepReduced'>,
    private readonly access: InvestigationAccess,
  ) {}

  async table(actor: FraudActor, caseId: string): Promise<Record<string, unknown>> {
    await this.access.authorize(actor, 'FRAUD_CASE_STEP_TIMES', { caseId });
    const opened = await this.#open(caseId);
    const { eventId, clusterId } = opened.case;
    const members = activeMembers(opened.case);
    const accountIds = [...new Set(members.map((m) => m.accountId))];
    const [events, baselines, cluster] = await Promise.all([
      this.#read(() => opened.source.events({ eventId, accountIds, frozenAtMs: opened.frozenAtMs })),
      this.d.store.stepBaselines(eventId),
      this.d.store.getCluster(clusterId),
    ]);
    const rows = stepTimesOf({ accountIds, events, baselines, saleStartMs: opened.saleStartMs });
    const shown = rows.slice(0, STEP_TIMES_ACCOUNT_LIMIT);
    const ticketsOf = new Map(members.map((m) => [m.accountId, m.ticketCount]));
    const limitPerPerson = cluster?.limitPerPerson ?? 1;
    const view = {
      saleStartsAt: iso(opened.saleStartMs),
      baselines: baselines.map(baselineView),
      accounts: shown.map((r) => ({ accountId: r.accountId, purchaseCount: ticketsOf.get(r.accountId) ?? 0, limitPerPerson, journeyCount: r.journeyCount, steps: r.steps })),
      truncated: rows.length > shown.length,
    };
    await this.access.allow(actor, 'FRAUD_CASE_STEP_TIMES', { caseId, eventId }, shown.length);
    return view;
  }

  async member(actor: FraudActor, caseId: string, accountId: string): Promise<Record<string, unknown>> {
    await this.access.authorize(actor, 'FRAUD_MEMBER_JOURNEYS', { caseId });
    const opened = await this.#open(caseId);
    if (!activeMembers(opened.case).some((m) => m.accountId === accountId)) throw problem('not-found', '이 사건에 없는 계정입니다');
    const { eventId } = opened.case;
    const scope = { eventId, frozenAtMs: opened.frozenAtMs };
    const journeys = journeysOf(await this.#read(() => opened.source.events({ ...scope, accountIds: [accountId] })));
    const journeyIds = journeys.map((j) => j[0]!.journeyId);
    const behaviors = opened.behaviorAvailable ? await this.#read(() => opened.source.behaviors({ ...scope, journeyIds })) : [];
    const relative = (atMs: number) => atMs - opened.saleStartMs;
    const behaviorView = ({ journeyId: _, atMs, ...rest }: BehaviorSummary) => ({ ...rest, atMs: relative(atMs) });
    const view = {
      accountId,
      saleStartsAt: iso(opened.saleStartMs),
      behaviorAvailable: opened.behaviorAvailable,
      // 여정 번호는 다른 기록과 이을 수 있는 값이라 싣지 않는다
      journeys: journeys.map((events) => ({
        events: events.map((e) => ({ step: e.step, atMs: relative(e.atMs), result: HAS_RESULT.includes(e.step) ? e.result : null })),
        holdTryCount: events.filter((e) => e.step === 'HOLD_TRY').length,
        behaviors: behaviors.filter((b) => b.journeyId === events[0]!.journeyId).map(behaviorView),
      })),
    };
    await this.access.allow(actor, 'FRAUD_MEMBER_JOURNEYS', { caseId, eventId }, 1);
    return view;
  }

  async #open(caseId: string): Promise<OpenedCase> {
    const c = await this.d.store.getCase(caseId);
    if (!c) throw problem('not-found', '사건을 찾을 수 없습니다');
    const schedule = await scheduleOf(this.d.schedule, c.eventId);
    const now = this.d.now();
    if (now >= sourceExpiresAt(schedule, this.d.keepReduced)) throw problem('investigation-source-expired');
    if (!this.d.stepTimes) throw unavailable();
    const snapshot = await this.d.store.latestSnapshot(c.eventId);
    // 사건은 고정한 판에서만 생긴다. 판이 없으면 읽을 범위를 알 수 없다
    if (!snapshot) throw unavailable();
    return {
      case: c,
      source: this.d.stepTimes,
      saleStartMs: schedule.opensAtMs,
      frozenAtMs: snapshot.frozenAtMs,
      behaviorAvailable: now < ipExpiresAt(schedule) && !snapshot.reduced,
    };
  }

  async #read<T>(read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (error) {
      if (error instanceof FraudGraphUnavailableError) throw unavailable();
      throw error;
    }
  }
}
