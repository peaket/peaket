// 원래 IP를 줄여 1년 두기를 실제 ClickHouse에서 운영과 같은 두 자격으로 끝까지 돌린다(FX-T27, ADR-0668·0700).
// 판 해시와 후보 계산은 조사 계산기(services/inv-forensics)의 함수를 그대로 쓴다. ops DB의 판 기록만 메모리로 둔다(역할 시험은 ops-svc의 rule-trial-store.int).
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildInvSeed, writeInvSeed } from '../../../tools/local/inv-seed/seed-inv.mjs';
import { ClickHouseReader, loadClusterInput, loadReducedTables, loadSnapshotTables } from '../../inv-forensics/src/clickhouse.js';
import { computeClusters } from '../../inv-forensics/src/cluster.js';
import { buildReducedSnapshot, buildSnapshot } from '../../inv-forensics/src/snapshot.js';
import { ClickHouseHttp } from '../src/clickhouse.js';
import { migrateInv } from '../src/migrate.js';
import { runPurge } from '../src/purge-job.js';
import { InvestigationReducer, type FrozenVersion, type SnapshotHasher, type SnapshotLedger } from '../src/reduce.js';
import { STORED_TABLES } from '../src/tables.js';
import { CH_PASSWORD, CH_USER, startClickHouse, type ClickHouseContainer } from './clickhouse.js';

const DAY = 86_400_000;
const NOW = Date.now();
const dateOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
/** 31일 전 공연. 원래 IP의 보존 끝은 지났고 나머지는 남는다 */
const SHOW = dateOf(NOW - 31 * DAY);
const FROZEN = Date.parse(`${SHOW}T10:00:00.000Z`);
const SALE_START = Date.parse('2026-11-28T09:00:00.000Z');
const EVENTS = ['11111111-1111-7111-8111-111111111111', '22222222-2222-7222-8222-222222222222'] as const;

let ch: ClickHouseContainer;
let admin: ClickHouseHttp;
let purger: ClickHouseHttp;
let reducerUser: ClickHouseHttp;
const showDates = new Map<string, string>(EVENTS.map((id) => [id, SHOW]));
const versions = new Map<string, FrozenVersion[]>();
const mismatches: string[] = [];

const readerOf = (user: string, password: string) => new ClickHouseReader({ baseUrl: ch.url, user, password });
const range = (eventId: string) => ({ eventId, from: null, to: FROZEN });

/** 운영의 CLI가 하는 일을 같은 자격으로 한다 */
const hasher: SnapshotHasher = {
  async originalHash(eventId, v) {
    const tables = await loadSnapshotTables(readerOf('inv_reducer', 'Reducer-Pa55word'), range(eventId));
    return buildSnapshot({ eventId, version: v.version, frozenAt: v.frozenAtMs, prevHash: v.prevHash, rangeFrom: v.rangeFromMs, late: v.late, tables }).invHash;
  },
  async reduced(eventId, v) {
    const tables = await loadReducedTables(readerOf('inv_reducer', 'Reducer-Pa55word'), range(eventId));
    return buildReducedSnapshot({ eventId, version: v.version, originalHash: v.invHash, frozenAt: v.frozenAtMs, rangeFrom: v.rangeFromMs, tables });
  },
};
const ledger: SnapshotLedger = {
  versionsOf: async (eventId) => versions.get(eventId) ?? [],
  markReduced: async (eventId) => void versions.set(eventId, versions.get(eventId)!.map((v) => ({ ...v, reduced: true }))),
  markMismatch: async (eventId) => void mismatches.push(eventId),
};
const purge = (now = NOW) =>
  runPurge({
    clickhouse: purger,
    mode: 'split',
    reducer: new InvestigationReducer({ source: reducerUser, purger, ledger, hasher, record: async () => {}, now: () => now, log: () => {}, pageSize: 500 }),
    dateOf: async (id) => showDates.get(id) ?? null,
    now: () => now,
    log: () => {},
  });
const rowCounts = async (eventId: string): Promise<Record<string, number>> => {
  const counts: Record<string, number> = {};
  for (const table of STORED_TABLES) counts[table] = Number((await admin.rows<{ n: string }>(`SELECT count() AS n FROM ${table} WHERE event_id = '${eventId}'`))[0]!.n);
  return counts;
};
const fingerprint = async (eventId: string): Promise<string> =>
  computeClusters(await loadClusterInput(readerOf(CH_USER, CH_PASSWORD), { eventId, frozenAtMs: FROZEN, rangeFromMs: null, saleStartMs: SALE_START, limitPerPerson: 4, snapshotVersion: 1 })).resultFingerprint;

beforeAll(async () => {
  ch = await startClickHouse();
  admin = new ClickHouseHttp({ baseUrl: ch.url, user: CH_USER, password: CH_PASSWORD });
  await migrateInv((sql) => admin.exec(sql), fileURLToPath(new URL('../../../data/clickhouse/inv', import.meta.url)), 'single', {
    inv_ingest_password: 'Ingest-Pa55word',
    inv_reader_password: 'Reader-Pa55word',
    inv_purger_password: 'Purger-Pa55word',
    inv_reducer_password: 'Reducer-Pa55word',
  });
  purger = new ClickHouseHttp({ baseUrl: ch.url, user: 'inv_purger', password: 'Purger-Pa55word' });
  reducerUser = new ClickHouseHttp({ baseUrl: ch.url, user: 'inv_reducer', password: 'Reducer-Pa55word' });
  for (const eventId of EVENTS) {
    await writeInvSeed(buildInvSeed({ eventId, performanceDate: SHOW }), { url: ch.url, user: CH_USER, password: CH_PASSWORD });
    const { invHash } = buildSnapshot({ eventId, version: 1, frozenAt: FROZEN, prevHash: null, rangeFrom: null, late: false, tables: await loadSnapshotTables(readerOf(CH_USER, CH_PASSWORD), range(eventId)) });
    versions.set(eventId, [{ version: 1, frozenAtMs: FROZEN, rangeFromMs: null, prevHash: null, late: false, invHash, reduced: false }]);
  }
}, 300_000);
afterAll(() => ch?.stop());

test('FX-T27 ⑥ 고정한 뒤에 바뀐 기록은 줄이지 않고 원래 기록을 남긴다', async () => {
  const [eventId] = EVENTS;
  const [intact] = versions.get(eventId)!;
  versions.set(eventId, [{ ...intact!, invHash: 'f'.repeat(64) }]);
  showDates.set(EVENTS[1], dateOf(NOW));
  const before = await rowCounts(eventId);
  expect(await purge()).toMatchObject({ reduced: 0, mismatched: 1, left: 1 });
  expect(mismatches).toEqual([eventId]);
  expect(await rowCounts(eventId)).toEqual(before);
  versions.set(eventId, [intact!]);
  showDates.set(EVENTS[1], SHOW);
}, 300_000);

test('FX-T27 ①②③ 30일이 지나면 원래 IP와 행동 요약이 사라지고, 지금 규칙의 결과 지문은 그대로이며, 바꾼 값은 회차마다 다르다', async () => {
  const [a, b] = EVENTS;
  const before = { counts: await rowCounts(a), fingerprint: await fingerprint(a) };
  const distinct = async (table: string, column: string) => (await admin.rows<{ n: string }>(`SELECT uniqExact(${column}) AS n FROM ${table} FINAL WHERE event_id = '${a}'`))[0]!.n;
  const ips = await distinct('inv.inv_request', 'ip');
  expect(await purge()).toMatchObject({ reduced: 2, mismatched: 0, failed: 0, left: 0, undated: 0 });

  const counts = await rowCounts(a);
  expect(counts).toMatchObject({ 'inv.inv_request': 0, 'inv.inv_behavior': 0, 'inv.inv_step': before.counts['inv.inv_step'], 'inv.inv_link': before.counts['inv.inv_link'] });
  expect(counts['inv.inv_request_reduced']).toBeGreaterThan(0);
  expect(await distinct('inv.inv_request_reduced', 'ip_ref')).toBe(ips);
  expect(await fingerprint(a)).toBe(before.fingerprint);

  // 같은 시드라 두 회차의 IP가 같지만, 바꾼 값은 하나도 겹치지 않는다
  const shared = await admin.rows<{ n: string }>(`SELECT count() AS n FROM (SELECT ip_ref FROM inv.inv_request_reduced WHERE event_id = '${a}' INTERSECT SELECT ip_ref FROM inv.inv_request_reduced WHERE event_id = '${b}')`);
  expect(Number(shared[0]!.n)).toBe(0);
  const columns = (await admin.rows<{ name: string }>("SELECT name FROM system.columns WHERE database = 'inv' AND table = 'inv_request_reduced'")).map((c) => c.name);
  for (const gone of ['ip', 'ja4', 'edge_bot_labels']) expect(columns).not.toContain(gone);

  // 다시 돌아도 바뀌는 것이 없다
  expect(await purge()).toMatchObject({ reduced: 0, events: 0, left: 0 });
  expect(await rowCounts(a)).toEqual(counts);
}, 300_000);

test('[ASVS v5.0.0-13.2.2] FX-T27 줄이는 사용자는 줄인 표에만 넣고, 지우거나 원래 표를 고치지 못한다', async () => {
  const denied = /Not enough privileges|ACCESS_DENIED/;
  for (const sql of ["ALTER TABLE inv.inv_request DROP PARTITION 'x'", "INSERT INTO inv.inv_step (event_id) VALUES ('x')", "ALTER TABLE inv.inv_request_reduced DROP PARTITION 'x'"]) await expect(reducerUser.exec(sql), sql).rejects.toThrow(denied);
  await expect(purger.exec('SELECT ip_ref FROM inv.inv_request_reduced')).rejects.toThrow(denied);
}, 60_000);

test('FX-T27 ⑦ 공연일에서 1년이 지나면 다섯 표에 그 회차가 없다', async () => {
  const [eventId] = EVENTS;
  showDates.set(eventId, dateOf(NOW - 367 * DAY));
  expect(await purge()).toMatchObject({ failed: 0, left: 0 });
  expect(Object.values(await rowCounts(eventId))).toEqual([0, 0, 0, 0, 0]);
  expect((await rowCounts(EVENTS[1]))['inv.inv_step']).toBeGreaterThan(0);
}, 120_000);
