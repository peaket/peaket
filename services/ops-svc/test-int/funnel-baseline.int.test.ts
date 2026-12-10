// OPS-140-S4-B2 퍼널 기준선 골드 읽기 [ClickHouse](F-01-11-s4 계획 §3.3·§5.4).
// 정본: docs/observability.md §5 483행(같은 규모 회차의 중앙값, §13 기준선과 같은 골드 출처), §13 '데이터 기반 비교 기준선'(같은 규모·골드 최근 2년의 확정 회차).
// 원천 SQL: data/macros/metrics.sql baseline_band(같은 size_grade·확정 R1~R3·730일·값이 있는 줄·현재 판), current_run(gold.current_run의 회차별 마지막 판),
//           data/models/metrics/metric_value.sql 83~84행(stage_conversion의 dim first_hold·payment_accepted), mtr_event_metric.sql(현재 판 + close_stage), gold/dim_event.sql.
// 계획 §3.3: 기준 회차는 오픈일이 그 회차 오픈일보다 앞이고 730일 안이다. 포트에 회차 ID가 없어 '그 회차 자신'은 같은 오픈 날이라 빠진다.
//
// 시험이 정한 연결 자리: ClickHouseBaselineSource({ baseUrl, user, password })가 BaselineSource를 구현하고
// medians({ scale, openDate: 'YYYY-MM-DD' })가 { dim, median, n }[]를 돌려준다(dim은 first_hold·payment_accepted만).
// 표 이름: dbt 'metrics' 폴더 모델은 gold 스키마에 만들어진다(data/dbt_project.yml models.analytics.metrics +schema: gold).
// 그래서 지표 뷰는 gold.mtr_event_metric이고, 이 시험은 그 뷰를 mtr_event_metric.sql을 current_run으로 펼친 그대로 만든다.
// 바탕 표(gold.current_run·metric_value·fct_event_summary·dim_event)는 질의에 쓰는 칸만 둔다(칸 이름·형은 dbt 모델·브론즈 DDL과 같다).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { ClickHouseBaselineSource, chooseBaseline } from '../src/modules/funnel-baseline/index.js';
import { type ClickHouseContainer, startClickHouse } from './clickhouse.js';

/** 정본 §5 483행: 비교할 회차가 없으면 0.8 */
const DEFAULT_RATIO = 0.8;
/** 기준선을 구할 회차: 2026-12-08 오픈 MEDIUM */
const TARGET_DATE = '2026-12-08';

let ch: ClickHouseContainer;

// current_run 매크로를 펼친 꼴(data/macros/metrics.sql)
const CURRENT = (p: string) => `(${p}event_id, ${p}run_id) in (select event_id, argMax(run_id, switched_at) from gold.current_run group by event_id)`;

beforeAll(async () => {
  ch = await startClickHouse();
  await ch.exec('CREATE DATABASE IF NOT EXISTS gold');
  // data/macros/current_run.sql ensure_current_run
  await ch.exec('CREATE TABLE gold.current_run (event_id String, run_id String, switched_at DateTime64(3)) ENGINE = ReplacingMergeTree(switched_at) ORDER BY event_id');
  // data/models/metrics/metric_value.sql + macros mrow 칸
  await ch.exec(`CREATE TABLE gold.metric_value (event_id String, run_id String, metric String, dim String, value Nullable(Float64), numerator Nullable(Float64),
    denominator Nullable(Float64), sample UInt64, source_ok UInt8, built_at DateTime64(3)) ENGINE = MergeTree ORDER BY (event_id, run_id)`);
  // data/models/gold/fct_event_summary.sql의 판·마감 단계 칸
  await ch.exec('CREATE TABLE gold.fct_event_summary (event_id String, run_id String, close_stage String, built_at DateTime64(3)) ENGINE = MergeTree ORDER BY (event_id, run_id)');
  // data/models/gold/dim_event.sql(size_grade는 brz_ref_event와 같은 LowCardinality(String), open_date = toDate(open_at))
  await ch.exec(`CREATE TABLE gold.dim_event (event_id String, open_at DateTime64(3), size_grade LowCardinality(String), open_date Date, run_id String, built_at DateTime64(3))
    ENGINE = MergeTree ORDER BY (event_id, run_id)`);
  // data/models/metrics/mtr_event_metric.sql을 펼친 뷰
  await ch.exec(`CREATE VIEW gold.mtr_event_metric AS
    select m.event_id as event_id, m.run_id as run_id, s.close_stage as close_stage, m.metric as metric, m.dim as dim,
           m.value as value, m.numerator as numerator, m.denominator as denominator, m.sample as sample, m.source_ok as source_ok,
           m.built_at as as_of
    from gold.metric_value as m
    inner join (select event_id, run_id, close_stage from gold.fct_event_summary where ${CURRENT('')}) as s on s.event_id = m.event_id and s.run_id = m.run_id
    where ${CURRENT('m.')}`);
  await seed();
}, 300_000);

afterAll(() => {
  ch?.stop();
});

interface Run {
  readonly runId: string;
  readonly switchedAt: string;
  readonly grade: 'LARGE' | 'MEDIUM' | 'SMALL';
  readonly openDate: string;
  readonly stage: 'R0' | 'R1' | 'R2' | 'R3';
  /** stage_conversion 첫 홀드·결제 접수 값(null은 분모 0) */
  readonly firstHold: number | null;
  readonly paymentAccepted: number | null;
}

const sqlNum = (v: number | null) => (v === null ? 'NULL' : String(v));

/** 한 회차의 판들을 골드에 넣는다. switchedAt이 가장 늦은 판이 현재 판이다 */
async function putEvent(eventId: string, runs: readonly Run[]): Promise<void> {
  for (const r of runs) {
    await ch.exec(`INSERT INTO gold.current_run VALUES ('${eventId}', '${r.runId}', '${r.switchedAt}')`);
    await ch.exec(`INSERT INTO gold.fct_event_summary VALUES ('${eventId}', '${r.runId}', '${r.stage}', '${r.switchedAt}')`);
    await ch.exec(`INSERT INTO gold.dim_event VALUES ('${eventId}', '${r.openDate} 03:00:00.000', '${r.grade}', '${r.openDate}', '${r.runId}', '${r.switchedAt}')`);
    await ch.exec(`INSERT INTO gold.metric_value VALUES
      ('${eventId}', '${r.runId}', 'stage_conversion', 'first_hold', ${sqlNum(r.firstHold)}, NULL, NULL, 100, 1, '${r.switchedAt}'),
      ('${eventId}', '${r.runId}', 'stage_conversion', 'payment_accepted', ${sqlNum(r.paymentAccepted)}, NULL, NULL, 100, 1, '${r.switchedAt}'),
      ('${eventId}', '${r.runId}', 'stage_conversion', 'approved', 0.99, NULL, NULL, 100, 1, '${r.switchedAt}'),
      ('${eventId}', '${r.runId}', 'admission_to_purchase_rate', '', 0.98, NULL, NULL, 100, 1, '${r.switchedAt}')`);
  }
}

const run = (o: Partial<Run> & Pick<Run, 'grade' | 'openDate' | 'stage' | 'firstHold' | 'paymentAccepted'>): Run => ({
  runId: randomUUID(),
  switchedAt: '2026-12-01 00:00:00.000',
  ...o,
});

async function seed(): Promise<void> {
  // 셀 회차 셋(같은 MEDIUM·확정·앞선 오픈·730일 안): 첫 홀드 0.62·0.91·0.70 → 중앙값 0.70, 결제 접수 0.50·0.40·0.30 → 중앙값 0.40
  await putEvent(randomUUID(), [run({ grade: 'MEDIUM', openDate: '2026-11-28', stage: 'R1', firstHold: 0.62, paymentAccepted: 0.5 })]);
  await putEvent(randomUUID(), [run({ grade: 'MEDIUM', openDate: '2026-08-30', stage: 'R2', firstHold: 0.91, paymentAccepted: 0.4 })]);
  // 729일 전(2024-12-09). 앞 판(R1, 0.05)은 현재 판(R3)이 덮었다 → 현재 판 값만 센다
  await putEvent(randomUUID(), [
    run({ grade: 'MEDIUM', openDate: '2024-12-09', stage: 'R1', firstHold: 0.05, paymentAccepted: 0.05, switchedAt: '2024-12-10 00:00:00.000' }),
    run({ grade: 'MEDIUM', openDate: '2024-12-09', stage: 'R3', firstHold: 0.7, paymentAccepted: 0.3, switchedAt: '2025-01-09 00:00:00.000' }),
  ]);

  // 빠지는 회차들(값을 셀 회차와 다르게 골라 섞이면 중앙값·n이 바뀐다)
  await putEvent(randomUUID(), [run({ grade: 'LARGE', openDate: '2026-11-28', stage: 'R1', firstHold: 0.1, paymentAccepted: 0.1 })]); // 다른 규모
  await putEvent(randomUUID(), [run({ grade: 'MEDIUM', openDate: '2026-11-28', stage: 'R0', firstHold: 0.11, paymentAccepted: 0.11 })]); // 잠정(R0)
  await putEvent(randomUUID(), [run({ grade: 'MEDIUM', openDate: '2024-12-07', stage: 'R1', firstHold: 0.12, paymentAccepted: 0.12 })]); // 731일 전
  await putEvent(randomUUID(), [run({ grade: 'MEDIUM', openDate: TARGET_DATE, stage: 'R1', firstHold: 0.13, paymentAccepted: 0.13 })]); // 그 회차 자신(같은 오픈 날)
  await putEvent(randomUUID(), [run({ grade: 'MEDIUM', openDate: '2026-12-10', stage: 'R1', firstHold: 0.14, paymentAccepted: 0.14 })]); // 뒤에 연 회차
  await putEvent(randomUUID(), [run({ grade: 'MEDIUM', openDate: '2026-10-01', stage: 'R2', firstHold: null, paymentAccepted: null })]); // 값 없음(분모 0)
  // 앞 판 차원은 MEDIUM이었지만 현재 판은 SMALL이다 → MEDIUM 기준선에 들지 않는다
  await putEvent(randomUUID(), [
    run({ grade: 'MEDIUM', openDate: '2026-09-15', stage: 'R1', firstHold: 0.15, paymentAccepted: 0.15, switchedAt: '2026-09-16 00:00:00.000' }),
    run({ grade: 'SMALL', openDate: '2026-09-15', stage: 'R2', firstHold: 0.16, paymentAccepted: 0.16, switchedAt: '2026-10-15 00:00:00.000' }),
  ]);
}

const byDim = <T extends { dim: string }>(rows: readonly T[]): T[] => [...rows].sort((a, b) => a.dim.localeCompare(b.dim));

describe('OPS-140-S4-B2 같은 규모 기준선 골드 읽기 [ClickHouse]', () => {
  test('OPS-140-S4-B2 ① 같은 size_grade·확정 R1~R3·앞선 오픈 730일 안·현재 판 값만 세어 n과 중앙값이 정확하다(다른 규모·R0·731일 전·그 회차 자신·뒤에 연 회차·값 없음·앞 판은 빠진다)', async () => {
    const source = new ClickHouseBaselineSource({ baseUrl: ch.url, user: ch.user, password: ch.password });
    const rows = await source.medians({ scale: 'MEDIUM', openDate: TARGET_DATE });

    expect(byDim(rows.map((r) => ({ dim: r.dim, median: r.median, n: r.n })))).toEqual([
      { dim: 'first_hold', median: 0.7, n: 3 },
      { dim: 'payment_accepted', median: 0.4, n: 3 },
    ]);
    expect(chooseBaseline(rows)).toEqual({ admitted_to_first_hold: 0.7, first_hold_to_payment_accepted: 0.4 });
  });

  test('OPS-140-S4-B2 ② 같은 규모 확정 회차가 3개 미만인 규모(LARGE 1개·SMALL 1개)는 기준선 없음이라 기본값 0.8이다', async () => {
    const source = new ClickHouseBaselineSource({ baseUrl: ch.url, user: ch.user, password: ch.password });
    for (const scale of ['LARGE', 'SMALL'] as const) {
      const rows = await source.medians({ scale, openDate: TARGET_DATE });
      // LARGE는 2026-11-28 R1 하나, SMALL은 현재 판이 SMALL인 2026-09-15 R2 하나다
      expect(byDim(rows.map((r) => ({ dim: r.dim, n: r.n })))).toEqual([
        { dim: 'first_hold', n: 1 },
        { dim: 'payment_accepted', n: 1 },
      ]);
      expect(chooseBaseline(rows)).toEqual({ admitted_to_first_hold: DEFAULT_RATIO, first_hold_to_payment_accepted: DEFAULT_RATIO });
    }
  });
});
