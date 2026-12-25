// 관제 공연 리포트 원천: 분석 ClickHouse의 gold.close_run_log(마감 실행 기록)와 gold.mtr_event_report(현재 판) 읽기 어댑터.
// 정본: docs/features/analytics.md §8.2(리포트 구성·생성 작업)·§11(an_ops_reader, 조회 상한 10초), data/models/metrics/mtr_event_report.sql,
// services/close-runner/src/runner.ts CLOSE_RUN_LOG_DDL. clickhouse-partner-gold.ts와 같은 꼴이다.
// - SQL은 고정 문장이고 회차 ID·시각만 매개변수(param_*)로 넘긴다.
// - 64비트 정수·시각은 FORMAT JSON에서 글자로 오므로 숫자로 바꾼다. 튜플은 배열로 온다.
// - 지표는 차원이 빈 줄만 옮긴다(analytics §10.3 'observed는 차원이 빈 같은 이름 지표의 값'). 개인 단위 값은 gold에 없다.
// - 읽지 못하면 ReportSourceFailure를 던지고, 응용이 503 dependency-unavailable로 바꾼다(오류 글은 응답에 싣지 않는다).
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import type { GeneratingReportSource, RecentStageRun } from '../domain/ports.js';
import { REPORT_STAGES, type DeferReason, type ReportMetric, type ReportPayload, type ReportRuleCheck, type ReportStage, type RuleGoldVerdict, type StageResult, type StageRun } from '../domain/report.js';

/** ops-svc 분석 ClickHouse 읽기 사용자(analytics §11). 비밀은 Secret에서 온다 */
export const REPORT_CLICKHOUSE_READER = 'an_ops_reader';
/** 조회 하나의 서버 실행 상한(초, analytics §11 읽기 사용자 상한) */
export const REPORT_MAX_EXECUTION_SECONDS = 10;
/** HTTP 상한(ms): 서버 상한 10초 + 전송 여유 */
export const REPORT_HTTP_TIMEOUT_MS = 11_000;

export interface ClickHouseReportSourceOptions {
  readonly baseUrl: string;
  readonly user?: string;
  readonly password?: string;
  readonly timeoutCapMs?: number;
  readonly fetch?: typeof fetch;
}

const SQL = {
  stageRuns: `SELECT stage, run_id, result, toString(toUnixTimestamp64Milli(finished_at)) AS finished_ms, quality_failed
FROM gold.close_run_log
WHERE event_id = {event_id:String} AND kind = 'STAGE'
ORDER BY finished_at
LIMIT 1000
FORMAT JSON`,
  current: `SELECT event_id, stage, toString(toUnixTimestamp64Milli(generated_at)) AS generated_ms,
       arrayMap(m -> (tupleElement(m, 1), tupleElement(m, 3), tupleElement(m, 4), tupleElement(m, 5), tupleElement(m, 6),
                      tupleElement(m, 7), tupleElement(m, 8), tupleElement(m, 9), tupleElement(m, 10)),
                arrayFilter(m -> tupleElement(m, 2) = '', metrics)) AS metrics,
       rule_checks, quality_coverage_ok, quality_coverage_detail
FROM gold.mtr_event_report
WHERE event_id = {event_id:String}
LIMIT 1
FORMAT JSON`,
  recent: `SELECT event_id, stage, argMax(run_id, finished_at) AS run_id, argMax(result, finished_at) AS result,
       toString(toUnixTimestamp64Milli(max(finished_at))) AS finished_ms, argMax(quality_failed, finished_at) AS quality_failed
FROM gold.close_run_log
WHERE kind = 'STAGE' AND finished_at >= fromUnixTimestamp64Milli({since_ms:Int64})
GROUP BY event_id, stage
LIMIT 100000
FORMAT JSON`,
} as const;

export class ReportSourceFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReportSourceFailure';
  }
}

const text = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const num = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : Number.NaN);
const optionalNum = (v: unknown): number | undefined => {
  if (v === null || v === undefined) return undefined;
  const n = num(v);
  return Number.isFinite(n) ? n : undefined;
};
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const rowsOf = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null) : [];
const isStage = (v: string): v is ReportStage => (REPORT_STAGES as readonly string[]).includes(v);

const RESULTS: readonly StageResult[] = ['DONE', 'FAILED', 'TIMEOUT'];
/** gold 판정 글(TRIGGERED·NOT_TRIGGERED·DEFERRED)을 도메인 판정(F12의 HIT·MISS·HOLD)으로 되돌린다 */
const VERDICT: Readonly<Record<string, RuleGoldVerdict>> = { TRIGGERED: 'HIT', DEFERRED: 'HOLD', NOT_TRIGGERED: 'MISS' };
const DEFER_REASONS: readonly DeferReason[] = ['SAMPLE_TOO_SMALL', 'QUALITY_FAILED', 'NOT_FINAL', 'NO_BASELINE'];

function stageRunOf(row: Record<string, unknown>): StageRun | undefined {
  const result = text(row.result) as StageResult;
  const finishedAtMs = num(row.finished_ms);
  if (!RESULTS.includes(result) || !Number.isFinite(finishedAtMs)) return undefined;
  return { stage: text(row.stage), runId: text(row.run_id), result, finishedAtMs, qualityFailed: strings(row.quality_failed) };
}

/** (지표, 값, 분자, 분모, 표본, 기준선 중앙값, 1사분위, 3사분위, 확정) — SQL이 차원을 빼고 고른 차례 */
function metricsOf(v: unknown): ReportMetric[] {
  if (!Array.isArray(v)) return [];
  const out: ReportMetric[] = [];
  for (const item of v) {
    if (!Array.isArray(item)) continue;
    const [name, value, numerator, denominator, sampleSize, median, q1, q3, final] = item as unknown[];
    const m: { -readonly [K in keyof ReportMetric]: ReportMetric[K] } = { name: text(name), final: num(final) === 1 };
    const fields = { value, numerator, denominator, sampleSize, baselineMedian: median, baselineQ1: q1, baselineQ3: q3 } as const;
    for (const [k, raw] of Object.entries(fields)) {
      const n = optionalNum(raw);
      if (n !== undefined) m[k as 'value'] = n;
    }
    out.push(m);
  }
  return out;
}

/** (규칙, 판정, 보류 사유, 결정 기록 ID) */
function ruleChecksOf(v: unknown): ReportRuleCheck[] {
  if (!Array.isArray(v)) return [];
  const out: ReportRuleCheck[] = [];
  for (const item of v) {
    if (!Array.isArray(item)) continue;
    const [rule, verdict, reason, decisionId] = item as unknown[];
    const mapped = VERDICT[text(verdict)];
    if (!mapped) continue;
    const deferReason = DEFER_REASONS.find((r) => r === text(reason));
    const id = text(decisionId);
    out.push({ rule: text(rule), verdict: mapped, ...(deferReason ? { deferReason } : {}), ...(id ? { decisionId: id } : {}) });
  }
  return out;
}

export class ClickHouseReportSource implements GeneratingReportSource {
  readonly #client: ExternalHttpClient;
  readonly #authorization: string;

  constructor(o: ClickHouseReportSourceOptions) {
    this.#client = createExternalHttpClient({
      provider: 'report-clickhouse',
      baseUrl: o.baseUrl,
      timeoutCapMs: o.timeoutCapMs ?? REPORT_HTTP_TIMEOUT_MS,
      ...(o.fetch ? { fetch: o.fetch } : {}),
    });
    const user = o.user ?? REPORT_CLICKHOUSE_READER;
    this.#authorization = `Basic ${Buffer.from(`${user}:${o.password ?? ''}`, 'utf8').toString('base64')}`;
  }

  async stageRuns(eventId: string): Promise<readonly StageRun[]> {
    const rows = await this.#query(SQL.stageRuns, { param_event_id: eventId });
    return rows.map(stageRunOf).filter((r): r is StageRun => r !== undefined);
  }

  async current(eventId: string): Promise<ReportPayload | null> {
    const row = (await this.#query(SQL.current, { param_event_id: eventId }))[0];
    if (!row) return null;
    const stage = text(row.stage);
    const generatedAtMs = num(row.generated_ms);
    // 동결(FROZEN) 같은 R0~R3 밖 판은 리포트 판이 아니다
    if (!isStage(stage)) return null;
    if (!Number.isFinite(generatedAtMs)) throw new ReportSourceFailure('mtr_event_report.generated_at 모양이 다르다');
    return {
      eventId: text(row.event_id),
      stage,
      generatedAtMs,
      metrics: metricsOf(row.metrics),
      ruleChecks: ruleChecksOf(row.rule_checks),
      quality: { coverageOk: num(row.quality_coverage_ok) === 1, ...(text(row.quality_coverage_detail) ? { coverageDetail: text(row.quality_coverage_detail) } : {}) },
    };
  }

  async recentStageRuns(sinceMs: number): Promise<readonly RecentStageRun[]> {
    if (!Number.isSafeInteger(sinceMs)) throw new RangeError(`sinceMs는 정수 ms다: ${sinceMs}`);
    const rows = await this.#query(SQL.recent, { param_since_ms: String(sinceMs) });
    const out: RecentStageRun[] = [];
    for (const row of rows) {
      const run = stageRunOf(row);
      if (run) out.push({ ...run, eventId: text(row.event_id) });
    }
    return out;
  }

  async #query(sql: string, params: Readonly<Record<string, string>>): Promise<Record<string, unknown>[]> {
    try {
      const res = await this.#client.request({
        method: 'POST',
        path: '/',
        query: { max_execution_time: String(REPORT_MAX_EXECUTION_SECONDS), ...params },
        headers: { 'content-type': 'text/plain; charset=utf-8', authorization: this.#authorization },
        body: sql,
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new ReportSourceFailure(`clickhouse ${res.status}`);
      }
      const body = (await res.json()) as { data?: unknown };
      return rowsOf(body.data);
    } catch (e) {
      if (e instanceof ReportSourceFailure) throw e;
      throw new ReportSourceFailure('clickhouse request failed');
    }
  }
}
