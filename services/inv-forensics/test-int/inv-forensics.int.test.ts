// FX-T11·FX-T14 실제 ClickHouse 시험. F-04-10 inv 표에 F-04-9 생성기 시드를 넣고 해시 사슬·후보를 본다.
// Docker 엔진이 없으면 건너뛰지 않고 실패한다(기존 통합 시험과 같다).
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildInvSeed, writeInvSeed } from '../../../apps/forensics/scripts/seed-inv.mjs';
import { migrateInv } from '../../inv-ingest/src/migrate.js';
import { ClickHouseReader, loadClusterInput, loadSnapshotTables } from '../src/clickhouse.js';
import { computeClusters } from '../src/cluster.js';
import { buildSnapshot, verifySnapshot } from '../src/snapshot.js';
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
    saleStartMs: SALE_START,
    limitPerPerson: 4,
    snapshotVersion: 1,
    posts: [],
  });
  expect(computeClusters(again).resultFingerprint).toBe(out.resultFingerprint);
}, 120_000);
