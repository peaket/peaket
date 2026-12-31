// F-04-19 후보 계산 스케줄러(동결 로컬, LCH-330).
// 정본: docs/features/forensic-replay.md §6.7.2 '판을 더하는 때'·§6.7.3 '더하기'.
// - 판매 시작(T) + 60분에 판 1을 고정하고, 판매 종료(공연 시작 24시간 전)까지 1시간마다 판을 더한다.
// - 한 바퀴가 늦으면 가장 최근에 도래한 시각의 판 하나만 만든다(범위는 직전 판 고정 시각부터라 빠진 행이 없다).
// - 판을 만든 뒤 FraudClusterRunService.runOnce를 부른다. 실행기 실패의 자동 재시도 3회는 그 서비스가 맡는다.
// - 판매 종료 뒤에는 새 판·후보를 만들지 않는다. 같은 시각을 두 번 처리하지 않도록 진행 중 잠금과 마지막 판을 쓴다.
import type { InvestigationStore } from '../domain/ports.js';
import type { FraudAlerts, FraudEventWindow, FraudEventWindows, FraudSnapshotFreezer } from '../domain/ports.js';
import { autoRetriesLeftOf } from '../domain/investigation.js';
import type { FraudClusterRunService } from './run-cluster.js';

export const FRAUD_CLUSTER_TICK_MS = 3_600_000;
/** 적재를 기다리는 판을 5분마다 다시 확인한다. 판 자체는 1시간 간격이다. */
export const FRAUD_CLUSTER_SWEEP_MS = 5 * 60_000;
/** T+60분. 판매 시작 60분 뒤 첫 판을 고정한다. */
export const FRAUD_FIRST_SNAPSHOT_AFTER_MS = 3_600_000;

export interface FraudClusterTickResult {
  readonly snapshots: number;
  readonly runs: number;
  readonly errors: number;
  readonly skipped: boolean;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const assertFinite = (name: string, value: number): void => {
  if (!Number.isFinite(value)) throw new Error(`${name}이 유한한 밀리초가 아니다`);
};

/**
 * 지금 도래한 가장 최근 판 고정 시각. 판매 시작 + 60분보다 이르거나 판매가 끝났으면 null이다.
 * 늦게 돈 바퀴도 지난 시각의 판 하나만 만들므로, 판매 종료를 넘겨 새 판을 만들지 않는다.
 */
export function dueSnapshotAtMs(o: { nowMs: number; opensAtMs: number; saleEndsAtMs: number }): number | null {
  assertFinite('지금', o.nowMs);
  assertFinite('판매 시작', o.opensAtMs);
  assertFinite('판매 종료', o.saleEndsAtMs);
  const first = o.opensAtMs + FRAUD_FIRST_SNAPSHOT_AFTER_MS;
  if (o.saleEndsAtMs <= o.opensAtMs || o.nowMs < first || o.nowMs >= o.saleEndsAtMs) return null;
  return first + Math.floor((o.nowMs - first) / FRAUD_CLUSTER_TICK_MS) * FRAUD_CLUSTER_TICK_MS;
}

export interface FraudClusterSchedulerDeps {
  readonly store: Pick<InvestigationStore, 'latestSnapshot' | 'putSnapshot' | 'latestRun'>;
  readonly freezer: FraudSnapshotFreezer;
  readonly runs: Pick<FraudClusterRunService, 'runOnce'>;
  readonly windows: FraudEventWindows;
  readonly now: () => number;
  readonly alerts?: Pick<FraudAlerts, 'raise'>;
  readonly ruleVersion?: string;
  readonly onError?: (e: unknown) => void;
}

/**
 * 후보 계산·기록 고정 한 바퀴. 같은 인스턴스에서 tick이 겹치면 두 번째는 `skipped`로 끝난다.
 * 여러 파드가 함께 돌면 저장소의 `(회차, 판)` 기본 키가 중복 판을 막고, 진 쪽은 다음 바퀴에 이어 간다.
 */
export class FraudClusterScheduler {
  #running = false;
  /** 같은 인스턴스에서 방금 실행한 판. 저장소 읽기가 늦거나 저장이 끝나기 전에 다시 불러도 중복 실행을 막는다. */
  readonly #lastRunVersion = new Map<string, number>();
  constructor(private readonly d: FraudClusterSchedulerDeps) {}

  /** 후보 계산이나 기록 고정이 도는 중인가 */
  get busy(): boolean {
    return this.#running;
  }

  async tick(): Promise<FraudClusterTickResult> {
    if (this.#running) return { snapshots: 0, runs: 0, errors: 0, skipped: true };
    this.#running = true;
    try {
      return await this.#runTick();
    } finally {
      this.#running = false;
    }
  }

  async #runTick(): Promise<FraudClusterTickResult> {
    const nowMs = this.d.now();
    const windows = (await this.d.windows.list(nowMs)).slice().sort((a, b) => cmp(a.eventId, b.eventId));
    let snapshots = 0;
    let runs = 0;
    let errors = 0;
    const seen = new Set<string>();
    for (const window of windows) {
      if (seen.has(window.eventId)) continue;
      seen.add(window.eventId);
      const due = dueSnapshotAtMs({ nowMs, opensAtMs: window.opensAtMs, saleEndsAtMs: window.saleEndsAtMs });
      if (due === null) continue;
      try {
        const counted = await this.#process(window, due);
        snapshots += counted.snapshots;
        runs += counted.runs;
      } catch (e) {
        errors += 1;
        this.d.onError?.(e);
      }
    }
    return { snapshots, runs, errors, skipped: false };
  }

  async #process(window: FraudEventWindow, due: number): Promise<{ snapshots: number; runs: number }> {
    let snapshots = 0;
    let runs = 0;
    let latest = await this.d.store.latestSnapshot(window.eventId);
    if (!latest || latest.frozenAtMs < due) {
      // 정본 §6.7.2: 적재가 T+65분까지 따라오면 바로, 30분을 더 기다려도 못 따라오면 '늦은 적재'로 고정한다.
      const decision = this.d.freezer.decide
        ? await this.d.freezer.decide({ eventId: window.eventId, windowEndsAtMs: due, nowMs: this.d.now() })
        : { action: 'freeze' as const, late: false };
      if (decision.action === 'wait') return { snapshots: 0, runs: 0 };
      const version = (latest?.version ?? 0) + 1;
      const made = await this.d.freezer.freeze({
        eventId: window.eventId,
        version,
        frozenAtMs: due,
        rangeFromMs: latest?.frozenAtMs ?? null,
        prevHash: latest?.invHash ?? null,
        late: decision.late,
      });
      if (made.eventId !== window.eventId || made.version !== version || made.frozenAtMs !== due) {
        throw new Error(`기록 고정 결과가 요청과 다르다(회차 ${window.eventId}, 판 ${version})`);
      }
      await this.d.store.putSnapshot(made);
      // 30분을 기다려도 적재가 따라오지 않은 판은 정본 §6.7.2대로 SEV3를 남긴다.
      if (made.late) {
        try {
          await this.d.alerts?.raise({ eventId: window.eventId, version: made.version, severity: 'SEV3', kind: 'FRAUD_SNAPSHOT_LATE' });
        } catch (e) {
          this.d.onError?.(e);
        }
      }
      latest = made;
      snapshots += 1;
    }
    // 이 판의 후보 계산 시도가 아직 없으면 이어서 부른다(재시작·저장 뒤 중단 복구).
    // 실패 시도가 남아 있으면 자동 재시도를 이어서 한다(프로세스가 시도 사이에 죽은 경우).
    const lastRun = await this.d.store.latestRun(window.eventId);
    // 새 규칙 판은 배포 뒤에 시작하는 회차부터 쓴다. 회차 중간에 규칙이 바뀌면 판끼리 견줄 수 없다(§3.2)
    const ruleVersion = lastRun?.ruleVersion ?? this.d.ruleVersion ?? 'fraud-rules-v1';
    if (lastRun && lastRun.snapshotVersion > latest.version) return { snapshots, runs };
    if (lastRun && lastRun.snapshotVersion === latest.version) {
      if (lastRun.status === 'FAILED' && autoRetriesLeftOf(lastRun) > 0 && (this.#lastRunVersion.get(window.eventId) ?? 0) < latest.version) {
        await this.d.runs.runOnce({
          eventId: window.eventId,
          generation: latest.version,
          snapshotVersion: latest.version,
          frozenAtMs: latest.frozenAtMs,
          // 후보 계산은 고정 시각까지의 누적 기록을 읽는다. range_from은 판 해시의 증분 범위이지 후보 입력 범위가 아니다.
          rangeFromMs: null,
          limitPerPerson: window.limitPerPerson,
          ruleVersion,
          trigger: 'AUTO_RETRY',
          startAttempt: lastRun.attempt + 1,
        });
        this.#lastRunVersion.set(window.eventId, latest.version);
        runs += 1;
      }
      return { snapshots, runs };
    }
    if ((this.#lastRunVersion.get(window.eventId) ?? 0) >= latest.version) return { snapshots, runs };
    await this.d.runs.runOnce({
      eventId: window.eventId,
      generation: latest.version,
      snapshotVersion: latest.version,
      frozenAtMs: latest.frozenAtMs,
      // 후보 계산은 고정 시각까지의 누적 기록을 읽는다. 판 2부터 증분만 읽으면 기존 연결·누적 구매가 사라진다.
      rangeFromMs: null,
      limitPerPerson: window.limitPerPerson,
      ruleVersion,
      trigger: 'SCHEDULED',
    });
    this.#lastRunVersion.set(window.eventId, latest.version);
    runs += 1;
    return { snapshots, runs };
  }
}

export interface FraudClusterSweep {
  tick(): Promise<FraudClusterTickResult>;
  stop(): void;
}

/** 1시간마다 스케줄러를 한 바퀴 돌린다. 타이머 오류는 onError로 넘기고 다음 바퀴를 계속한다. */
export function startFraudClusterCandidateSweep(d: {
  scheduler: Pick<FraudClusterScheduler, 'tick'>;
  intervalMs?: number;
  onError?: (e: unknown) => void;
}): FraudClusterSweep {
  let stopped = false;
  const timer = setInterval(() => {
    if (stopped) return;
    void d.scheduler.tick().catch((e: unknown) => d.onError?.(e));
  }, d.intervalMs ?? FRAUD_CLUSTER_SWEEP_MS);
  timer.unref?.();
  return {
    tick: () => d.scheduler.tick(),
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
