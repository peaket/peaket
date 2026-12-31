// 공연 리포트 원천의 SQL을 실제 ClickHouse에서 돌린다(A-T28, ADR-0703). 단위 시험은 답을 흉내 내서 SQL이 무엇을 고르는지 보지 못한다.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { ClickHouseReportSource } from '../src/modules/reports/index.js';
import { type ClickHouseContainer, startClickHouse } from './clickhouse.js';

const EVENT = '0194f0a7-0000-7000-8000-0000000000a1';
let ch: ClickHouseContainer | undefined;

beforeAll(async () => {
  ch = await startClickHouse();
  await ch.exec('CREATE DATABASE gold');
  // 칸과 형은 data/models/metrics/mtr_event_report.sql이 만드는 뷰와 같다
  await ch.exec(`CREATE TABLE gold.mtr_event_report (
    event_id String, stage String, generated_at DateTime64(3),
    metrics Array(Tuple(String, String, Nullable(Float64), Nullable(Float64), Nullable(Float64), UInt64, Nullable(Float64), Nullable(Float64), Nullable(Float64), UInt8, UInt64, Nullable(Float64), Nullable(Float64))),
    rule_checks Array(Tuple(String, String, String, Nullable(String), UInt8, String, String, Nullable(Float64), String, Nullable(Float64), Nullable(Float64))),
    quality_coverage_ok UInt8, quality_coverage_detail String,
    stage_flow Array(Tuple(String, String, UInt8, Nullable(UInt64), UInt8, Nullable(Int64), UInt64)),
    minute_flow Array(Tuple(Int32, UInt64, UInt64, UInt64, Nullable(UInt64), UInt8)),
    sales_curve Array(Tuple(String, String, UInt32, UInt64, Nullable(Int32), Array(Tuple(Int32, UInt64)))),
    contention Array(Tuple(String, String, UInt32, Int32, UInt64, UInt64)),
    fraud Tuple(Nullable(UInt64), Nullable(UInt64), Nullable(UInt64), Nullable(UInt64), Nullable(UInt64), Nullable(UInt64)),
    diffs Tuple(Nullable(Int64), Nullable(Int64), Nullable(Float64), Nullable(Int64)),
    bot Array(Tuple(String, UInt64, UInt8)), quality_warnings Array(Tuple(String, String))
  ) ENGINE = Memory`);
  const metric = (name: string, dim: string, value: number, sample: number) => `('${name}', '${dim}', ${value}, NULL, NULL, ${sample}, NULL, NULL, NULL, 1, 0, NULL, NULL)`;
  await ch.exec(`INSERT INTO gold.mtr_event_report (event_id, stage, generated_at, quality_coverage_ok, metrics)
    VALUES ('${EVENT}', 'R1', '2026-12-31 21:50:00.000', 1, [${[metric('sold_seats', '', 8, 1), metric('pg_approval_rate', 'TOSS', 0.75, 4), metric('payment_failure_share', 'CARD_DECLINED', 1, 1), metric('refunds', 'FAN', 46_200, 1)].join(', ')}])`);
});
afterAll(() => ch?.stop());

test('A-T28 ⑤ 차원이 빈 지표는 카드로, 차원이 있는 지표는 결제사·실패 까닭·환불 절로 읽는다', async () => {
  const source = new ClickHouseReportSource({ baseUrl: ch!.url, user: ch!.user, password: ch!.password });
  const report = await source.current(EVENT);
  expect(report?.metrics.map((m) => m.name)).toEqual(['sold_seats']);
  expect(report?.sections?.breakdowns.map((b) => [b.metric, b.name, b.value])).toEqual([
    ['pg_approval_rate', 'TOSS', 0.75],
    ['payment_failure_share', 'CARD_DECLINED', 1],
    ['refunds', 'FAN', 46_200],
  ]);
});
