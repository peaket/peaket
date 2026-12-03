// 수요 예측 저장·비율 원천 통합 시험 [PostgreSQL·ClickHouse](ADR-0078 결정 1, ADR-0416, C-T43 ⑩ ⑪).
// ⑩ ops 0059 demand_forecast에 실제 저장소로 쓴다: 파드 둘이 같은 바퀴를 동시에 돌아도 T_MINUS_30은 회차당 한 줄, DAILY는 경계 뒤 한 줄,
//    ops_app은 SELECT·INSERT만 갖는다. 메모리 저장소와 같은 판정이다(단위 시험 C-T43 ②~④).
// ⑪ 실제 ClickHouse에 gold.mtr_demand_ratio와 같은 칸의 표를 두고 ClickHouseDemandRatio가 이 회차를 빼고 0.5~2배만 읽으며,
//    그 값으로 조회가 지난 회차 비율을 쓴다. 뷰를 dbt로 만드는 쪽은 data/tests_int/test_demand_ratio.py가 같은 SQL로 본다.
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import {
  ClickHouseDemandRatio,
  DemandForecasts,
  DrizzleDemandForecastStore,
  MemoryForecastIntake,
  type DemandInputs,
  type DemandInputsSource,
  type OnsaleOpensSource,
} from '../src/modules/demand-forecast/index.js';
import { type ClickHouseContainer, startClickHouse } from './clickhouse.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const MIN = 60_000;
const NOW = Date.parse('2026-12-03T05:00:00.000Z');

class FakeInputs implements DemandInputsSource {
  readonly data = new Map<string, DemandInputs>();
  async inputs(eventId: string): Promise<DemandInputs | undefined> {
    return this.data.get(eventId);
  }
}
class FakeOnsale implements OnsaleOpensSource {
  readonly events: { eventId: string; opensAtMs: number }[] = [];
  async opensBetween(fromMs: number, untilMs: number) {
    return this.events.filter((e) => e.opensAtMs >= fromMs && e.opensAtMs < untilMs);
  }
}

let pg: PostgresContainer;
let ch: ClickHouseContainer;
let dbA: Database;
let dbB: Database;

beforeAll(async () => {
  [pg, ch] = await Promise.all([startPostgres(), startClickHouse()]);
  await migrateOps(pg.url);
  dbA = createDatabase({ url: pg.url, applicationName: 'ops-demand-forecast-a', max: 4 });
  dbB = createDatabase({ url: pg.url, applicationName: 'ops-demand-forecast-b', max: 4 });
  await ch.exec('CREATE DATABASE IF NOT EXISTS gold');
  await ch.exec('CREATE TABLE gold.mtr_demand_ratio (event_id String, open_at DateTime64(3), subscribers_30m UInt64, entrants UInt64) ENGINE = MergeTree ORDER BY event_id');
}, 300_000);

afterAll(async () => {
  await Promise.allSettled([dbA?.close(), dbB?.close()]);
  pg?.stop();
  ch?.stop();
});

function pod(db: Database, inputs: FakeInputs, onsale: FakeOnsale, now: { ms: number }, history = new ClickHouseDemandRatio({ baseUrl: ch.url, user: ch.user, password: ch.password })) {
  const intake = new MemoryForecastIntake();
  return { intake, forecasts: new DemandForecasts({ inputs, history, store: new DrizzleDemandForecastStore(db), onsale, intake, now: () => now.ms }) };
}

describe('C-T43 ⑩ demand_forecast 저장 [PostgreSQL]', () => {
  test('C-T43 ⑩ 파드 둘이 같은 바퀴를 동시에 돌아도 T_MINUS_30은 회차당 한 줄, DAILY는 경계 뒤 한 줄이고 수집 파일은 한 번만 쓴다', async () => {
    const t30 = randomUUID();
    const daily = randomUUID();
    const inputs = new FakeInputs();
    inputs.data.set(t30, { subscribers: 1_000, currentScale: 'SMALL' });
    inputs.data.set(daily, { subscribers: 500, currentScale: null });
    const onsale = new FakeOnsale();
    onsale.events.push({ eventId: t30, opensAtMs: NOW + 20 * MIN }, { eventId: daily, opensAtMs: NOW + 5 * 24 * 60 * MIN });
    const now = { ms: NOW };
    const a = pod(dbA, inputs, onsale, now);
    const b = pod(dbB, inputs, onsale, now);
    const [ra, rb] = await Promise.all([a.forecasts.sweep(), b.forecasts.sweep()]);
    expect(ra.tMinus30 + rb.tMinus30).toBe(1);
    expect(ra.daily + rb.daily).toBe(1);
    expect(ra.failed + rb.failed).toBe(0);
    expect(a.intake.files.length + b.intake.files.length).toBe(1);
    const rows = await dbA.pool.query(`select event_id, trigger, subscribers, ratio_median::float8 as rm, expected_upper from demand_forecast where event_id = any($1::uuid[]) order by event_id, trigger`, [[t30, daily]]);
    expect(rows.rows.map((r) => [r.event_id, r.trigger, r.subscribers, r.rm, r.expected_upper]).sort()).toEqual(
      [
        [t30, 'T_MINUS_30', 1_000, 2, 3_000],
        [daily, 'DAILY', 500, 2, 1_500],
      ].sort(),
    );
    // 같은 경계 안 다음 바퀴는 더 쓰지 않고, T-30 줄은 저장소에서 그대로 읽힌다
    now.ms = NOW + 2 * 60 * MIN;
    expect(await a.forecasts.sweep()).toMatchObject({ tMinus30: 0, daily: 0 });
    expect(await new DrizzleDemandForecastStore(dbB).latest(t30)).toMatchObject({ trigger: 'T_MINUS_30', subscribers: 1_000, ratioMedian: 2, ratioUpper: 3, sampleCount: 0, suggestedScale: 'SMALL', computedAtMs: NOW });
  });

  test('C-T43 ⑩ T_MINUS_30 부분 고유 색인이 두 번째 줄을 막고, ops_app은 SELECT·INSERT만 갖는다', async () => {
    const e = randomUUID();
    const insert = (id: string) =>
      dbA.pool.query(
        `insert into demand_forecast (id, event_id, computed_at, trigger, subscribers, ratio_median, ratio_upper, sample_count, expected_median, expected_upper, suggested_scale)
         values ($1, $2, now(), 'T_MINUS_30', 1, 2, 3, 0, 2, 3, 'SMALL')`,
        [id, e],
      );
    await insert(randomUUID());
    await expect(insert(randomUUID())).rejects.toThrow(/demand_forecast_t_minus_30_uq/);
    const priv = await dbA.pool.query(`select has_table_privilege('ops_app', 'demand_forecast', 'SELECT') as s, has_table_privilege('ops_app', 'demand_forecast', 'INSERT') as i,
      has_table_privilege('ops_app', 'demand_forecast', 'UPDATE') as u, has_table_privilege('ops_app', 'demand_forecast', 'DELETE') as d`);
    expect(priv.rows[0]).toEqual({ s: true, i: true, u: false, d: false });
  });
});

describe('C-T43 ⑪ 골드 비율 읽기 [ClickHouse]', () => {
  test('C-T43 ⑪ 이 회차를 빼고 구독 수 0.5~2배인 지난 회차만 읽고, 10개 이상이면 조회가 그 비율의 중앙값·75번째 백분위를 쓴다', async () => {
    const target = randomUUID();
    const values: string[] = [];
    for (let i = 1; i <= 10; i++) values.push(`('${randomUUID()}', now64(3) - INTERVAL ${i} DAY, 12500, ${12_500 * i})`);
    values.push(`('${randomUUID()}', now64(3), 6249, 999999)`, `('${randomUUID()}', now64(3), 25001, 999999)`, `('${target}', now64(3), 12500, 999999)`);
    await ch.exec(`INSERT INTO gold.mtr_demand_ratio VALUES ${values.join(', ')}`);
    const ratio = new ClickHouseDemandRatio({ baseUrl: ch.url, user: ch.user, password: ch.password });
    const rows = await ratio.similar({ eventId: target, low: 6_250, high: 25_000 });
    expect(rows.map((r) => r.entrants / r.subscribers30m).sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    const inputs = new FakeInputs();
    inputs.data.set(target, { subscribers: 12_500, currentScale: 'SMALL' });
    const p = pod(dbA, inputs, new FakeOnsale(), { ms: NOW }, ratio);
    expect(await p.forecasts.get(target)).toMatchObject({ trigger: 'SALE_REVIEW', ratioMedian: 5.5, ratioUpper: 8, sampleCount: 10, defaultRatioUsed: false, expectedMedian: 68_750, expectedUpper: 100_000, suggestedScale: 'MEDIUM', raiseSuggested: true });
    expect(await new DrizzleDemandForecastStore(dbA).latest(target)).toMatchObject({ trigger: 'SALE_REVIEW', ratioMedian: 5.5, ratioUpper: 8, sampleCount: 10 });
  });
});
