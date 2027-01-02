// 마감 실행기 한 바퀴(docs/features/analytics.md §4.1~§4.3, OPS-240, F-04-6). CronJob이 10분마다 [가정] `run-once`로 부른다.
// 할 일(단계 마감·매일 쌓기)을 오래된 예정부터 한 회차씩 처리한다:
//   ⓪ 커버리지 대조: 그 회차의 Kafka 위치에 다시 채울 수 있는 빈 구간이 있으면 아무것도 만들지 않고 보류한다(A-T17, coverage.ts). 다음 실행이 다시 본다.
//      Kafka 보관 7일이 지나 채울 수 없는 구간만 남으면 마감하고, 빈 구간을 데이터 품질 실패로 적어 관련 지표의 판정을 보류한다(ADR-0576)
//   ① 사실·차원 빌드(R2 뒤에는 온세일 사실을 R2 판에서, 오래된 날의 F15·F8과 사라진 기준 자료 차원은 앞 현재 판에서 옮긴다)
//   ② 실시간 표 대비 대조(모든 단계)와 R3이면 정산 대조 → 어긋난 지표 코드를 이어 붙여 quality_failed로 넘긴다.
//   ③ 지표·판정 빌드 ④ 그 빌드까지 성공하면 현재 판을 바꾼다. 품질 대조 실패는 판정 보류로 리포트에 싣고,
//      판을 바꾸지 않는 것은 dbt 빌드·정산 대조 질의·가명정보 기록·판 바꾸기가 실패했을 때다(직전 판 리포트가 그대로, '마감 지연').
// 실행마다 gold.close_run_log에 한 줄을 남긴다(정산 대조 질의가 던지면 남기지 못하고 그 바퀴가 끝난다).
import { reconcileRun } from './accuracy.js';
import { type CoverageFailure, coverageFailure, coverageGaps, heldReason } from './coverage.js';
import { ClickHouseError, type ClickHouse } from './clickhouse.js';
import { type CloseDiffs, type DbtExec, type DbtResult, type DbtVars, factsArgs, metricsArgs, swapArgs } from './dbt.js';
import { type EventRef, type EventState, kstDateKey, planTasks, type Stage, STAGES, type Task } from './schedule.js';
import { realtimeRun } from './realtime-diff.js';
import type { CloseStatistics } from './statistics.js';

const DAY_MS = 24 * 60 * 60 * 1_000;
/** 앞 판에서 옮길 날의 기준: 실버 보관 90일보다 앞선 80일 [가정] */
export const CARRY_DAYS = 80;
/** 회차당 실행 시간 상한 20분 [가정](analytics §4.1 '동시 실행') */
export const RUN_TIMEOUT_MS = 20 * 60 * 1_000;

export interface RunnerDeps {
  ch: ClickHouse;
  dbt: DbtExec;
  now: () => Date;
  newRunId: () => string;
  holidays: ReadonlySet<string>;
  log: (event: Record<string, unknown>) => void;
  /** 통계작성 가명정보 처리 기록(OPS-210). local·ci는 없고, 운영은 main.ts가 채운다 */
  statistics?: CloseStatistics;
  timeoutMs?: number;
}

export interface TaskOutcome {
  task: Task;
  runId: string;
  result: 'DONE' | 'FAILED' | 'TIMEOUT';
  qualityFailed: string[];
  detail: string;
}

// ClickHouse 오류 60(UNKNOWN_TABLE)·81(UNKNOWN_DATABASE)은 표가 아직 없을 때(첫 실행) 나는 오류다
const isUnknownTable = (e: unknown) => e instanceof ClickHouseError && (e.code === 60 || e.code === 81);

/** 표가 아직 없으면 fallback(빈 목록)으로 보고, 그 밖의 오류는 그대로 던진다 */
async function tryQuery<T>(ch: ClickHouse, sql: string, params: Record<string, string>, fallback: T[]): Promise<T[]> {
  try {
    return await ch.query<T>(sql, params);
  } catch (e) {
    if (isUnknownTable(e)) return fallback;
    throw e;
  }
}

/**
 * 회차 기준 자료: 브론즈(90일 보관)와 골드 현재 판 dim_event를 합쳐 가장 늦게 실린 값이다.
 * 골드 표가 없으면 브론즈만 읽는다(첫 실행).
 */
export async function readRefs(ch: ClickHouse): Promise<EventRef[]> {
  const bronze = 'SELECT event_id, open_at, starts_at, loaded_at AS at FROM bronze.brz_ref_event';
  const gold =
    'SELECT event_id, open_at, starts_at, built_at AS at FROM gold.dim_event WHERE (event_id, run_id) IN (SELECT event_id, argMax(run_id, switched_at) FROM gold.current_run GROUP BY event_id)';
  const pick = (from: string) =>
    `SELECT event_id, toUnixTimestamp64Milli(argMax(open_at, at)) AS open_ms, toUnixTimestamp64Milli(argMax(starts_at, at)) AS starts_ms FROM (${from}) GROUP BY event_id`;
  let rows: { event_id: string; open_ms: string; starts_ms: string }[];
  try {
    rows = await ch.query(pick(`${bronze} UNION ALL ${gold}`));
  } catch (e) {
    if (!isUnknownTable(e)) throw e;
    rows = await ch.query(pick(bronze));
  }
  return rows.map((r) => ({ eventId: r.event_id, openAt: new Date(Number(r.open_ms)), startsAt: new Date(Number(r.starts_ms)) }));
}

export interface Current {
  runId: string;
  stage: Stage;
}

/** 회차별 현재 판과 그 판의 마감 단계(없으면 아직 마감 전) */
export async function readCurrent(ch: ClickHouse): Promise<Map<string, Current>> {
  const rows = await tryQuery<{ event_id: string; run_id: string; close_stage: string }>(
    ch,
    'SELECT event_id, run_id, close_stage FROM gold.fct_event_summary WHERE (event_id, run_id) IN (SELECT event_id, argMax(run_id, switched_at) FROM gold.current_run GROUP BY event_id)',
    {},
    [],
  );
  return new Map(rows.filter((r) => (STAGES as readonly string[]).includes(r.close_stage)).map((r) => [r.event_id, { runId: r.run_id, stage: r.close_stage as Stage }]));
}

/** 실행 기록에서 회차별 마지막 매일 쌓기 날짜와 성공한 R2 판을 읽는다(없으면 빈 표) */
async function readLog(ch: ClickHouse): Promise<{ lastDaily: Map<string, string>; r2Run: Map<string, string> }> {
  const rows = await tryQuery<{ event_id: string; last_daily: string; r2_run: string }>(
    ch,
    "SELECT event_id, maxIf(toString(toDate(started_at, 'Asia/Seoul')), kind = 'DAILY') AS last_daily, argMaxIf(run_id, started_at, stage = 'R2' AND kind = 'STAGE') AS r2_run FROM gold.close_run_log WHERE result = 'DONE' GROUP BY event_id",
    {},
    [],
  );
  return {
    lastDaily: new Map(rows.filter((r) => r.last_daily).map((r) => [r.event_id, r.last_daily])),
    r2Run: new Map(rows.filter((r) => r.r2_run).map((r) => [r.event_id, r.r2_run])),
  };
}

/** 실행 기록 표(analytics §16 '마감 실행기 실행 기록'). dbt가 돌기 전에 실패해도 기록이 남게 실행기가 먼저 만든다 */
export const CLOSE_RUN_LOG_DDL =
  'CREATE TABLE IF NOT EXISTS gold.close_run_log (event_id String, run_id String, stage String, kind String, started_at DateTime64(3), finished_at DateTime64(3), result String, detail String, quality_failed Array(String)) ENGINE = MergeTree ORDER BY (event_id, started_at)';

export async function ensureRunLog(ch: ClickHouse): Promise<void> {
  await ch.command('CREATE DATABASE IF NOT EXISTS gold');
  await ch.command(CLOSE_RUN_LOG_DDL);
}

/** 실버 표의 마지막 적재 시각(가명정보 처리 기간의 기준). 표가 없거나 비면 null이다. */
export async function latestSilverLoadedAt(ch: ClickHouse, eventId: string): Promise<Date | null> {
  try {
    const rows = await ch.query<{ at: string }>(
      "SELECT toString(toUnixTimestamp64Milli(max(source_loaded_at))) AS at FROM merge('silver', '^slv_') WHERE event_id = {e:String}",
      { e: eventId },
    );
    const ms = Number(rows[0]?.at);
    return Number.isFinite(ms) && ms > 0 ? new Date(ms) : null;
  } catch {
    return null;
  }
}

export async function runOnce(deps: RunnerDeps): Promise<TaskOutcome[]> {
  const { ch } = deps;
  await ensureRunLog(ch);
  const refs = await readRefs(ch);
  const current = await readCurrent(ch);
  const log = await readLog(ch);
  const states = new Map<string, EventState>(refs.map((r) => [r.eventId, { completed: current.get(r.eventId)?.stage ?? null, lastDaily: log.lastDaily.get(r.eventId) ?? null }]));
  const tasks = planTasks(refs, states, deps.now(), deps.holidays);
  const outcomes: TaskOutcome[] = [];
  for (const task of tasks) outcomes.push(await runTask(deps, task, current.get(task.eventId)?.runId ?? null, log.r2Run.get(task.eventId) ?? null));
  return outcomes;
}

/** 실행 하나의 dbt 공통 변수(대조 결과는 지표 빌드 때 덧붙인다) */
function baseVars(holidays: ReadonlySet<string>, task: Task, runId: string, startedAt: Date, carryRun: string | null, onsale: string | null): DbtVars {
  return {
    event_id: task.eventId,
    run_id: runId,
    stage: task.stage,
    onsale_run: onsale,
    carry_run: carryRun,
    carry_before: carryRun ? kstDateKey(new Date(startedAt.getTime() - CARRY_DAYS * DAY_MS)) : null,
    holidays: [...holidays].sort(),
  };
}

/** 실시간 대비 대조(A-T8)는 모든 단계에서, 정산 대조는 R3에서만. 실패 코드는 정산 → 실시간 순으로 중복 없이 이어 붙인다(한쪽이 다른 쪽을 덮어쓰지 않는다) */
async function reconcile(ch: ClickHouse, task: Task, runId: string, lost: CoverageFailure | null, onsaleRun: string | null): Promise<{ failedCodes: string[]; detail: string; diffs: CloseDiffs }> {
  const notes: string[] = [];
  const failedCodes: string[] = [];
  const diffs: CloseDiffs = {};
  if (lost) notes.push(`채울 수 없는 빈 구간 ${lost.count}개(${lost.ranges})`);
  if (task.stage === 'R3') {
    const r = await reconcileRun(ch, task.eventId, runId);
    failedCodes.push(...r.failed);
    notes.push(r.detail);
    if (r.settlementWon !== undefined) diffs.settlement_won = r.settlementWon;
  }
  const rt = await realtimeRun(ch, task.eventId, runId, onsaleRun);
  failedCodes.push(...rt.failed);
  notes.push(rt.detail);
  return { failedCodes: [...new Set(failedCodes)], detail: notes.join('; '), diffs: { ...diffs, ...rt.diffs } };
}

/**
 * 할 일 하나를 처리한다: 사실·차원 빌드 → 대조(R3이면 정산, 이어서 실시간) → 지표·판정 빌드 → 가명정보 기록 → 현재 판 바꾸기.
 * dbt·가명정보 기록이 실패하면 판을 바꾸지 않고 실행 기록에 FAILED·TIMEOUT을 남긴다. 정산 대조 질의 오류는 기록 없이 던진다.
 */
export async function runTask(deps: RunnerDeps, task: Task, carryRun: string | null, r2Run: string | null): Promise<TaskOutcome> {
  const { ch, dbt } = deps;
  const startedAt = deps.now();
  const runId = deps.newRunId();
  const timeout = deps.timeoutMs ?? RUN_TIMEOUT_MS;
  const deadline = Date.now() + timeout;
  // dbt에는 남은 시간을 주되 0 이하로 주지 않는다(최소 1초)
  const left = () => Math.max(deadline - Date.now(), 1_000);
  // R2 동결: R2 판이 있고 이번 실행이 R2 뒤(R3·매일)면 온세일 사실을 그 판에서 옮긴다
  const onsaleRun = r2Run && (task.stage === 'R3' || task.kind === 'DAILY') ? r2Run : null;
  const base = baseVars(deps.holidays, task, runId, startedAt, carryRun, onsaleRun);
  let qualityFailed: string[] = [];
  const finish = async (result: TaskOutcome['result'], detail: string): Promise<TaskOutcome> => {
    await ch.insertJsonEachRow(
      'gold.close_run_log',
      `${JSON.stringify({
        event_id: task.eventId,
        run_id: runId,
        stage: task.stage,
        kind: task.kind,
        started_at: startedAt.toISOString(),
        finished_at: deps.now().toISOString(),
        result,
        detail,
        quality_failed: qualityFailed,
      })}\n`,
      { date_time_input_format: 'best_effort' },
    );
    deps.log({ kind: 'close-run', eventId: task.eventId, runId, stage: task.stage, task: task.kind, result, detail, qualityFailed });
    return { task, runId, result, qualityFailed, detail };
  };
  const finishFailedDbt = (step: string, r: DbtResult): Promise<TaskOutcome> => finish(r.timedOut ? 'TIMEOUT' : 'FAILED', `${step} 실패: ${lastLine(r.tail)}`);

  const gaps = await coverageGaps(ch, task.eventId);
  const fillable = gaps.filter((g) => !g.unfillable);
  if (fillable.length > 0) return finish('FAILED', heldReason(fillable));
  const lost = gaps.length > 0 ? coverageFailure(gaps) : null;
  const facts = await dbt(factsArgs(base), left());
  if (facts.code !== 0) return finishFailedDbt('사실·차원 빌드', facts);
  const reconciled = await reconcile(ch, task, runId, lost, onsaleRun);
  qualityFailed = [...new Set([...(lost?.affects ?? []), ...reconciled.failedCodes])];
  const metrics = await dbt(metricsArgs({ ...base, quality_failed: reconciled.failedCodes, reconciliation: reconciled.diffs, ...(lost ? { coverage_failed: lost } : {}) }), left());
  if (metrics.code !== 0) return finishFailedDbt('지표·판정 빌드', metrics);
  // 가명정보 처리 기록은 단계 마감(STAGE)에서만 남긴다. 매일 쌓기(DAILY)는 같은 단계를 다시 만드는 일이라
  // 회차·단계·판이 같은 기록을 되풀이하지 않는다. 기록이 실패하면 판을 바꾸지 않고 다음 실행이 다시 시도한다.
  if (deps.statistics && task.kind === 'STAGE') {
    const sourceLoadedAt = await latestSilverLoadedAt(ch, task.eventId);
    try {
      await deps.statistics.record({ eventId: task.eventId, stage: task.stage, runId, processedAt: deps.now(), sourceLoadedAt });
    } catch (e) {
      return finish('FAILED', `가명정보 처리 기록 실패: ${(e instanceof Error ? e.message : String(e)).slice(0, 360)}`);
    }
  }
  const swap = await dbt(swapArgs(task.eventId, runId), left());
  if (swap.code !== 0) return finishFailedDbt('현재 판 바꾸기', swap);
  return finish('DONE', reconciled.detail || '완료');
}

const lastLine = (tail: string) =>
  tail
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-3)
    .join(' / ')
    .slice(0, 400);
