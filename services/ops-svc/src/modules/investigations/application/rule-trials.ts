// 규칙 돌려 보기의 접수·목록·확인(SCR-070 ⑥, docs/features/forensic-replay.md §2.4·§3.3·§6.5, FX-T26·FX-T28, ADR-0701).
// 여기서는 계산하지 않는다. 접수한 시험은 rule-trial-worker.ts가 뒤에서 돌린다.
import { randomUUID } from 'node:crypto';
import { problem, type FraudClusterMemberRecord, type FraudClusterRecord, type FraudRunRecord } from '../domain/investigation.js';
import type { IdempotentWrite } from '../domain/ports.js';
import {
  acceptedChanges,
  kstDayStartMs,
  RULE_THRESHOLD_NAMES,
  RULE_THRESHOLD_RANGES,
  RULE_TRIAL_DAILY_LIMIT,
  RULE_TRIAL_LIST_KEEP_MS,
  type RuleThresholdChanges,
  type RuleThresholds,
  type RuleTrialClusterRecord,
  type RuleTrialRecord,
  type RuleTrialVerdict,
} from '../domain/rule-trial.js';
import { RuleTrialInProgressError, type RuleTrialRunner, type RuleTrialStore } from '../domain/rule-trial-ports.js';
import { bareProblem } from './bare-problem.js';
import { caseReplayOf } from './case-idempotency.js';
import { scheduleOf, sourceExpiresAt } from './case-schedule.js';
import type { InvestigationAccess } from './investigation-access.js';
import type { FraudActor, InvestigationsDeps } from './investigations.js';
import { iso } from './iso.js';
import { withCursorProblem } from './list-pages.js';
import { trialAudit } from './rule-trial-audit.js';

/** 켜고 끄는 값(PEAKET_FRAUD_RULE_TRIAL). 비우면 켠 것이고, 모르는 값이면 끈 것으로 본다 */
export function ruleTrialEnabledFromEnv(env: Readonly<Record<string, string | undefined>>): boolean {
  const raw = env.PEAKET_FRAUD_RULE_TRIAL?.trim();
  return raw === undefined || raw === '' || raw === 'on';
}

export interface RuleTrialsDeps {
  readonly enabled: boolean;
  readonly store: RuleTrialStore;
  readonly runner: RuleTrialRunner;
  /** 아직 후보를 계산하지 않은 회차에 보일 배포 규칙 판 */
  readonly deployedRuleVersion: string;
}

type Startable = 'READY' | 'RUN_NOT_DONE' | 'IN_PROGRESS' | 'SOURCE_EXPIRED' | 'DAILY_LIMIT';

const REFUSALS: Readonly<Record<Exclude<Startable, 'READY'>, () => ReturnType<typeof problem>>> = {
  SOURCE_EXPIRED: () => problem('investigation-source-expired', 410, '조사 원천 보존 기간이 끝났습니다'),
  RUN_NOT_DONE: () => problem('fraud-run-not-done', 409, '이 회차의 후보 묶음이 나온 뒤에 돌릴 수 있습니다'),
  IN_PROGRESS: () => problem('fraud-rule-trial-in-progress', 409, '이 회차에서 다른 시험을 계산하고 있습니다'),
  DAILY_LIMIT: () => problem('fraud-rule-trial-rate-limited', 429, '오늘 돌릴 수 있는 횟수를 다 썼습니다'),
};

const rowNotFound = () => problem('not-found', 404, '걸린 묶음을 찾을 수 없습니다');
const listExpired = () => problem('fraud-rule-trial-list-expired', 410, '걸린 목록의 보존 기간이 지났습니다');

export function clusterRowView(r: RuleTrialClusterRecord): Record<string, unknown> {
  return {
    rowId: r.rowId,
    kind: r.kind,
    accountCount: r.members.length,
    members: r.members.map((m) => ({ accountId: m.accountId, ticketCount: m.ticketCount })),
    signals: r.signals,
    sharedAttributes: r.sharedAttributes,
    purchaseCount: r.purchaseCount,
    limitPerPerson: r.limitPerPerson,
    scoreBand: r.scoreBand,
    caseId: r.createdCaseId ?? r.existingCaseId,
    verdict: r.verdict,
    verdictAt: iso(r.verdictAtMs),
  };
}

export class RuleTrials {
  constructor(
    private readonly d: Pick<InvestigationsDeps, 'store' | 'schedule' | 'now' | 'keepReduced'> & { readonly trials: RuleTrialsDeps },
    private readonly access: InvestigationAccess,
  ) {}

  async list(actor: FraudActor, eventId: string, page: { cursor?: string; limit: number }): Promise<Record<string, unknown>> {
    await this.#authorize(actor, 'FRAUD_RULE_TRIAL_LIST', eventId);
    const { trials } = this.d;
    const schedule = await scheduleOf(this.d.schedule, eventId);
    const expiresAtMs = sourceExpiresAt(schedule, this.d.keepReduced);
    const run = await this.d.store.latestRun(eventId);
    const ruleVersion = run?.ruleVersion ?? trials.deployedRuleVersion;
    const [thresholds, used, found] = await Promise.all([this.#rules(ruleVersion), this.#usedToday(actor), withCursorProblem(trials.store.list({ eventId, ...page }), () => problem('invalid-cursor', 400, '커서가 올바르지 않습니다'))]);
    const view = {
      items: found.items.map((t) => this.#trialView(t, expiresAtMs)),
      nextCursor: found.nextCursor,
      rules: {
        ruleVersion,
        thresholds: RULE_THRESHOLD_NAMES.map((name) => ({ name, current: thresholds[name], ...RULE_THRESHOLD_RANGES[name] })),
        remainingToday: Math.max(0, RULE_TRIAL_DAILY_LIMIT - used),
        startable: await this.#startable(run, eventId, expiresAtMs, used),
      },
    };
    await this.access.allow(actor, 'FRAUD_RULE_TRIAL_LIST', { eventId }, found.items.length, { accounts: 0 });
    return view;
  }

  async start(actor: FraudActor, eventId: string, body: { thresholds: RuleThresholdChanges; reason: string }, idem: IdempotentWrite): Promise<Record<string, unknown>> {
    await this.#authorize(actor, 'FRAUD_RULE_TRIAL_START', eventId);
    const { store } = this.d.trials;
    const replay = await caseReplayOf(this.d.store, idem);
    if (replay) return replay as Record<string, unknown>;
    const reason = body.reason.trim();
    if (reason.length < 5) throw problem('invalid-body', 400, '돌리는 까닭을 5자 넘게 적어 주세요');
    const schedule = await scheduleOf(this.d.schedule, eventId);
    const expiresAtMs = sourceExpiresAt(schedule, this.d.keepReduced);
    const run = await this.d.store.latestRun(eventId);
    const startable = await this.#startable(run, eventId, expiresAtMs, await this.#usedToday(actor));
    if (startable !== 'READY') throw REFUSALS[startable]();
    const { ruleVersion, snapshotVersion } = run!;
    const baseThresholds = await this.#rules(ruleVersion);
    const changes = acceptedChanges(baseThresholds, body.thresholds);
    if (!changes) throw problem('fraud-rule-trial-invalid', 422, '바꿀 값이 범위를 벗어났거나 지금 값과 같습니다');
    const nowMs = this.d.now();
    const trial: RuleTrialRecord = {
      trialId: randomUUID(),
      eventId,
      snapshotVersion,
      ruleVersion,
      baseThresholds,
      changes,
      reason,
      status: 'RUNNING',
      failureReason: null,
      requestedBy: actor.accountId,
      requestedAtMs: nowMs,
      finishedAtMs: null,
      counts: null,
      verdicts: { fraud: 0, normal: 0, unknown: 0 },
    };
    const view = this.#trialView(trial, expiresAtMs);
    const audit = trialAudit('FRAUD_RULE_TRIAL_STARTED', trial, nowMs, { reason, actorId: actor.accountId, role: actor.role });
    try {
      const written = await store.create(trial, { audit, idem, result: view });
      return written.replayed ? (written.result as Record<string, unknown>) : view;
    } catch (error) {
      if (error instanceof RuleTrialInProgressError) throw REFUSALS.IN_PROGRESS();
      throw error;
    }
  }

  async clusters(actor: FraudActor, trialId: string): Promise<{ items: Record<string, unknown>[] }> {
    await this.#authorize(actor, 'FRAUD_RULE_TRIAL_CLUSTERS');
    const { eventId } = await this.#openList(trialId);
    const rows = await this.d.trials.store.clusters(trialId);
    const accounts = new Set(rows.flatMap((r) => r.members.map((m) => m.accountId)));
    await this.access.allow(actor, 'FRAUD_RULE_TRIAL_CLUSTERS', { eventId }, rows.length, { accounts: accounts.size });
    return { items: rows.map(clusterRowView) };
  }

  async setVerdict(actor: FraudActor, rowId: string, verdict: RuleTrialVerdict): Promise<Record<string, unknown>> {
    await this.#authorize(actor, 'FRAUD_RULE_TRIAL_VERDICT');
    const found = await this.d.trials.store.getCluster(rowId);
    if (!found) throw rowNotFound();
    const { trialId } = found;
    const trial = await this.#openList(trialId);
    const nowMs = this.d.now();
    const audit = trialAudit('FRAUD_RULE_TRIAL_VERDICT', trial, nowMs, { rowId, verdict, actorId: actor.accountId, role: actor.role });
    const row = await this.d.trials.store.setVerdict({ trialId, rowId, verdict, actorId: actor.accountId, nowMs, audit });
    if (!row) throw rowNotFound();
    return clusterRowView(row);
  }

  /** 새로 걸린 줄을 사건으로 옮길 후보 묶음으로 바꾼다. 이미 옮겼거나 목록이 지워졌으면 던진다 */
  async clusterForCase(rowId: string): Promise<{ cluster: FraudClusterRecord; ruleVersion: string }> {
    this.#assertEnabled();
    const row = await this.d.trials.store.getCluster(rowId);
    // 빠진 묶음은 지금 규칙의 후보라 후보 묶음 목록에서 사건을 만든다
    if (!row || row.kind !== 'ADDED') throw problem('not-found', 404, '새로 걸린 묶음을 찾을 수 없습니다');
    if (row.createdCaseId) throw problem('fraud-case-exists', 409, '이 묶음으로 만든 사건이 이미 있습니다');
    const trial = await this.#openList(row.trialId);
    const members = row.members.map((m): FraudClusterMemberRecord => ({ accountId: m.accountId, ticketCount: m.ticketCount, signals: [...m.signals], addedBy: 'SYSTEM', removedAtMs: null, appealResult: 'NOT_REQUESTED', appealDueAtMs: null, lockExpiresAtMs: null }));
    return {
      ruleVersion: trial.ruleVersion,
      cluster: {
        clusterId: randomUUID(),
        eventId: trial.eventId,
        generation: trial.snapshotVersion,
        scoreBand: row.scoreBand,
        accountCount: members.length,
        purchaseCount: row.purchaseCount,
        limitPerPerson: row.limitPerPerson,
        sharedAttributes: [...row.sharedAttributes],
        signals: [...row.signals],
        snapshotVersion: trial.snapshotVersion,
        createdAtMs: this.d.now(),
        ruleTrialId: trial.trialId,
        members,
      },
    };
  }

  async #authorize(actor: FraudActor, work: string, eventId?: string): Promise<void> {
    await this.access.authorize(actor, work, eventId === undefined ? {} : { eventId });
    this.#assertEnabled();
  }

  #assertEnabled(): void {
    if (!this.d.trials.enabled) throw problem('fraud-rule-trial-disabled', 403, '이 환경에서는 규칙 돌려 보기를 쓸 수 없습니다');
  }

  /** 걸린 목록이 아직 남아 있는 시험. 지웠으면 410이다 */
  async #openList(trialId: string): Promise<RuleTrialRecord> {
    const trial = await this.d.trials.store.get(trialId);
    if (!trial) throw problem('not-found', 404, '시험을 찾을 수 없습니다');
    const schedule = await scheduleOf(this.d.schedule, trial.eventId);
    if (!this.#listAvailable(trial, sourceExpiresAt(schedule, this.d.keepReduced))) throw listExpired();
    return trial;
  }

  #listAvailable(t: RuleTrialRecord, sourceExpiresAtMs: number): boolean {
    return this.d.now() < Math.min(t.requestedAtMs + RULE_TRIAL_LIST_KEEP_MS, sourceExpiresAtMs);
  }

  async #startable(run: FraudRunRecord | null, eventId: string, expiresAtMs: number, usedToday: number): Promise<Startable> {
    if (this.d.now() >= expiresAtMs) return 'SOURCE_EXPIRED';
    if (run?.status !== 'DONE') return 'RUN_NOT_DONE';
    if (await this.d.trials.store.hasRunning(eventId)) return 'IN_PROGRESS';
    return usedToday >= RULE_TRIAL_DAILY_LIMIT ? 'DAILY_LIMIT' : 'READY';
  }

  #usedToday(actor: FraudActor): Promise<number> {
    return this.d.trials.store.countSince(actor.accountId, kstDayStartMs(this.d.now()));
  }

  async #rules(version: string): Promise<RuleThresholds> {
    try {
      return await this.d.trials.runner.rules(version);
    } catch {
      throw bareProblem('dependency-unavailable', 503, '지금 규칙의 값을 읽지 못했습니다', 2);
    }
  }

  #trialView(t: RuleTrialRecord, sourceExpiresAtMs: number): Record<string, unknown> {
    return {
      trialId: t.trialId,
      eventId: t.eventId,
      snapshotVersion: t.snapshotVersion,
      ruleVersion: t.ruleVersion,
      changes: RULE_THRESHOLD_NAMES.flatMap((name) => (t.changes[name] === undefined ? [] : [{ name, from: t.baseThresholds[name], to: t.changes[name] }])),
      reason: t.reason,
      requestedBy: t.requestedBy,
      requestedAt: iso(t.requestedAtMs),
      finishedAt: iso(t.finishedAtMs),
      status: t.status,
      failureReason: t.failureReason,
      result: t.counts ? { ...t.counts, verdicts: t.verdicts } : null,
      listAvailable: t.status === 'DONE' && this.#listAvailable(t, sourceExpiresAtMs),
    };
  }
}
