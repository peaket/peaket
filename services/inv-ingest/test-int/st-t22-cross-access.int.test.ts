// ST-T22 교차 권한 거절(docs/streaming.md §10, F-04-10 OPS-205). 한 ClickHouse에 조사 저장소(inv)와 분석 저장소(bronze·silver·gold·rt…) 두 갈래의
// 정본 SQL을 함께 올려, 한쪽 사용자가 다른 쪽 DB에 닿지 못함을 실제 권한 오류로 본다. 시험은 GRANT를 더하지 않는다(더하면 거절이 가짜가 된다).
// 거절마다 같은 시험 안에서 같은 계정의 허용된 접근이 통과함을 함께 보인다. 거절 사유는 권한 오류여야 하고 '표 없음'이면 안 된다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { ClickHouseHttp } from '../src/clickhouse.js';
import { migrateInv, statementsOf } from '../src/migrate.js';
import { CH_PASSWORD, CH_USER, startClickHouse, type ClickHouseContainer } from './clickhouse.js';

const DATA = (p: string) => fileURLToPath(new URL(`../../../data/clickhouse/${p}`, import.meta.url));
const PRIVILEGE = /Not enough privileges|ACCESS_DENIED/;
const NO_TABLE = /UNKNOWN_TABLE|UNKNOWN_DATABASE|does not exist|doesn't exist/;

const INV_USERS = ['inv_ingest', 'inv_reader', 'inv_purger'] as const;
const ANALYTICS_USERS = [
  'bronze_writer', 'an_intake', 'an_transform', 'an_ops_reader', 'an_partner_reader', 'an_ranking_reader',
  'an_grafana_reader', 'an_forensic_reader', 'an_rt_reader', 'an_audit_reader', 'rt_writer', 'trust_raw_writer',
] as const;
type User = (typeof INV_USERS)[number] | (typeof ANALYTICS_USERS)[number];
const SILVER = ['slv_queue_entry', 'slv_purchase_session', 'slv_hold_attempt', 'slv_seat_change', 'slv_payment_attempt', 'slv_ticket', 'slv_trust_label'];
const INV_TABLES = ['inv_request', 'inv_step', 'inv_behavior', 'inv_link', 'inv_ingest_progress'];

const passwordOf = (user: string) => `Pw-${user}-1`;
const as = (user: User) => new ClickHouseHttp({ baseUrl: ch.url, user, password: passwordOf(user) });

let ch: ClickHouseContainer;
let admin: ClickHouseHttp;

const count = async (c: ClickHouseHttp, table: string) => Number((await c.rows<{ c: string }>(`SELECT count() c FROM ${table}`))[0]!.c);

/** 권한 오류로 거절됨을 단언한다. 표가 없어서 거절되는 가짜 거절은 막는다 */
async function expectDenied(c: ClickHouseHttp, sql: string): Promise<void> {
  const err = await c.exec(sql).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err, `거절되어야 한다: ${sql}`).toBeInstanceOf(Error);
  const message = (err as Error).message;
  expect(message).toMatch(PRIVILEGE);
  expect(message).not.toMatch(NO_TABLE);
}

beforeAll(async () => {
  ch = await startClickHouse();
  admin = new ClickHouseHttp({ baseUrl: ch.url, user: CH_USER, password: CH_PASSWORD });
  // 조사 갈래: inv 표 이전 실행기(표 다섯·사용자 셋)
  await migrateInv((sql) => admin.exec(sql), DATA('inv'), 'single', {
    inv_ingest_password: passwordOf('inv_ingest'),
    inv_reader_password: passwordOf('inv_reader'),
    inv_purger_password: passwordOf('inv_purger'),
  });
  const analytics = (file: string) =>
    statementsOf(readFileSync(DATA(`analytics/${file}`), 'utf8')).map((s) =>
      s.replace(/\$\{PEAKET_ANALYTICS_([A-Z_]+)_PASSWORD\}/g, (_m, name: string) => passwordOf(name.toLowerCase())),
    );
  // 분석 갈래: 사용자·DB(0001) → dbt가 만들 표를 흉내 낸 표 → 표 단위 권한(0002) → 실버 조회 기록(0003)
  for (const s of analytics('0001_users.sql')) await admin.exec(s);
  for (const t of SILVER) await admin.exec(`CREATE TABLE silver.${t} (event_id String, source_loaded_at DateTime64(3), x UInt8) ENGINE = MergeTree ORDER BY event_id`);
  await admin.exec('CREATE TABLE bronze.brz_ref_seat_map (event_id String, seat_id String) ENGINE = MergeTree ORDER BY event_id');
  await admin.exec('CREATE TABLE bronze.brz_order_event (event_id String, event_key UUID) ENGINE = MergeTree ORDER BY event_id');
  await admin.exec('CREATE TABLE rt.sale_event (event_id String, event_key UUID) ENGINE = MergeTree ORDER BY event_id');
  await admin.exec('CREATE TABLE gold.fct_event_summary (event_id String, run_id String) ENGINE = MergeTree ORDER BY event_id');
  await admin.exec('CREATE TABLE gold.partner_sales_gold (event_id String, promoter_id String) ENGINE = MergeTree ORDER BY event_id');
  for (const file of ['0002_reader_grants.sql', '0003_silver_access.sql']) for (const s of analytics(file)) await admin.exec(s);
  // 두 갈래 모두 읽을 행이 있게 한다(관리자 적재)
  await admin.exec(`INSERT INTO silver.slv_queue_entry VALUES ('e-1', now64(3), 1)`);
  await admin.exec(`INSERT INTO inv.inv_request (event_id, request_id, ts, ingested_at, retain_until, ingest_rank) VALUES ('e-1', 'req-1', now64(3), now64(3), now64(3), 1)`);
}, 300_000);

afterAll(() => {
  ch?.stop();
});

test('ST-T22 교차 거절 — an_forensic_reader는 inv를 읽지 못한다', async () => {
  const forensic = as('an_forensic_reader');
  for (const t of INV_TABLES) await expectDenied(forensic, `SELECT count() FROM inv.${t}`);
  await expectDenied(forensic, `SELECT * FROM inv.inv_request LIMIT 1`);
  // 카탈로그로 엿봐도 inv 표는 보이지 않는다
  const seen = await forensic.rows<{ c: string }>(`SELECT count() c FROM system.tables WHERE database = 'inv'`);
  expect(Number(seen[0]!.c)).toBe(0);
  const seenColumns = await forensic.rows<{ c: string }>(`SELECT count() c FROM system.columns WHERE database = 'inv'`);
  expect(Number(seenColumns[0]!.c)).toBe(0);

  // 짝 통과: 같은 계정은 자기 몫인 실버는 읽고, inv는 정말 있고 읽는 계정은 읽는다(표 없음이 아님)
  expect(await count(forensic, 'silver.slv_queue_entry')).toBe(1);
  expect(await count(as('inv_reader'), 'inv.inv_request')).toBe(1);
});

test('ST-T22 교차 거절 — inv_ingest는 분석 표에 쓰지 못한다', async () => {
  const ingest = as('inv_ingest');
  const before = {
    bronze: await count(admin, 'bronze.brz_order_event'),
    silver: await count(admin, 'silver.slv_queue_entry'),
    gold: await count(admin, 'gold.fct_event_summary'),
    rt: await count(admin, 'rt.sale_event'),
  };
  await expectDenied(ingest, `INSERT INTO bronze.brz_order_event (event_id) VALUES ('x')`);
  await expectDenied(ingest, `INSERT INTO silver.slv_queue_entry (event_id, source_loaded_at, x) VALUES ('x', now64(3), 1)`);
  await expectDenied(ingest, `INSERT INTO gold.fct_event_summary (event_id, run_id) VALUES ('x', 'r')`);
  await expectDenied(ingest, `INSERT INTO rt.sale_event (event_id) VALUES ('x')`);
  await expectDenied(ingest, `CREATE TABLE bronze.st_t22_x (a UInt8) ENGINE = MergeTree ORDER BY a`);
  await expectDenied(ingest, `DROP TABLE silver.slv_queue_entry`);
  await expectDenied(ingest, `SELECT count() FROM silver.slv_queue_entry`);
  // 거절된 쓰기는 아무 행도 남기지 않았고 표도 그대로다
  expect({
    bronze: await count(admin, 'bronze.brz_order_event'),
    silver: await count(admin, 'silver.slv_queue_entry'),
    gold: await count(admin, 'gold.fct_event_summary'),
    rt: await count(admin, 'rt.sale_event'),
  }).toEqual(before);
  expect(await admin.rows(`SELECT name FROM system.tables WHERE database = 'bronze' AND name = 'st_t22_x'`)).toEqual([]);

  // 짝 통과: 같은 계정은 자기 몫(inv)에 넣을 수 있고, 분석 쪽 쓰기 계정은 자기 표에 넣을 수 있다.
  // 적재 시각은 실제 시각이다. 고정 날짜면 30일 TTL이 지난 뒤 병합이 방금 넣은 행을 지운다
  await ingest.exec(
    `INSERT INTO inv.inv_ingest_progress (topic, partition, offset, ingested_at) SETTINGS date_time_input_format = 'best_effort' FORMAT JSONEachRow\n` +
      `${JSON.stringify({ topic: 'st-t22', partition: 0, offset: '1', ingested_at: new Date().toISOString() })}\n`,
  );
  expect(await count(admin, `inv.inv_ingest_progress WHERE topic = 'st-t22'`)).toBe(1);
  await as('bronze_writer').exec(`INSERT INTO bronze.brz_order_event (event_id) VALUES ('ok')`);
  expect(await count(admin, 'bronze.brz_order_event')).toBe(before.bronze + 1);
});

test('ST-T22 교차 거절 — 두 갈래의 나머지 사용자도 서로의 DB에 권한이 없다', async () => {
  // 조사 갈래 사용자: 분석 DB 읽기 거절(inv_ingest의 실버 읽기는 위 시험), 짝은 자기 DB 접근
  for (const user of ['inv_reader', 'inv_purger'] as const) {
    const c = as(user);
    for (const table of ['silver.slv_queue_entry', 'bronze.brz_order_event', 'gold.fct_event_summary', 'rt.sale_event']) {
      await expectDenied(c, `SELECT count() FROM ${table}`);
    }
    expect((await c.rows<{ u: string }>('SELECT currentUser() u'))[0]!.u).toBe(user);
  }
  expect(await count(as('inv_reader'), 'inv.inv_ingest_progress')).toBeGreaterThanOrEqual(0);
  await as('inv_purger').exec(`ALTER TABLE inv.inv_request DROP PARTITION 'no-such-event'`);

  // 분석 갈래 사용자: inv 읽기 거절, 짝은 로그인과 자기 DB 접근
  const ownRead: Partial<Record<User, string>> = {
    an_forensic_reader: 'silver.slv_queue_entry',
    an_ops_reader: 'gold.fct_event_summary',
    an_partner_reader: 'gold.partner_sales_gold',
    an_grafana_reader: 'gold.fct_event_summary',
    an_rt_reader: 'rt.sale_event',
    an_transform: 'silver.slv_queue_entry',
    an_intake: 'bronze.brz_order_event',
    an_audit_reader: 'audit.silver_read',
  };
  for (const user of ANALYTICS_USERS) {
    const c = as(user);
    for (const t of INV_TABLES) await expectDenied(c, `SELECT count() FROM inv.${t}`);
    expect((await c.rows<{ u: string }>('SELECT currentUser() u'))[0]!.u).toBe(user);
    const own = ownRead[user];
    if (own) expect(await count(c, own)).toBeGreaterThanOrEqual(0);
  }
  // 쓰기 계정(읽기 전용 프로필이 아니라 쓰기 권한 자체가 거절 사유가 되는 계정)도 inv에 넣지 못한다
  for (const user of ['bronze_writer', 'rt_writer', 'trust_raw_writer', 'an_intake', 'an_transform'] as const) {
    await expectDenied(as(user), `INSERT INTO inv.inv_ingest_progress (topic, partition, offset) VALUES ('x', 0, 1)`);
  }
  expect(await count(admin, `inv.inv_ingest_progress WHERE topic = 'x'`)).toBe(0);
});
