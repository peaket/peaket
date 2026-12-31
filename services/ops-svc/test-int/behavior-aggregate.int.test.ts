// 마감 실행기의 행동 장기 집계를 실제 ClickHouse로 센다(docs/data.md §6 '사용자 행동 신호 원시 데이터', LCH-330).
// 원시 신호 표와 권한은 배포하는 파일 그대로 쓰고, 실버는 집계가 읽는 칸만 있는 표로 둔다.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { writeBehaviorAggregates } from '../../close-runner/src/behavior-aggregate.js';
import { clickHouseHttp } from '../../close-runner/src/clickhouse.js';
import { type ClickHouseContainer, startClickHouse } from './clickhouse.js';

const PASSWORD = 'at-Pa55word';
const EVENT = randomUUID();
const file = (name: string) => readFileSync(new URL(`../../../data/clickhouse/${name}`, import.meta.url), 'utf8');
/** 한 대짜리 서버에 맞춘다(services/trust-reassess/src/migrate.ts와 같은 규칙) */
const statements = (text: string) =>
  text
    .replace(/--[^\n]*/g, '')
    .replaceAll("ON CLUSTER '{cluster}'", '')
    .replaceAll('ReplicatedMergeTree', 'MergeTree')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);

let container: ClickHouseContainer;
let admin: ReturnType<typeof clickHouseHttp>;

beforeAll(async () => {
  container = await startClickHouse();
  admin = clickHouseHttp({ url: container.url, user: container.user, password: container.password });
  for (const s of [
    `CREATE USER an_transform IDENTIFIED WITH sha256_password BY '${PASSWORD}'`,
    'CREATE DATABASE silver',
    'GRANT SELECT ON silver.* TO an_transform',
    "CREATE TABLE silver.slv_hold_attempt (event_id String, section_id String, result String, occurred_at DateTime64(3, 'UTC')) ENGINE = MergeTree ORDER BY event_id",
    "CREATE TABLE silver.slv_order (event_id String, type String, items Array(Tuple(seatId String, tierId String, sectionId String, price Int64)), occurred_at DateTime64(3, 'UTC')) ENGINE = MergeTree ORDER BY event_id",
    ...statements(file('trust/0001_behavior_raw.sql')),
    ...statements(file('trust/0003_behavior_aggregate_read.sql')),
  ]) await admin.command(s);
}, 240_000);
afterAll(() => container?.stop());

test('LCH-330 행동 집계 ③ [ASVS v5.0.0-14.2.4] 한국 날짜 하루의 조회·홀드·구매를 시간과 구역으로 세고, 다시 실린 신호는 한 번만 세며, 5건 미만은 싣지 않고, 사람을 가리키는 칸은 읽지 못한다', async () => {
  const now = new Date();
  // 어제(한국 시각) 20시 30분
  const kstToday = new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
  const at = new Date(Date.parse(`${kstToday}T00:00:00+09:00`) - 3.5 * 3_600_000).toISOString().slice(0, 23).replace('T', ' ');
  const views = Array.from({ length: 6 }, () => randomUUID());
  const signal = (key: string, ts: string) => `('${EVENT}', '${key}', 'pid-1', '${ts}', '${ts}')`;
  await admin.command(`INSERT INTO trust.behavior_raw (event_id, event_key, pid, ts, received_at) VALUES ${[...views, views[0]!].map((k) => signal(k, at)).join(', ')}`);
  await admin.command(`INSERT INTO silver.slv_hold_attempt SELECT '${EVENT}', if(number < 5, 'A', 'B'), if(number = 9, 'CONFLICT', 'HELD'), '${at}' FROM numbers(10)`);
  await admin.command(`INSERT INTO silver.slv_order SELECT '${EVENT}', 'CONFIRMED', [('s', 't', 'A', 1000), ('s', 't', 'A', 1000)], '${at}' FROM numbers(3)`);

  const files = new Map<string, Uint8Array>();
  const ch = clickHouseHttp({ url: container.url, user: 'an_transform', password: PASSWORD });
  await writeBehaviorAggregates({ ch, store: { has: async (k) => files.has(k), put: async (k, v) => void files.set(k, v) }, now: new Date(Date.parse(`${kstToday}T07:00:00+09:00`)) });

  expect(files.size).toBe(7);
  const yesterday = new Date(Date.parse(`${kstToday}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const parquet = Buffer.from(files.get(`behavior-aggregate/dt=${yesterday}/part-0.parquet`)!);
  expect(parquet.subarray(0, 4).toString()).toBe('PAR1');
  const rows = await admin.query(`SELECT * FROM format(Parquet, unhex('${parquet.toString('hex')}')) ORDER BY kind, section_id`);
  expect(rows).toEqual([
    { event_id: EVENT, kind: 'HOLD', section_id: 'A', hour: 20, n: '5' },
    { event_id: EVENT, kind: 'PURCHASE', section_id: 'A', hour: 20, n: '6' },
    { event_id: EVENT, kind: 'VIEW', section_id: '', hour: 20, n: '6' },
  ]);
  await expect(ch.query('SELECT pid FROM trust.behavior_raw')).rejects.toMatchObject({ code: 497 });
});
