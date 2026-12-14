// FX-T11·FX-T14 실제 ClickHouse 시험. F-04-10 inv 표에 F-04-9 생성기 시드를 넣고 해시 사슬·후보를 본다.
// Docker 엔진이 없으면 건너뛰지 않고 실패한다(기존 통합 시험과 같다).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildInvSeed, writeInvSeed } from '../../../apps/forensics/scripts/seed-inv.mjs';
import { forTopology, migrateInv, statementsOf } from '../../inv-ingest/src/migrate.js';
import { ClickHouseReader, ingestProgressAt, loadClusterInput, loadSnapshotTables } from '../src/clickhouse.js';
import { computeClusters } from '../src/cluster.js';
import { buildSnapshot, freezeDecision, verifySnapshot } from '../src/snapshot.js';
import { CH_PASSWORD, CH_USER, startClickHouse, type ClickHouseContainer } from './clickhouse.js';

const EVENT_ID = '11111111-1111-7111-8111-111111111111';
const SALE_START = Date.parse('2026-11-28T09:00:00.000Z');
const SEED_INGESTED = Date.parse('2026-12-01T09:00:00.000Z');
const FROZEN1 = Date.parse('2026-12-01T10:00:00.000Z');
const V2_INGESTED = Date.parse('2026-12-01T10:30:00.000Z');
const FROZEN2 = Date.parse('2026-12-01T11:00:00.000Z');
const TAMPER_INGESTED = Date.parse('2026-12-01T08:59:00.000Z');
const MAX_U64 = 18_446_744_073_709_551_615n;
const rank = (ms: number) => String(MAX_U64 - BigInt(ms));

let ch: ClickHouseContainer;
let reader: ClickHouseReader;
let seed: ReturnType<typeof buildInvSeed>;
let originalV1: ReturnType<typeof buildSnapshot> | null = null;

const insertStep = async (row: Record<string, unknown>) => {
  await ch.query(
    `INSERT INTO inv.inv_step SETTINGS date_time_input_format = 'best_effort' FORMAT JSONEachRow\n` +
      `${JSON.stringify(row)}\n`,
  );
};

const insertLink = async (row: Record<string, unknown>) => {
  await ch.query(
    `INSERT INTO inv.inv_link SETTINGS date_time_input_format = 'best_effort' FORMAT JSONEachRow\n` +
      `${JSON.stringify(row)}\n`,
  );
};

const insertProgress = async (row: Record<string, unknown>) => {
  await ch.query(
    `INSERT INTO inv.inv_ingest_progress SETTINGS date_time_input_format = 'best_effort' FORMAT JSONEachRow\n` +
      `${JSON.stringify(row)}\n`,
  );
};

beforeAll(async () => {
  ch = await startClickHouse();
  await migrateInv((sql) => ch.query(sql), fileURLToPath(new URL('../../../data/clickhouse/inv', import.meta.url)), 'single');
  // 보존 끝(TTL)이 실제 시계에서 지나지 않도록 공연일은 멀리 두고, 판 범위에 맞춰 적재 시각만 고정한다.
  // 공연일을 2026-12-01로 두면 2027-01-30 이후 TTL이 시드 행을 지워 이 시험이 시간에 따라 실패한다.
  seed = buildInvSeed({ eventId: EVENT_ID, performanceDate: '2030-01-01', ingestedAt: new Date(SEED_INGESTED).toISOString() });
  await writeInvSeed(seed, { url: ch.url, user: CH_USER, password: CH_PASSWORD });
  reader = new ClickHouseReader({ baseUrl: ch.url, user: CH_USER, password: CH_PASSWORD });
}, 300_000);

afterAll(() => {
  ch?.stop();
});

test('FX-T14 ⑦ 실제 ClickHouse 시드 행으로 판 해시를 만들고 다시 계산해도 같다', async () => {
  const tables = await loadSnapshotTables(reader, { eventId: EVENT_ID, from: null, to: FROZEN1 });
  expect(tables.inv_step).toHaveLength(seed.steps.length);
  // 시드는 세션이 시간 순으로 엇갈려 같은 request_id를 여러 번 만들 수 있다. 표는 정렬 키로 중복을 지운다
  const distinctRequests = new Set(seed.requests.map((r: Record<string, unknown>) => r.request_id)).size;
  expect(tables.inv_request).toHaveLength(distinctRequests);
  expect(tables.inv_link.length).toBeGreaterThan(0);
  const v1 = buildSnapshot({ eventId: EVENT_ID, version: 1, frozenAt: FROZEN1, prevHash: null, rangeFrom: null, late: false, tables });
  originalV1 = v1;
  expect(v1.rowCounts.inv_step).toBe(seed.steps.length);
  expect(v1.invHash).toMatch(/^[0-9a-f]{64}$/);
  const again = await loadSnapshotTables(reader, { eventId: EVENT_ID, from: null, to: FROZEN1 });
  const v1b = buildSnapshot({ eventId: EVENT_ID, version: 1, frozenAt: FROZEN1, prevHash: null, rangeFrom: null, late: false, tables: again });
  expect(v1b.invHash).toBe(v1.invHash);
  expect(verifySnapshot(v1, again)).toMatchObject({ ok: true, mismatched: [], severity: null });
  // 해시 계산은 적재 시각(ingested_at)을 칸으로 넣고, 저장 전용 ingest_rank는 넣지 않는다
  expect(SEED_INGESTED).toBeLessThan(FROZEN1);
});

test('FX-T14 ⑨ 실제 ClickHouse에서 판 2의 범위·직전 해시가 판 1을 잇는다', async () => {
  const template = seed.steps.find((s: Record<string, unknown>) => s.step === 'ADMIT') as Record<string, unknown>;
  await insertStep({
    ...template,
    source_key: 'v2-new-step',
    ts: new Date(V2_INGESTED).toISOString(),
    ingested_at: new Date(V2_INGESTED).toISOString(),
    ingest_rank: rank(V2_INGESTED),
    step: 'HOLD_TRY',
    account_id: 'v2-account',
    held_at: new Date(V2_INGESTED).toISOString(),
    seat_ids: [],
  });

  const t1 = await loadSnapshotTables(reader, { eventId: EVENT_ID, from: null, to: FROZEN1 });
  const v1 = buildSnapshot({ eventId: EVENT_ID, version: 1, frozenAt: FROZEN1, prevHash: null, rangeFrom: null, late: false, tables: t1 });
  const t2 = await loadSnapshotTables(reader, { eventId: EVENT_ID, from: FROZEN1, to: FROZEN2 });
  expect(t2.inv_step.map((r) => r.source_key)).toEqual(['v2-new-step']);
  const v2 = buildSnapshot({ eventId: EVENT_ID, version: 2, frozenAt: FROZEN2, prevHash: v1.invHash, rangeFrom: FROZEN1, late: false, tables: t2 });
  expect(v2.prevHash).toBe(v1.invHash);
  expect(v2.rangeFrom).toBe(new Date(FROZEN1).toISOString());
  expect(v2.rowCounts.inv_step).toBe(1);
  expect(v2.rowCounts.inv_request).toBe(0);
  expect(v2.invHash).not.toBe(v1.invHash);
  expect(verifySnapshot(v2, t2)).toMatchObject({ ok: true, severity: null });
  // 판 1은 늦게 들어온 판 2 행에 흔들리지 않는다
  const v1Again = buildSnapshot({ eventId: EVENT_ID, version: 1, frozenAt: FROZEN1, prevHash: null, rangeFrom: null, late: false, tables: t1 });
  expect(v1Again.invHash).toBe(v1.invHash);
});

test('FX-T14 ⑧ 실제 ClickHouse 행 하나를 바꾸면 검증이 불일치를 낸다', async () => {
  const template = seed.steps.find((s: Record<string, unknown>) => s.step !== 'SALE' && s.account_id) as Record<string, unknown>;
  await insertStep({
    ...template,
    result: 'TAMPERED',
    ingested_at: new Date(TAMPER_INGESTED).toISOString(),
    ingest_rank: rank(TAMPER_INGESTED),
  });
  const tables = await loadSnapshotTables(reader, { eventId: EVENT_ID, from: null, to: FROZEN1 });
  const v1 = buildSnapshot({ eventId: EVENT_ID, version: 1, frozenAt: FROZEN1, prevHash: null, rangeFrom: null, late: false, tables });
  // 고정해 둔 판 1과 같은 범위를 다시 계산하면 변조된 행 하나 때문에 값이 달라진다
  expect(v1.invHash).not.toBe(originalV1!.invHash);
  const check = verifySnapshot(originalV1!, tables);
  expect(check.ok).toBe(false);
  expect(check.mismatched).toEqual(['inv_step']);
  expect(check.severity).toBe('SEV2');
});

test('FX-T11 ⑧ 실제 ClickHouse 시드에서 9계정 묶음과 대기열 우회 후보가 나온다', async () => {
  // 가족 2계정이 4장을 산 모양을 더한다(§5.5 ③). CONTACT 강한 연결은 있지만 한도 이내라 후보가 아니다
  const template = seed.steps.find((s: Record<string, unknown>) => s.step === 'SALE') as Record<string, unknown>;
  for (const [i, account] of ['plant-acct-family0', 'plant-acct-family1'].entries()) {
    for (let k = 0; k < 2; k += 1) {
      await insertStep({
        ...template,
        source_key: `family-sale-${i}-${k}`,
        ts: new Date(Date.parse('2026-11-28T09:02:00.000Z') + i * 1_000 + k).toISOString(),
        ingested_at: new Date(FROZEN2).toISOString(),
        ingest_rank: rank(FROZEN2),
        account_id: account,
        journey_id: `family-journey-${i}`,
        order_id: '',
        seat_ids: [`family-seat-${i}-${k}`],
      });
    }
  }

  const input = await loadClusterInput(reader, {
    eventId: EVENT_ID,
    frozenAtMs: FROZEN2,
    rangeFromMs: null,
    saleStartMs: SALE_START,
    limitPerPerson: 4,
    snapshotVersion: 1,
    posts: [],
  });
  const out = computeClusters(input);
  const nine = out.clusters.find((c) => c.accounts.includes('plant-acct-pay0'));
  expect(nine).toBeDefined();
  expect(nine!.accounts).toHaveLength(9);
  expect(nine!.purchaseCount).toBe(27);
  expect(nine!.limitPerPerson).toBe(4);
  expect(nine!.sharedAttributes).toContain('PAYMENT_METHOD');
  expect(nine!.scoreBand).toBe('HIGH');
  expect(nine!.candidate).toBe(true);

  const bypass = out.clusters.find((c) => c.accounts.includes('plant-acct-bypass'));
  expect(bypass).toBeDefined();
  expect(bypass!.accounts).toEqual(['plant-acct-bypass']);
  expect(bypass!.signals).toContain('BYPASS_TRACE');
  expect(bypass!.candidate).toBe(true);

  const family = out.clusters.find((c) => c.accounts.includes('plant-acct-family0'));
  expect(family).toBeDefined();
  expect(family!.accounts).toEqual(['plant-acct-family0', 'plant-acct-family1']);
  expect(family!.purchaseCount).toBe(4);
  expect(family!.candidate).toBe(false);

  expect(out.clusters.some((c) => c.accounts.some((a) => a.startsWith('plant-acct-mobile')))).toBe(false);
  expect(out.clusters.some((c) => c.accounts.some((a) => a.startsWith('plant-acct-beh')))).toBe(false);
  expect(out.clusters.some((c) => c.accounts.includes('plant-acct-weak0') && c.accounts.includes('plant-acct-weak1'))).toBe(false);

  const again = computeClusters(input);
  expect(again.resultFingerprint).toBe(out.resultFingerprint);
});

test('FX-T11 ⑩ 실제 ClickHouse의 적재 모양에서도 결제 수단 묶음과 우회 후보가 나온다', async () => {
  // inv-ingest는 QUEUE_ENTER·ADMIT·HOLD_TRY·PAY_TRY의 계정 칸을 비운다. 시드처럼 계정을 직접 채우지 않은 행으로
  // 읽는 쪽(loadClusterInput)이 여정·주문으로 이어 후보를 만드는지 본다.
  const accounts = ['shape-r0', 'shape-r1', 'shape-r2'];
  const ingested = new Date(FROZEN2).toISOString();
  const retain = '2030-01-31T00:00:00.000Z';
  const base = {
    event_id: EVENT_ID,
    ts: ingested,
    ingested_at: ingested,
    retain_until: retain,
    ingest_rank: rank(FROZEN2),
    pid: '',
    account_id: '',
    queue_entry_id: '',
    purchase_session_id: '',
    order_id: '',
    ticket_id: '',
    seat_ids: [],
    held_at: '',
    result: '',
    verify_route: '',
    payment_method_ref: '',
    card_bin: '',
    ref_missing: 0,
  };
  const linkRow = (kind: string, value: string, account: string, journey: string) => ({
    event_id: EVENT_ID,
    kind,
    value,
    account_id: account,
    pid: '',
    journey_id: journey,
    source: 'trade.orders',
    first_seen_at: ingested,
    last_seen_at: ingested,
    ingested_at: ingested,
    retain_until: retain,
    ingest_rank: rank(FROZEN2),
  });
  for (const [i, account] of accounts.entries()) {
    const journey = `shape-journey-${i}`;
    const order = `shape-order-${i}`;
    const at = (n: number) => new Date(Date.parse('2026-11-28T09:03:00.000Z') + i * 10_000 + n).toISOString();
    await insertLink(linkRow('ACCOUNT', account, account, journey));
    await insertStep({ ...base, source_key: `shape-${i}-queue`, ts: at(0), journey_id: journey, step: 'QUEUE_ENTER' });
    await insertStep({ ...base, source_key: `shape-${i}-admit`, ts: at(1), journey_id: journey, step: 'ADMIT', queue_entry_id: `shape-q-${i}` });
    await insertStep({ ...base, source_key: `shape-${i}-hold`, ts: at(2), journey_id: journey, step: 'HOLD_TRY', seat_ids: [`shape-hold-${i}`] });
    await insertStep({ ...base, source_key: `shape-${i}-order`, ts: at(3), journey_id: journey, order_id: order, step: 'ORDER', account_id: account });
    await insertStep({ ...base, source_key: `shape-${i}-pay`, ts: at(4), order_id: order, step: 'PAY_TRY', payment_method_ref: 'k1.pay-real-shape' });
    await insertStep({ ...base, source_key: `shape-${i}-sale`, ts: at(5), order_id: order, step: 'SALE', seat_ids: [`shape-seat-${i}-a`, `shape-seat-${i}-b`] });
  }
  await insertLink(linkRow('ACCOUNT', 'shape-bypass', 'shape-bypass', 'shape-journey-bypass'));
  await insertStep({ ...base, source_key: 'shape-bypass-hold', ts: new Date(Date.parse('2026-11-28T09:04:00.000Z')).toISOString(), journey_id: 'shape-journey-bypass', step: 'HOLD_TRY' });

  const input = await loadClusterInput(reader, {
    eventId: EVENT_ID,
    frozenAtMs: FROZEN2,
    rangeFromMs: null,
    saleStartMs: SALE_START,
    limitPerPerson: 4,
    snapshotVersion: 1,
    posts: [],
  });
  expect(input.steps.find((s) => s.step === 'QUEUE_ENTER' && s.journeyId === 'shape-journey-0')!.accountId).toBe('shape-r0');
  expect(input.links.some((l) => l.kind === 'PAYMENT_METHOD' && l.value === 'k1.pay-real-shape' && l.accountId === 'shape-r0')).toBe(true);

  const out = computeClusters(input);
  const shape = out.clusters.find((c) => c.accounts.includes('shape-r0'));
  expect(shape).toBeDefined();
  expect(shape!.accounts).toEqual(accounts);
  expect(shape!.purchaseCount).toBe(6);
  expect(shape!.sharedAttributes).toEqual(['PAYMENT_METHOD']);
  expect(shape!.candidate).toBe(true);
  const bypass = out.clusters.find((c) => c.accounts.includes('shape-bypass'));
  expect(bypass).toBeDefined();
  expect(bypass!.accounts).toEqual(['shape-bypass']);
  expect(bypass!.signals).toEqual(['BYPASS_TRACE']);
  expect(bypass!.candidate).toBe(true);

  const again = await loadClusterInput(reader, {
    eventId: EVENT_ID,
    frozenAtMs: FROZEN2,
    rangeFromMs: null,
    saleStartMs: SALE_START,
    limitPerPerson: 4,
    snapshotVersion: 1,
    posts: [],
  });
  expect(computeClusters(again).resultFingerprint).toBe(out.resultFingerprint);
}, 120_000);

test('FX-T11 ⑭ 실제 ClickHouse에서 늦게 적재된 더 이른 사건이 first_seen_at을 당긴다', async () => {
  const value = 'k1.agg-device';
  const journey = 'agg-journey';
  const linkRow = (o: { firstSeen: number; lastSeen: number; ingested: number }) => ({
    event_id: EVENT_ID,
    kind: 'DEVICE',
    value,
    account_id: 'agg-account',
    pid: '',
    journey_id: journey,
    source: 'identity',
    first_seen_at: new Date(o.firstSeen).toISOString(),
    last_seen_at: new Date(o.lastSeen).toISOString(),
    ingested_at: new Date(o.ingested).toISOString(),
    retain_until: '2030-01-31T00:00:00.000Z',
    ingest_rank: rank(o.ingested),
  });
  await insertLink(linkRow({ firstSeen: FROZEN2, lastSeen: FROZEN2, ingested: FROZEN2 }));

  const v1 = await loadClusterInput(reader, {
    eventId: EVENT_ID,
    frozenAtMs: FROZEN2,
    rangeFromMs: null,
    saleStartMs: SALE_START,
    limitPerPerson: 4,
    snapshotVersion: 1,
  });
  const before = v1.links.find((l) => l.value === value)!;
  expect([before.firstSeenAt, before.lastSeenAt]).toEqual([FROZEN2, FROZEN2]);

  // 판 1을 고정한 뒤 더 이른 사건이 늦게 적재된다. ReplacingMergeTree는 가장 이른 적재 행(11:00)만 남기지만,
  // 읽기는 키의 모든 사건을 모아 first_seen_at을 09:00으로 당긴다. 판 1은 흔들리지 않는다.
  const earlier = Date.parse('2026-12-01T09:00:00.000Z');
  await insertLink(linkRow({ firstSeen: earlier, lastSeen: FROZEN2, ingested: FROZEN2 + 3_600_000 }));

  const v1Again = await loadClusterInput(reader, {
    eventId: EVENT_ID,
    frozenAtMs: FROZEN2,
    rangeFromMs: null,
    saleStartMs: SALE_START,
    limitPerPerson: 4,
    snapshotVersion: 1,
  });
  expect(v1Again.links.find((l) => l.value === value)!.firstSeenAt).toBe(FROZEN2);

  // 판 2는 실제 range_from(판 1 고정 시각)을 넘긴다. 키의 가장 이른 적재 행이 판 1에 있었어도,
  // 그 판 뒤에 늦게 적재된 더 이른 사건이 있으면(max(ingested_at) > range_from) 이번 판에 들어와야 한다.
  const v2 = await loadClusterInput(reader, {
    eventId: EVENT_ID,
    frozenAtMs: FROZEN2 + 3_600_000,
    rangeFromMs: FROZEN2,
    saleStartMs: SALE_START,
    limitPerPerson: 4,
    snapshotVersion: 2,
  });
  const after = v2.links.find((l) => l.value === value)!;
  expect([after.firstSeenAt, after.lastSeenAt]).toEqual([earlier, FROZEN2]);
  // 표 해시는 정본 §6.7.2대로 FINAL(가장 이른 적재 행)을 읽는다. 읽기 집계와 저장 행은 다르다.
  const tables = await loadSnapshotTables(reader, { eventId: EVENT_ID, from: null, to: FROZEN2 + 3_600_000 });
  expect(Number(tables.inv_link.find((r) => r.value === value)!.first_seen_at)).toBe(FROZEN2);
});

test('FX-T11 ⑮ 실제 ClickHouse에서 판 범위는 range_from < ingested_at <= frozen_at이다', async () => {
  const stepRow = (key: string, ingested: number) => ({
    event_id: EVENT_ID,
    source_key: key,
    ts: new Date(ingested).toISOString(),
    ingested_at: new Date(ingested).toISOString(),
    journey_id: '',
    step: 'HOLD_TRY',
    pid: '',
    account_id: 'range-account',
    queue_entry_id: '',
    purchase_session_id: '',
    order_id: '',
    ticket_id: '',
    seat_ids: [],
    held_at: '',
    result: '',
    verify_route: '',
    payment_method_ref: '',
    card_bin: '',
    ref_missing: 0,
    retain_until: '2030-01-31T00:00:00.000Z',
    ingest_rank: rank(ingested),
  });
  const atFrom = FROZEN2;
  const inside = FROZEN2 + 1;
  const atFrozen = FROZEN2 + 86_400_000;
  await insertStep(stepRow('range-at-from', atFrom));
  await insertStep(stepRow('range-inside', inside));
  await insertStep(stepRow('range-at-frozen', atFrozen));
  await insertStep(stepRow('range-after-frozen', atFrozen + 1));

  const load = (frozenAtMs: number, rangeFromMs: number | null) =>
    loadClusterInput(reader, { eventId: EVENT_ID, frozenAtMs, rangeFromMs, saleStartMs: SALE_START, limitPerPerson: 4, snapshotVersion: 2 });
  const keys = async (frozenAtMs: number, rangeFromMs: number | null) =>
    (await load(frozenAtMs, rangeFromMs)).steps.filter((s) => s.sourceKey?.startsWith('range-')).map((s) => s.sourceKey);

  // 판 1: 적재 시각 <= 고정 시각. range_from 경계 행도 든다
  expect(await keys(FROZEN2, null)).toContain('range-at-from');
  expect(await keys(FROZEN2, null)).not.toContain('range-inside');
  // 판 2: range_from(같은 시각)은 빼고, 1ms 뒤와 고정 시각은 넣는다
  expect(await keys(atFrozen, atFrom)).toEqual(['range-inside', 'range-at-frozen']);
  expect(await keys(atFrozen, atFrom)).not.toContain('range-after-frozen');
}, 120_000);

test('FX-T11 ⑯ 기존 inv_ingest_progress에 event_id와 정렬 키를 더한다', async () => {
  await ch.query('RENAME TABLE inv.inv_ingest_progress TO inv.inv_ingest_progress_keep');
  try {
    await ch.query(
      'CREATE TABLE inv.inv_ingest_progress (topic String, partition UInt32, offset UInt64, ingested_at DateTime64(3)) ENGINE = ReplacingMergeTree ORDER BY (topic, partition)',
    );
    await ch.query(
      "INSERT INTO inv.inv_ingest_progress VALUES ('trade.orders', 0, 1, toDateTime64('2026-12-01 09:00:00', 3))",
    );
    const sql = readFileSync(new URL('../../../data/clickhouse/inv/0003_inv_ingest_progress_event_id.sql', import.meta.url), 'utf8');
    for (const stmt of statementsOf(sql).map((s) => forTopology(s, 'single'))) await ch.query(stmt);
    // 기존 행은 빈 event_id로 읽히고, 새 행은 event_id를 넣을 수 있다.
    const oldRows = await ch.rows<{ event_id: string }>('SELECT event_id FROM inv.inv_ingest_progress');
    expect(oldRows[0]?.event_id).toBe('');
    await ch.query(
      "INSERT INTO inv.inv_ingest_progress (topic, partition, offset, ingested_at, event_id) VALUES ('trade.orders', 0, 2, toDateTime64('2026-12-01 10:00:00', 3), 'e-1')",
    );
    const rows = await ch.rows<{ event_id: string }>('SELECT event_id FROM inv.inv_ingest_progress ORDER BY offset');
    expect(rows.map((r) => r.event_id)).toEqual(['', 'e-1']);
    const ddl = await ch.rows<{ create_table_query: string }>("SELECT create_table_query FROM system.tables WHERE database = 'inv' AND name = 'inv_ingest_progress'");
    expect(ddl[0]?.create_table_query).toContain('event_id');
  } finally {
    await ch.query('DROP TABLE IF EXISTS inv.inv_ingest_progress');
    await ch.query('RENAME TABLE inv.inv_ingest_progress_keep TO inv.inv_ingest_progress');
  }
});

// 적재 진행(docs/features/forensic-replay.md §6.7.2 '기다리기', ADR-0464 결정 3·4·5).
// 시각은 실제 시계에서 만든다. 진행 표의 TTL(ingested_at + 30일)이 시험 행을 지우지 않고, 어제의 정해진 시각이라 날짜 파티션도 갈리지 않는다.
// 파티션 전체 행은 회차끼리 나눠 쓰므로 시험마다 파티션 번호를 다르게 쓴다.
const MIN = 60_000;
const OPEN_AT = Math.floor(Date.now() / 86_400_000) * 86_400_000 - 86_400_000 + 10 * 3_600_000;
const progressRow = (topic: string, partition: number, eventId: string, ingestedAt: number, readTo: number, offset = 1) => ({
  topic,
  partition,
  event_id: eventId,
  offset: String(offset),
  ingested_at: new Date(ingestedAt).toISOString(),
  read_to: new Date(readTo).toISOString(),
});

test('FX-T14 ⑩ 적재 진행은 회차의 파티션마다 읽은 데까지로 재고 가장 뒤진 것을 따른다', async () => {
  const mine = 'a0000000-0000-7000-8000-000000000010';
  const other = 'b0000000-0000-7000-8000-000000000010';
  const behind = OPEN_AT + 20 * MIN;
  const ahead = OPEN_AT + 70 * MIN;
  const wrote = OPEN_AT + 80 * MIN;
  // 같은 토픽의 두 파티션 가운데 11이 뒤졌다. 두 파티션 모두 그 회차의 마지막 기록보다 더 읽었다(회차 행 < 파티션 전체 행)
  await insertProgress(progressRow('trade.orders', 10, mine, wrote, OPEN_AT + 5 * MIN));
  await insertProgress(progressRow('trade.orders', 10, '', wrote, ahead));
  await insertProgress(progressRow('trade.orders', 11, mine, wrote, OPEN_AT + 6 * MIN));
  await insertProgress(progressRow('trade.orders', 11, '', wrote, behind));
  await insertProgress(progressRow('trade.tickets', 10, mine, wrote, OPEN_AT + 7 * MIN));
  await insertProgress(progressRow('trade.tickets', 10, '', wrote, ahead + MIN));
  // 다른 회차만 있는 파티션은 훨씬 뒤졌어도 세지 않는다
  await insertProgress(progressRow('trade.tickets', 11, other, wrote, OPEN_AT + MIN));
  await insertProgress(progressRow('trade.tickets', 11, '', wrote, OPEN_AT + 2 * MIN));

  expect(await ingestProgressAt(reader, { eventId: mine })).toBe(behind);
  expect(await ingestProgressAt(reader, { eventId: mine, topics: ['trade.tickets'] })).toBe(ahead + MIN);
  expect(await ingestProgressAt(reader, { eventId: other })).toBe(OPEN_AT + 2 * MIN);
  expect(await ingestProgressAt(reader, { eventId: 'no-such-event' })).toBe(0);
});

test('FX-T14 ⑪ 밀린 작업자가 옛 기록을 지금 실어도 고정하지 않는다', async () => {
  // 온세일 구간은 T+60분까지, 고정 기준은 T+65분, 더 기다리는 끝은 T+95분이다
  const windowEndsAt = OPEN_AT + 60 * MIN;
  const wrote = OPEN_AT + 66 * MIN;
  const cases = { lagging: OPEN_AT + 10 * MIN, reached: OPEN_AT + 65 * MIN, short: OPEN_AT + 65 * MIN - 1 };
  const decide: Record<string, (now: number) => ReturnType<typeof freezeDecision>> = {};
  for (const [i, [name, readTo]] of Object.entries(cases).entries()) {
    const eventId = `c0000000-0000-7000-8000-00000000002${i}`;
    await insertProgress(progressRow('trade.orders', 20 + i, eventId, wrote, readTo));
    await insertProgress(progressRow('trade.orders', 20 + i, '', wrote, readTo));
    const at = await ingestProgressAt(reader, { eventId });
    decide[name] = (now) => freezeDecision({ windowEndsAt, now, ingestProgressAt: at });
  }
  expect(decide.lagging!(wrote)).toEqual({ action: 'wait', late: false });
  expect(decide.reached!(wrote)).toEqual({ action: 'freeze', late: false });
  expect(decide.short!(wrote)).toEqual({ action: 'wait', late: false });
  // 30분을 더 기다려도 모자라면 늦음으로 고정한다
  expect(decide.lagging!(OPEN_AT + 95 * MIN - 1)).toEqual({ action: 'wait', late: false });
  expect(decide.lagging!(OPEN_AT + 95 * MIN)).toEqual({ action: 'freeze', late: true });
});

test('FX-T14 ⑫ 병합 전과 뒤, 이전 전 행이 섞여도 진행이 같다', async () => {
  const mixed = 'd0000000-0000-7000-8000-000000000030';
  const oldOnly = 'd0000000-0000-7000-8000-000000000031';
  const both = 'd0000000-0000-7000-8000-000000000032';
  /** 이전 전 행: 판 값은 옛 식(2^64 - 1 - 적재 시각)으로 이미 적혀 있고 read_to를 모른다 */
  const oldRow = (partition: number, eventId: string, at: number) => ({ topic: 'trade.orders', partition, event_id: eventId, offset: '1', ingested_at: new Date(at).toISOString(), ingest_rank: rank(at) });
  const stored = async () =>
    Number((await ch.rows<{ c: string }>(`SELECT count() c FROM inv.inv_ingest_progress WHERE topic = 'trade.orders' AND partition IN (30, 31)`))[0]!.c);
  const readAll = async () => [await ingestProgressAt(reader, { eventId: mixed }), await ingestProgressAt(reader, { eventId: oldOnly }), await ingestProgressAt(reader, { eventId: both })];
  const latest = OPEN_AT + 50 * MIN;
  await ch.query('SYSTEM STOP MERGES inv.inv_ingest_progress');
  try {
    // 30번: 옛 행 하나와 새 행 둘(회차 행과 파티션 전체 행 모두). 31번: 옛 행만
    for (const eventId of ['', mixed, both]) {
      await insertProgress(oldRow(30, eventId, OPEN_AT + 10 * MIN));
      await insertProgress(progressRow('trade.orders', 30, eventId, OPEN_AT + 30 * MIN, OPEN_AT + 25 * MIN, 2));
      await insertProgress(progressRow('trade.orders', 30, eventId, OPEN_AT + 55 * MIN, latest, 3));
    }
    for (const eventId of ['', oldOnly, both]) await insertProgress(oldRow(31, eventId, OPEN_AT + 60 * MIN));
    expect(await stored()).toBe(12);
    // 옛 행만 있는 파티션은 어디까지 읽었는지 몰라 0이고, 그 파티션이 낀 회차도 기다린다
    expect(await readAll()).toEqual([latest, 0, 0]);
  } finally {
    await ch.query('SYSTEM START MERGES inv.inv_ingest_progress');
  }
  await ch.query('OPTIMIZE TABLE inv.inv_ingest_progress FINAL');
  expect(await stored()).toBe(6);
  expect(await readAll()).toEqual([latest, 0, 0]);
});
