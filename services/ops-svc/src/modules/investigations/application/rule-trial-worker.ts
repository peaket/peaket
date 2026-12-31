// 접수한 규칙 돌려 보기를 뒤에서 계산한다(docs/features/forensic-replay.md §3.3, FX-T26, ADR-0701).
// 저장된 후보·사건·표를 고치지 않는다. 읽은 사건은 견주는 데만 쓰고, 시험의 수와 걸린 목록만 남긴다.
import { randomUUID } from 'node:crypto';
import type { FraudOpsEventSink, InvestigationStore } from '../domain/ports.js';
import { compareCandidates, RULE_TRIAL_STALE_MS, type RuleTrialFailure, type RuleTrialRecord } from '../domain/rule-trial.js';
import type { RuleTrialRunner, RuleTrialStore } from '../domain/rule-trial-ports.js';
import type { SaleScheduleSource } from '../../readiness/index.js';
import { sourceExpiresAt } from './case-schedule.js';
import { readAll } from './list-pages.js';
import { trialAudit } from './rule-trial-audit.js';

export interface RuleTrialWorkerDeps {
  readonly trials: RuleTrialStore;
  readonly store: Pick<InvestigationStore, 'getSnapshot' | 'listRuns' | 'listCases'>;
  readonly schedule: Pick<SaleScheduleSource, 'get'>;
  readonly runner: RuleTrialRunner;
  readonly keepReduced: boolean;
  readonly now: () => number;
  readonly events: FraudOpsEventSink;
  /** 정식 후보 계산이 도는 중인가. 같은 자원을 쓰므로 정식 계산을 먼저 한다 */
  readonly candidateRunBusy: () => boolean;
}

/** 까닭을 아는 실패. 그 밖의 오류는 OTHER로 남긴다 */
class TrialFailure extends Error {
  constructor(readonly reason: RuleTrialFailure) {
    super(reason);
  }
}

const isTimeout = (error: unknown): boolean => (error as { name?: unknown } | undefined)?.name === 'TimeoutError';

export class RuleTrialWorker {
  #running = false;

  constructor(private readonly d: RuleTrialWorkerDeps) {}

  /** 기다리는 시험을 하나 계산한다. 한 일이 없으면 false다 */
  async tick(): Promise<boolean> {
    if (this.#running || this.d.candidateRunBusy()) return false;
    this.#running = true;
    try {
      const nowMs = this.d.now();
      // 도는 도중에 프로세스가 죽은 시험이 남으면 다음 시험이 시작하지 못한다
      for (const dead of await this.d.trials.claimedBefore(nowMs - RULE_TRIAL_STALE_MS)) await this.#fail(dead, 'TIMEOUT');
      const trial = await this.d.trials.claim(nowMs);
      if (!trial) return false;
      await this.#run(trial);
      return true;
    } finally {
      this.#running = false;
    }
  }

  async #run(trial: RuleTrialRecord): Promise<void> {
    const startedAtMs = this.d.now();
    try {
      const { counts, rows } = await this.#compare(trial);
      const nowMs = this.d.now();
      await this.d.trials.finish(trial.trialId, { counts, rows: rows.map((r) => ({ ...r, rowId: randomUUID() })) }, nowMs, trialAudit('FRAUD_RULE_TRIAL_FINISHED', trial, nowMs, { result: 'DONE', counts }));
      this.#emit(trial, 'DONE', { durationMs: nowMs - startedAtMs, clusterCount: counts.baseClusterCount, changedClusterCount: counts.changedClusterCount });
    } catch (error) {
      const reason: RuleTrialFailure = error instanceof TrialFailure ? error.reason : isTimeout(error) ? 'TIMEOUT' : 'OTHER';
      await this.#fail(trial, reason);
    }
  }

  async #fail(trial: RuleTrialRecord, reason: RuleTrialFailure): Promise<void> {
    const nowMs = this.d.now();
    await this.d.trials.fail(trial.trialId, reason, nowMs, trialAudit('FRAUD_RULE_TRIAL_FINISHED', trial, nowMs, { result: 'FAILED', failureReason: reason }));
    this.#emit(trial, 'FAILED');
  }

  #emit(trial: RuleTrialRecord, result: 'DONE' | 'FAILED', measured: { durationMs?: number; clusterCount?: number; changedClusterCount?: number } = {}): void {
    this.d.events.emit({ opsEvent: 'FRAUD_RULE_TRIAL', stage: result, eventId: trial.eventId, generation: trial.snapshotVersion, result, ...measured });
  }

  async #compare(trial: RuleTrialRecord) {
    const { eventId, snapshotVersion, ruleVersion, changes } = trial;
    const schedule = await this.d.schedule.get(eventId);
    const snapshot = await this.d.store.getSnapshot(eventId, snapshotVersion);
    if (!schedule || !snapshot) throw new TrialFailure('OTHER');
    if (this.d.now() >= sourceExpiresAt(schedule, this.d.keepReduced)) throw new TrialFailure('SOURCE_EXPIRED');
    const stored = (await this.d.store.listRuns(eventId)).findLast((r) => r.snapshotVersion === snapshotVersion && r.status === 'DONE');
    const out = await this.d.runner.run({
      eventId,
      snapshotVersion,
      frozenAtMs: snapshot.frozenAtMs,
      saleStartMs: schedule.opensAtMs,
      ...(schedule.perPersonLimit === undefined ? {} : { limitPerPerson: schedule.perPersonLimit }),
      ruleVersion,
      changes,
    });
    // 기준이 어긋나면 차이가 규칙 때문인지 기록 때문인지 알 수 없다
    if (stored?.resultFingerprint !== out.baseFingerprint) throw new TrialFailure('BASE_MISMATCH');
    const cases = await readAll((page) => this.d.store.listCases({ eventId, ...page }));
    return compareCandidates(out.base, out.changed, cases);
  }
}

/** 기다리는 시험을 보는 간격 [가정] */
export const RULE_TRIAL_TICK_MS = 10_000;

export function startRuleTrialSweep(o: { worker: Pick<RuleTrialWorker, 'tick'>; onError: (e: unknown) => void; intervalMs?: number }): { stop(): void } {
  const timer = setInterval(() => void o.worker.tick().catch(o.onError), o.intervalMs ?? RULE_TRIAL_TICK_MS);
  timer.unref?.();
  return { stop: () => clearInterval(timer) };
}
