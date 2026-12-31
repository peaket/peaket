// F-04-12 후보 계산 실행기. 시도마다 fraud_cluster_run 행을 남기고, 실패하면 같은 판의 다음 시도(AUTO_RETRY)를 돈다.
// 네 번째 실패(처음 1 + 자동 3)에 SEV3를 낸다(docs/features/forensic-replay.md §6.7.3, §1.3 4).
import { autoRetriesLeftOf, classifyRunFailure, clustersFromForensics, type FraudRunRecord, type FraudRunTrigger } from '../domain/investigation.js';
import type { FraudAlerts, FraudForensicsRunner, FraudOpsEventSink, InvestigationStore } from '../domain/ports.js';

export class FraudClusterRunService {
  constructor(
    private readonly d: {
      store: InvestigationStore;
      runner: FraudForensicsRunner;
      events: FraudOpsEventSink;
      alerts: FraudAlerts;
      now: () => number;
    },
  ) {}

  async runOnce(i: {
    eventId: string;
    generation: number;
    snapshotVersion: number;
    ruleVersion: string;
    trigger: FraudRunTrigger;
    startAttempt?: number;
    /** 새 실행기가 읽을 판 범위. 없으면 실행기가 고정 시각을 알 수 없어 실패로 닫는다. */
    frozenAtMs?: number;
    rangeFromMs?: number | null;
    /** 회차별 1인 한도. 없으면 실행기 기본값을 쓴다 */
    limitPerPerson?: number;
  }): Promise<{ status: 'DONE' | 'FAILED'; attempts: number }> {
    let attempt = i.startAttempt ?? 1;
    let trigger = i.trigger;
    let consumed = 0;
    for (;;) {
      consumed += 1;
      const startedAtMs = this.d.now();
      let result: Awaited<ReturnType<FraudForensicsRunner['run']>>;
      try {
        result = await this.d.runner.run({
          eventId: i.eventId,
          generation: i.generation,
          attempt,
          snapshotVersion: i.snapshotVersion,
          ...(i.frozenAtMs !== undefined ? { frozenAtMs: i.frozenAtMs } : {}),
          ...(i.rangeFromMs !== undefined ? { rangeFromMs: i.rangeFromMs } : {}),
          ...(i.limitPerPerson !== undefined ? { limitPerPerson: i.limitPerPerson } : {}),
          ruleVersion: i.ruleVersion,
        });
      } catch (error) {
        // 실행기가 값을 닫지 않고 던져도 한 시도로 센다. 그래야 자동 재시도 3회와 네 번째 SEV3가 산다.
        result = { ok: false, error };
      }
      const finishedAtMs = this.d.now();
      if (result.ok) {
        // F-04-11 결과가 실려 오면 후보(candidate=true)만 먼저 저장한다. 같은 (회차, 판)의 첫 결과가 이긴다.
        // 저장이 실패하면 시도 행을 남기지 않아 다음 tick이 같은 판을 다시 시도할 수 있다.
        if (result.result !== undefined) {
          const converted = clustersFromForensics(result.result, {
            eventId: i.eventId,
            generation: i.generation,
            snapshotVersion: i.snapshotVersion,
            createdAtMs: finishedAtMs,
          });
          await this.d.store.putClusters(i.eventId, i.generation, converted.clusters, converted.ruleVersion);
          await this.d.store.putStepBaselines(i.eventId, i.snapshotVersion, converted.stepBaselines, finishedAtMs);
        }
        const run: FraudRunRecord = {
          eventId: i.eventId,
          generation: i.generation,
          attempt,
          trigger,
          snapshotVersion: i.snapshotVersion,
          ruleVersion: i.ruleVersion,
          status: 'DONE',
          failureReason: null,
          resultFingerprint: result.resultFingerprint,
          clusterCount: result.clusterCount,
          startedAtMs,
          finishedAtMs,
        };
        await this.d.store.putRun(run);
        this.d.events.emit({
          opsEvent: 'FRAUD_CLUSTER_RUN',
          stage: 'DONE',
          eventId: i.eventId,
          generation: i.generation,
          attempt,
          trigger,
          result: 'DONE',
          clusterCount: result.clusterCount,
        });
        return { status: 'DONE', attempts: consumed };
      }
      const run: FraudRunRecord = {
        eventId: i.eventId,
        generation: i.generation,
        attempt,
        trigger,
        snapshotVersion: i.snapshotVersion,
        ruleVersion: i.ruleVersion,
        status: 'FAILED',
        failureReason: classifyRunFailure(result.error),
        resultFingerprint: null,
        clusterCount: null,
        startedAtMs,
        finishedAtMs,
      };
      await this.d.store.putRun(run);
      this.d.events.emit({
        opsEvent: 'FRAUD_CLUSTER_RUN',
        stage: 'FAILED',
        eventId: i.eventId,
        generation: i.generation,
        attempt,
        trigger,
        result: 'FAILED',
      });
      if (autoRetriesLeftOf(run) === 0) {
        await this.d.alerts.raise({
          eventId: i.eventId,
          version: i.generation,
          severity: 'SEV3',
          kind: 'FRAUD_CLUSTER_RUN_FAILED',
        });
        return { status: 'FAILED', attempts: consumed };
      }
      attempt += 1;
      trigger = 'AUTO_RETRY';
    }
  }
}
