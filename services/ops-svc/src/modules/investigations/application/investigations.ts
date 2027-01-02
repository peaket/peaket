// F-04-12 조사 응용 서비스. 바깥의 입구다: 후보·사건 조회와 고치기, 다시 돌리기를 하고,
// 권한·접속기록(investigation-access)과 원천 열람·양도 잠금·소명 사본·소명 요청(case-*)은 그 파일로 넘긴다.
import { caseAppealsOf } from '../domain/case-appeals.js';
import { randomUUID } from 'node:crypto';
import { parseIfMatch, type AdminIdentity } from '../../admin-accounts/index.js';
import type { SaleScheduleSource } from '../../readiness/index.js';
import {
  activeMembers,
  autoRetriesLeftOf,
  problem,
  rerunDecision,
  type FraudCaseRecord,
  type FraudClusterRecord,
  type FraudRunRecord,
} from '../domain/investigation.js';
import { CaseAlreadyExistsError, type CaseWriteOptions, type IdempotentWrite } from '../domain/ports.js';
import { allItems, withCursorProblem } from './list-pages.js';
import type {
  FraudAlerts,
  FraudAppealCopies,
  FraudForensicsRunner,
  FraudGraphSource,
  FraudGraphView,
  FraudLabels,
  FraudNotifier,
  FraudOpsEventSink,
  FraudTicketDirectory,
  InvestigationAccessLog,
  InvestigationStore,
  IpRevealLimiter,
  SnapshotVerifier,
  TransferLocks,
} from '../domain/ports.js';
import { cancelledTicketIdsOf } from '../domain/fraud-summary.js';
import { snapshotView, runView, caseView, clusterView } from './case-views.js';
import { scheduleOf, sourceExpiresAt, cancelDeadlineAt, ipExpiresAt } from './case-schedule.js';
import { CaseStepTimes } from './case-step-times.js';
import { RuleTrials, type RuleTrialsDeps } from './rule-trials.js';
import { caseReplayOf, isNamedProblem } from './case-idempotency.js';
import { applyCasePatch, type AccountDecision, type CasePatchBody } from './case-patch.js';
import { InvestigationAccess } from './investigation-access.js';
import { CaseTransferLocks } from './case-transfer-locks.js';
import { CaseAppealCopies } from './case-appeal-copies.js';
import { CaseSources } from './case-sources.js';
import { CaseAppeals } from './case-appeals.js';
import { iso } from './iso.js';
import type { StepTimeSource } from '../domain/step-times.js';
import type { RuleThresholdChanges, RuleTrialVerdict } from '../domain/rule-trial.js';

export interface FraudActor {
  readonly accountId: string;
  readonly role: string;
}

/** clusterId와 ruleTrialClusterId 가운데 하나만 온다 */
export interface CaseCreateBody {
  readonly clusterId?: string;
  readonly ruleTrialClusterId?: string;
  readonly reasonCategory?: string;
}

export interface InvestigationsDeps {
  /** 소명 글(core-svc, ADR-0625). 없으면 글 없이 목록만 준다 */
  readonly appealRecords?: Pick<import('../domain/ports.js').AppealRecordsPort, 'texts'>;
  readonly store: InvestigationStore;
  readonly identity: Pick<AdminIdentity, 'designations'>;
  readonly schedule: SaleScheduleSource;
  readonly fraud?: import('./fraud-actions.js').FraudActions;
  readonly locks: TransferLocks;
  readonly notifier: FraudNotifier;
  readonly labels: FraudLabels;
  readonly alerts: FraudAlerts;
  readonly access: InvestigationAccessLog;
  readonly events: FraudOpsEventSink;
  readonly verifier: SnapshotVerifier;
  readonly now: () => number;
  readonly audit?: { append(r: { recordType: string; recordId: string; payload: Record<string, unknown>; nowMs: number }): Promise<void> };
  readonly runner?: FraudForensicsRunner;
  /** F-04-15 소명 화면용 사본. 없으면 사본을 쓰지 않는다 */
  readonly copies?: FraudAppealCopies;
  /** F-04-15 결제자별 잠긴 표를 사본에 싣기 위한 티켓 조회 */
  readonly tickets?: Pick<FraudTicketDirectory, 'listForAction'>;
  /** F-04-15 사건 상세 evidenceBundleIds. 없으면 빈 목록 */
  readonly evidence?: { listBundleIds(eventId: string, caseId: string): Promise<readonly string[]> };
  /** SCR-071 연결 그래프·IP 원문(IR-01). 없으면 빈 그래프이고 IP 원문은 열 수 없다. */
  readonly graph?: FraudGraphSource;
  /** IP 원문 하루 상한. 없으면 원문 열기를 503으로 닫는다. */
  readonly graphLimiter?: IpRevealLimiter;
  /** 단계 시각표의 원천. 없으면 503이다 */
  readonly stepTimes?: StepTimeSource;
  /** 규칙 돌려 보기. 없으면 꺼진 환경과 같다 */
  readonly ruleTrials?: RuleTrialsDeps;
  /** 원래 IP를 바꾼 값으로 줄여 1년 두는가(ADR-0668). 없으면 30일에 모두 지우는 것으로 본다 */
  readonly keepReduced?: boolean;
}

const etag = (version: number): string => `"${version}"`;
const invalidCursor = () => problem('invalid-cursor', 400, '커서가 올바르지 않습니다');
const uniqueViolation = (e: unknown): boolean => {
  const any = e as { code?: unknown; cause?: { code?: unknown } } | undefined;
  return any?.code === '23505' || any?.cause?.code === '23505';
};

export { etag };

export class Investigations {
  readonly #access: InvestigationAccess;
  readonly #locks: CaseTransferLocks;
  readonly #copies: CaseAppealCopies;
  readonly #sources: CaseSources;
  readonly #appeals: CaseAppeals;
  readonly #stepTimes: CaseStepTimes;
  readonly #trials: RuleTrials | undefined;

  constructor(private readonly d: InvestigationsDeps) {
    this.#access = new InvestigationAccess(d);
    this.#locks = new CaseTransferLocks(d);
    this.#copies = new CaseAppealCopies(d);
    this.#sources = new CaseSources(d, this.#access);
    this.#stepTimes = new CaseStepTimes(d, this.#access);
    this.#trials = d.ruleTrials ? new RuleTrials({ ...d, trials: d.ruleTrials }, this.#access) : undefined;
    this.#appeals = new CaseAppeals(d, { access: this.#access, locks: this.#locks, copies: this.#copies });
  }

  async authorize(actor: FraudActor, action: string, ids: { eventId?: string; caseId?: string; clusterId?: string }): Promise<void> {
    return this.#access.authorize(actor, action, ids);
  }

  async allow(
    actor: FraudActor,
    action: string,
    ids: { eventId?: string; caseId?: string; clusterId?: string },
    rows: number,
    opts: { audit?: boolean; accounts?: number } = {},
  ): Promise<void> {
    return this.#access.allow(actor, action, ids, rows, opts);
  }

  async overview(actor: FraudActor, eventId: string): Promise<Record<string, unknown>> {
    await this.authorize(actor, 'FRAUD_OVERVIEW', { eventId });
    const schedule = await scheduleOf(this.d.schedule, eventId);
    const [snapshot, run, counts] = await Promise.all([
      this.d.store.latestSnapshot(eventId),
      this.d.store.latestRun(eventId),
      this.d.store.countCases(eventId),
    ]);
    let accepted = 0;
    let judged = 0;
    let cancelledTickets = 0;
    const restrictedAccounts = new Set<string>();
    for await (const c of allItems((p) => this.d.store.listCases({ eventId, ...p }))) {
      for (const m of activeMembers(c)) {
        if (m.appealResult === 'ACCEPTED') accepted += 1;
        if (m.appealResult === 'ACCEPTED' || m.appealResult === 'REJECTED') judged += 1;
      }
      cancelledTickets += cancelledTicketIdsOf(c).length;
      for (const accountId of (await this.#restrictionsOf(c)).keys()) restrictedAccounts.add(accountId);
    }
    const nowMs = this.d.now();
    const sourceExpiresAtMs = sourceExpiresAt(schedule, this.d.keepReduced);
    const out = {
      eventId,
      snapshot: snapshotView(snapshot),
      latestRun: runView(run),
      rerunAllowed: run?.status === 'FAILED' && autoRetriesLeftOf(run) === 0 && nowMs < sourceExpiresAtMs,
      summary: {
        clusterCount: run?.clusterCount ?? 0,
        caseCount: counts.total,
        byStatus: counts.byStatus,
        actionedTicketCount: cancelledTickets,
        restrictedAccountCount: restrictedAccounts.size,
        appealAcceptedRatio: judged === 0 ? null : accepted / judged,
      },
      cancelDeadlineAt: iso(cancelDeadlineAt(schedule)),
      sourceExpiresAt: iso(sourceExpiresAtMs),
      ipExpiresAt: this.d.keepReduced ? iso(ipExpiresAt(schedule)) : null,
      ipRemovedAt: iso(snapshot?.reduced?.atMs ?? null),
    };
    await this.allow(actor, 'FRAUD_OVERVIEW', { eventId }, counts.total);
    return out;
  }

  async listClusters(
    actor: FraudActor,
    q: { eventId: string; sort: 'SCORE_DESC' | 'PURCHASE_RATIO_DESC' | 'LATEST'; cursor?: string; limit: number },
  ): Promise<Record<string, unknown>> {
    await this.authorize(actor, 'FRAUD_CLUSTER_LIST', { eventId: q.eventId });
    const lastRun = await this.d.store.latestRun(q.eventId);
    const generation = lastRun?.generation ?? 1;
    const page = await withCursorProblem(this.d.store.listClusters({ ...q, generation }), invalidCursor);
    const items = await Promise.all(
      page.items.map(async (c) => {
        const found = await this.d.store.findCaseByCluster(c.clusterId);
        return clusterView(c, found?.caseId ?? null, found?.status ?? null, this.d.now());
      }),
    );
    await this.allow(actor, 'FRAUD_CLUSTER_LIST', { eventId: q.eventId }, items.length);
    return { items, nextCursor: page.nextCursor };
  }

  async getCluster(actor: FraudActor, clusterId: string): Promise<Record<string, unknown>> {
    await this.authorize(actor, 'FRAUD_CLUSTER_GET', { clusterId });
    const c = await this.d.store.getCluster(clusterId);
    if (!c) throw problem('not-found', 404, '후보 묶음을 찾을 수 없습니다');
    const found = await this.d.store.findCaseByCluster(clusterId);
    const out = clusterView(c, found?.caseId ?? null, found?.status ?? null, this.d.now());
    await this.allow(actor, 'FRAUD_CLUSTER_GET', { clusterId }, c.accountCount);
    return out;
  }

  async createCase(
    actor: FraudActor,
    body: CaseCreateBody,
    idem?: IdempotentWrite,
  ): Promise<{ view: Record<string, unknown>; location: string }> {
    // 지정 확인이 멱등 재생보다 먼저다(IR-01). 재생도 접속기록·감사를 남긴다
    await this.authorize(actor, 'FRAUD_CASE_CREATE', body.clusterId ? { clusterId: body.clusterId } : {});
    if (idem) {
      const replay = await caseReplayOf(this.d.store, idem) as { view: Record<string, unknown>; location: string } | undefined;
      if (replay) {
        const view = replay.view;
        await this.allow(actor, 'FRAUD_CASE_CREATE', { caseId: String(view.caseId), eventId: String(view.eventId) }, Number(view.accountCount ?? 0));
        return replay;
      }
    }
    const { cluster, fromTrial } = await this.#clusterToOpen(body);
    const schedule = await scheduleOf(this.d.schedule, cluster.eventId);
    const nowMs = this.d.now();
    const caseId = randomUUID();
    const members = cluster.members.map((m) => ({
      ...m,
      addedBy: 'SYSTEM' as const,
      appealResult: 'NOT_REQUESTED' as const,
      appealDueAtMs: null,
      lockExpiresAtMs: null,
    }));
    const created: FraudCaseRecord = {
      caseId,
      eventId: cluster.eventId,
      clusterId: cluster.clusterId,
      ...(cluster.ruleTrialId ? { ruleTrialId: cluster.ruleTrialId } : {}),
      status: 'INVESTIGATING',
      reasonCategory: (body.reasonCategory ?? 'MACRO_BOT') as FraudCaseRecord['reasonCategory'],
      assigneeId: actor.accountId,
      cancelDeadlineAtMs: cancelDeadlineAt(schedule),
      appealDueAtMs: null,
      approvalId: null,
      investigatorOpinion: null,
      outcomeLabel: null,
      version: 1,
      createdAtMs: nowMs,
      closedAtMs: null,
      members,
      events: [{ seq: 1, kind: 'CREATED', actorId: actor.accountId, note: null, detail: { reasonCategory: body.reasonCategory ?? 'MACRO_BOT', ...(cluster.ruleTrialId ? { ruleTrialId: cluster.ruleTrialId } : {}) }, occurredAtMs: nowMs }],
    };
    const snapshot = await this.d.store.latestSnapshot(cluster.eventId);
    const result = { view: caseView(created, nowMs, snapshot), location: `/v1/ops/fraud-cases/${caseId}` };
    const audit = this.#access.caseAudit(actor, 'FRAUD_CASE_CREATE', { caseId, eventId: cluster.eventId }, members.length);
    try {
      const write = await this.d.store.putCase(created, { ...(idem ? { idem } : {}), ...(fromTrial ? { fromTrial } : {}), audit, result });
      if (write?.replayed) {
        await this.allow(actor, 'FRAUD_CASE_CREATE', { caseId, eventId: cluster.eventId }, members.length);
        return write.result as { view: Record<string, unknown>; location: string };
      }
    } catch (e) {
      if (e instanceof CaseAlreadyExistsError || uniqueViolation(e)) throw problem('fraud-case-exists', 409, '이 묶음으로 만든 사건이 이미 있습니다');
      if (isNamedProblem(e)) throw e;
      throw problem('dependency-unavailable', 503, '사건을 저장하지 못했습니다');
    }
    await this.#access.auditIfStoreCannot(audit);
    await this.allow(actor, 'FRAUD_CASE_CREATE', { caseId, eventId: cluster.eventId }, members.length, { audit: false });
    return result;
  }

  /** 사건으로 옮길 묶음. 후보 묶음이나 규칙 돌려 보기의 걸린 줄 가운데 하나다 */
  async #clusterToOpen(body: CaseCreateBody): Promise<{ cluster: FraudClusterRecord; fromTrial?: CaseWriteOptions['fromTrial'] }> {
    const { clusterId, ruleTrialClusterId: rowId } = body;
    if ((clusterId === undefined) === (rowId === undefined)) throw problem('invalid-body', 400, '후보 묶음이나 걸린 묶음 가운데 하나를 골라 주세요');
    if (rowId !== undefined) {
      const { cluster, ruleVersion } = await this.#ruleTrials().clusterForCase(rowId);
      return { cluster, fromTrial: { rowId, cluster, ruleVersion } };
    }
    const cluster = await this.d.store.getCluster(clusterId!);
    if (!cluster) throw problem('not-found', 404, '후보 묶음을 찾을 수 없습니다');
    if (await this.d.store.findCaseByCluster(cluster.clusterId)) throw problem('fraud-case-exists', 409, '이 묶음으로 만든 사건이 이미 있습니다');
    return { cluster };
  }

  #ruleTrials(): RuleTrials {
    if (!this.#trials) throw problem('fraud-rule-trial-disabled', 403, '이 환경에서는 규칙 돌려 보기를 쓸 수 없습니다');
    return this.#trials;
  }

  async listRuleTrials(actor: FraudActor, eventId: string, page: { cursor?: string; limit: number }): Promise<Record<string, unknown>> {
    return (await this.#trialsFor(actor, 'FRAUD_RULE_TRIAL_LIST', eventId)).list(actor, eventId, page);
  }

  async startRuleTrial(actor: FraudActor, eventId: string, body: { thresholds: RuleThresholdChanges; reason: string }, idem: IdempotentWrite): Promise<Record<string, unknown>> {
    return (await this.#trialsFor(actor, 'FRAUD_RULE_TRIAL_START', eventId)).start(actor, eventId, body, idem);
  }

  async ruleTrialClusters(actor: FraudActor, trialId: string): Promise<{ items: Record<string, unknown>[] }> {
    return (await this.#trialsFor(actor, 'FRAUD_RULE_TRIAL_CLUSTERS')).clusters(actor, trialId);
  }

  async setRuleTrialVerdict(actor: FraudActor, rowId: string, verdict: RuleTrialVerdict): Promise<Record<string, unknown>> {
    return (await this.#trialsFor(actor, 'FRAUD_RULE_TRIAL_VERDICT')).setVerdict(actor, rowId, verdict);
  }

  /** 켜지 않은 환경에서도 지정부터 본다. 지정이 없는 사람에게 기능이 꺼졌는지 알리지 않는다 */
  async #trialsFor(actor: FraudActor, work: string, eventId?: string): Promise<RuleTrials> {
    if (!this.#trials) await this.authorize(actor, work, eventId === undefined ? {} : { eventId });
    return this.#ruleTrials();
  }

  async stepTimes(actor: FraudActor, caseId: string): Promise<Record<string, unknown>> {
    return this.#stepTimes.table(actor, caseId);
  }

  async memberJourneys(actor: FraudActor, caseId: string, accountId: string): Promise<Record<string, unknown>> {
    return this.#stepTimes.member(actor, caseId, accountId);
  }

  async listCases(
    actor: FraudActor,
    q: { eventId?: string; status?: readonly FraudCaseRecord['status'][]; cursor?: string; limit: number },
  ): Promise<Record<string, unknown>> {
    await this.authorize(actor, 'FRAUD_CASE_LIST', q.eventId ? { eventId: q.eventId } : {});
    const page = await withCursorProblem(this.d.store.listCases(q), invalidCursor);
    const items = page.items.map((c) => caseView(c, this.d.now()));
    await this.allow(actor, 'FRAUD_CASE_LIST', q.eventId ? { eventId: q.eventId } : {}, items.length);
    return { items, nextCursor: page.nextCursor };
  }

  async getCase(actor: FraudActor, caseId: string): Promise<{ view: Record<string, unknown>; version: number }> {
    await this.authorize(actor, 'FRAUD_CASE_GET', { caseId });
    const c = await this.d.store.getCase(caseId);
    if (!c) throw problem('not-found', 404, '사건을 찾을 수 없습니다');
    const snapshot = await this.d.store.latestSnapshot(c.eventId);
    const schedule = await this.d.schedule.get(c.eventId).catch(() => null);
    const evidenceBundleIds = this.d.evidence ? await this.d.evidence.listBundleIds(c.eventId, caseId).catch(() => []) : [];
    const restrictedUntil = await this.#restrictionsOf(c);
    await this.allow(actor, 'FRAUD_CASE_GET', { caseId }, c.members.length);
    return { view: caseView(c, this.d.now(), snapshot, schedule?.entryOpensAtMs, evidenceBundleIds, restrictedUntil), version: c.version };
  }

  /** 이 사건으로 지금 이용 제한 중인 계정과 끝 시각. 제한을 건 적이 없는 사건은 묻지 않는다 */
  async #restrictionsOf(c: FraudCaseRecord): Promise<ReadonlyMap<string, number>> {
    const wasRestricted = c.events.some((e) => e.kind === 'ACTION_EXECUTED' && e.detail?.action === 'RESTRICT');
    return wasRestricted && this.d.fraud ? this.d.fraud.activeRestrictionsOf(c.caseId) : new Map();
  }

  /** 사건에 이어진 소명·이의·받은 사람의 진술과 그 글(ADR-0625). 글을 읽지 못해도 목록은 준다 */
  async caseAppeals(actor: FraudActor, caseId: string): Promise<{ items: Record<string, unknown>[] }> {
    await this.authorize(actor, 'FRAUD_CASE_APPEALS', { caseId });
    const c = await this.d.store.getCase(caseId);
    if (!c) throw problem('not-found', 404, '사건을 찾을 수 없습니다');
    const appeals = caseAppealsOf(c);
    const texts = appeals.length > 0 ? await this.d.appealRecords?.texts(appeals.map((a) => a.appealId)).catch(() => undefined) : undefined;
    await this.allow(actor, 'FRAUD_CASE_APPEALS', { caseId }, appeals.length);
    return {
      items: appeals.map((a) => {
        const text = texts?.get(a.appealId);
        return { appealId: a.appealId, accountId: a.accountId, type: a.type, submittedAt: iso(a.receivedAtMs), body: text?.body ?? null, bodyUnavailable: !text };
      }),
    };
  }

  /** SCR-071 연결 그래프. IP는 가린 label만 주고 원문은 ipReveal로만 연다(IR-01). */
  async graph(actor: FraudActor, caseId: string): Promise<FraudGraphView> {
    return this.#sources.graph(actor, caseId);
  }

  async ipReveal(actor: FraudActor, caseId: string, body: { nodeIds?: unknown; reason?: unknown }): Promise<{ items: readonly { nodeId: string; ip: string }[] }> {
    return this.#sources.ipReveal(actor, caseId, body);
  }

  async patchCase(
    actor: FraudActor,
    caseId: string,
    ifMatch: string | undefined,
    body: CasePatchBody,
  ): Promise<{ view: Record<string, unknown>; version: number }> {
    await this.authorize(actor, 'FRAUD_CASE_PATCH', { caseId });
    const current = await this.d.store.getCase(caseId);
    if (!current) throw problem('not-found', 404, '사건을 찾을 수 없습니다');
    const version = parseIfMatch(ifMatch);
    if (version === null) throw problem('precondition-required', 428, '고칠 판(If-Match)을 보내 주세요');
    if (version !== current.version) throw problem('precondition-failed', 412, '다른 곳에서 이 사건을 먼저 고쳤습니다');
    const nowMs = this.d.now();
    if (body.objectionDecisions && body.objectionDecisions.length > 0) return this.#decideObjections(actor, current, body, body.objectionDecisions, nowMs);
    const { next, events, lockReleases, label } = applyCasePatch(current, body, actor.accountId, nowMs);
    const released = [...new Set(lockReleases)];
    // 저장 전에 풀어 해제 실패가 '정상 종료인데 표는 잠김'으로 남지 않게 한다(IR-08)
    if (released.length > 0) await this.#locks.release(caseId, current.eventId, released, actor);
    const audit = this.#access.caseAudit(actor, 'FRAUD_CASE_PATCH', { caseId }, next.members.length);
    let outcome: Awaited<ReturnType<InvestigationStore['updateCase']>>;
    try {
      outcome = await this.d.store.updateCase({ ...next, events: current.events }, current.version, events, { audit });
    } catch {
      await this.#locks.relock(caseId, released, actor, nowMs);
      throw problem('dependency-unavailable', 503, '사건을 저장하지 못했습니다');
    }
    if (!outcome.ok) {
      await this.#locks.relock(caseId, released, actor, nowMs);
      throw problem('precondition-failed', 412, '다른 곳에서 이 사건을 먼저 고쳤습니다');
    }
    await this.#access.auditIfStoreCannot(audit);
    if (label) await this.d.labels.apply({ eventId: current.eventId, caseId, accountIds: released, label });
    const saved = await this.d.store.getCase(caseId);
    const out = saved ?? next;
    // 판단한 계정의 사본을, 판단 없이 계정을 빼서 정상 종료됐으면 모든 계정의 사본을 다시 쓴다
    const decidedAccounts = [...new Set((body.appealDecisions ?? []).map((d) => d.accountId))];
    if (decidedAccounts.length > 0) await this.#copies.writeDecision(out, current.eventId, decidedAccounts);
    else if (out.status === 'CLEARED') await this.#copies.writeDecision(out, current.eventId, out.members.map((m) => m.accountId));
    const snapshot = await this.d.store.latestSnapshot(out.eventId);
    await this.allow(actor, 'FRAUD_CASE_PATCH', { caseId }, out.members.length, { audit: false });
    return { view: caseView(out, nowMs, snapshot), version: out.version };
  }

  /** 이의 판단은 조치 승인 모듈이 저장한다. 같은 요청의 메모·의견 같은 다른 칸도 한 번에 쓴다 */
  async #decideObjections(
    actor: FraudActor,
    current: FraudCaseRecord,
    body: CasePatchBody,
    decisions: AccountDecision[],
    nowMs: number,
  ): Promise<{ view: Record<string, unknown>; version: number }> {
    if (!this.d.fraud) throw problem('dependency-unavailable', 503, '조치 승인 모듈이 조립되지 않았습니다');
    const { caseId } = current;
    const { objectionDecisions: _, ...others } = body;
    const patched = Object.values(others).some((v) => v !== undefined && !(Array.isArray(v) && v.length === 0)) ? applyCasePatch(current, others, actor.accountId, nowMs) : { next: current, events: [] };
    const audit = this.#access.caseAudit(actor, 'FRAUD_CASE_PATCH', { caseId }, current.members.length);
    const decided = await this.d.fraud.decideObjections(actor, { ...patched.next, version: current.version }, decisions, { events: patched.events, audit });
    await this.#access.auditIfStoreCannot(audit);
    const snapshot = await this.d.store.latestSnapshot(decided.eventId);
    await this.allow(actor, 'FRAUD_CASE_PATCH', { caseId }, decided.members.length, { audit: false });
    return { view: caseView(decided, nowMs, snapshot), version: decided.version };
  }

  async actionRequest(
    actor: FraudActor,
    caseId: string,
    idem: IdempotentWrite,
    body: { fraudAction: 'CANCEL_TICKETS' | 'RESTRICT' | 'LIFT_RESTRICTION'; accountIds: string[]; ticketIds?: string[]; restrictionEndsAt?: string | null; reason: string },
  ): Promise<Record<string, unknown>> {
    await this.authorize(actor, 'FRAUD_CASE_ACTION_REQUEST', { caseId });
    if (!this.d.fraud) throw problem('dependency-unavailable', 503, '조치 승인 모듈이 조립되지 않았습니다');
    const out = await this.d.fraud.request(actor, caseId, idem, body);
    await this.allow(actor, 'FRAUD_CASE_ACTION_REQUEST', { caseId }, body.accountIds.length);
    return out;
  }

  async clearance(
    actor: FraudActor,
    caseId: string,
    ifMatch: string | undefined,
    idem: IdempotentWrite,
    body: { reason: string; outcomeLabel: 'HUMAN' | 'NONE' },
  ): Promise<{ view: Record<string, unknown>; version: number }> {
    await this.authorize(actor, 'FRAUD_CASE_CLEARANCE', { caseId });
    if (!this.d.fraud) throw problem('dependency-unavailable', 503, '조치 승인 모듈이 조립되지 않았습니다');
    const out = await this.d.fraud.clearance(actor, caseId, ifMatch, body, idem);
    await this.allow(actor, 'FRAUD_CASE_CLEARANCE', { caseId }, 1);
    return out;
  }

  async appeal(
    actor: FraudActor,
    caseId: string,
    idem: IdempotentWrite,
    body: { accountIds: string[]; reasonCategories: FraudCaseRecord['reasonCategory'][]; dueAt: string },
  ): Promise<Record<string, unknown>> {
    return this.#appeals.request(actor, caseId, idem, body);
  }

  async rerun(actor: FraudActor, eventId: string): Promise<Record<string, unknown>> {
    await this.authorize(actor, 'FRAUD_CLUSTER_RERUN', { eventId });
    const schedule = await scheduleOf(this.d.schedule, eventId);
    const last = await this.d.store.latestRun(eventId);
    const decision = rerunDecision({ last, nowMs: this.d.now(), sourceExpiresAtMs: sourceExpiresAt(schedule, this.d.keepReduced) });
    if (!decision.allowed) throw problem(decision.type, decision.status, decision.type);
    const nowMs = this.d.now();
    const run: FraudRunRecord = {
      eventId,
      generation: decision.generation,
      attempt: decision.attempt,
      trigger: 'MANUAL',
      snapshotVersion: last!.snapshotVersion,
      ruleVersion: last!.ruleVersion,
      status: 'RUNNING',
      failureReason: null,
      resultFingerprint: null,
      clusterCount: null,
      startedAtMs: nowMs,
      finishedAtMs: null,
    };
    try {
      await this.d.store.putRun(run);
    } catch (e) {
      // 두 사람이 함께 눌렀다. 먼저 넣은 쪽의 계산이 돌고 있다
      if (uniqueViolation(e)) throw problem('fraud-run-in-progress', 409, '이미 다시 계산하고 있습니다');
      throw e;
    }
    this.d.events.emit({
      opsEvent: 'FRAUD_CLUSTER_RUN',
      stage: 'STARTED',
      eventId,
      generation: run.generation,
      attempt: run.attempt,
      trigger: 'MANUAL',
      result: 'STARTED',
    });
    await this.allow(actor, 'FRAUD_CLUSTER_RERUN', { eventId }, 1);
    return runView(run)!;
  }
}
