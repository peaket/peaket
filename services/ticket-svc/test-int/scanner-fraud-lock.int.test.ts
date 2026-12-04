// O-T43 잠금 걸린 티켓의 정상 입장 — ticket-svc 몫 실제 PostgreSQL 통합 시험(F-05-11-t1, GAT-050 T1).
// 정본: docs/features/offline-gate.md §9 O-T43, transfer-refund.md §4.1(잠금은 양도만 막고 입장은 막지 않는다).
// 입장 시작 전에 소명 요청으로 잠근 세 표(결제자 보유 둘, 받은 사람 보유 하나)를 두고, ops-svc 풀기 없이 입장 시작을 넘겨
// 스캔 판정·회차 목록·변경분·ENTRY_SCANNED를 잠금 없는 표와 견준다. 조사 적재(ENTRY_SCAN)는 inv-ingest, 지연 비교는 GAT-050 T2 몫이다.
import { createDatabase, ensureOutboxPartitions, fakeClock, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { DrizzleScannerGateStore } from '../src/modules/scanner/adapters/db/drizzle-scanner-gate-store.js';
import { DrizzleDeviceKeyStore } from '../src/modules/ticket/adapters/db/drizzle-device-key-store.js';
import { DrizzleFanTicketReads } from '../src/modules/ticket/adapters/db/drizzle-fan-ticket-reads.js';
import { DrizzleTicketStore } from '../src/modules/ticket/adapters/db/drizzle-ticket-store.js';
import { DrizzleTransferStore } from '../src/modules/ticket/adapters/db/drizzle-transfer-store.js';
import { TicketService } from '../src/modules/ticket/application/ticket-service.js';
import type { TransferEventCodec } from '../src/modules/ticket/index.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

const NOW = Date.parse('2026-12-05T01:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const PAYER = '0190f3a1-7c2e-7a00-8000-000000000431';
const FRIEND = '0190f3a1-7c2e-7a00-8000-000000000432';
const PLAIN = '0190f3a1-7c2e-7a00-8000-000000000433';
const SESSION = '0190f3a1-7c2e-7a00-8000-000000000434';
const STARTS_AT = NOW + 72 * HOUR;
/** 잠금 기한(소명 요청 + 14일)은 입장 시작보다 뒤라, 입장 시작만으로 잠금이 무효가 되는 경우를 본다 */
const LOCK_EXPIRES_AT = NOW + 14 * DAY;
const AFTER_START = STARTS_AT + 10 * 60 * 1000;
const jsonCodec: TransferEventCodec = { encode: (message) => Buffer.from(JSON.stringify(message)) };
/** 잠금·사건을 가리키는 칸 이름(fraudLockCaseId, transferLocked, caseId, 소명·조사·의심 류, 시험 리뷰 TR-03). clock은 잠금이 아니다 */
const LOCK_KEY = /fraud|(?<!c)lock|case|appeal|investigation|suspect/i;

let pg: PostgresContainer;
let database: Database;
let gate: DrizzleScannerGateStore;
let deviceKeys: DrizzleDeviceKeyStore;
let transfers: DrizzleTransferStore;
let service: TicketService;
let keySeq = 0;

interface Fixture {
  eventId: string;
  caseId: string;
  /** 잠긴 세 표: 결제자 보유 둘 + 받은 사람 보유 하나 */
  locked: [string, string, string];
  /** 같은 회차, 잠금 없는 결제자의 표 */
  plain: string;
}

const nextKeyId = (): Uint8Array => {
  keySeq += 1;
  const b = new Uint8Array(8);
  new DataView(b.buffer).setUint32(4, keySeq);
  b[0] = 0x43;
  return b;
};

const registerKey = async (ticketId: string, accountId: string, reason: 'ISSUE' | 'TRANSFER'): Promise<void> => {
  const out = await deviceKeys.register({ ticketId, accountId, keyId: nextKeyId(), publicKey: new Uint8Array(33).fill(2), reason, nowMs: NOW, reauthVerified: false });
  expect(out.kind).toBe('REGISTERED');
};

/** 입장 시작 전(NOW)에 소명 요청으로 결제자 계정을 잠근 회차 하나를 만든다 */
async function lockedEvent(): Promise<Fixture> {
  const eventId = randomUUID();
  const issued = await service.issue({ orderId: randomUUID(), eventId, payerAccountId: PAYER, seatIds: [randomUUID(), randomUUID(), randomUUID()], issueGeneration: 0, eventStartsAtMs: STARTS_AT });
  const [a, b, c] = issued.tickets.map((t) => t.ticketId) as [string, string, string];
  const [plain] = (await service.issue({ orderId: randomUUID(), eventId, payerAccountId: PLAIN, seatIds: [randomUUID()], issueGeneration: 0, eventStartsAtMs: STARTS_AT })).tickets.map((t) => t.ticketId);
  for (const id of [a, b, c]) await registerKey(id, PAYER, 'ISSUE');
  await registerKey(plain!, PLAIN, 'ISSUE');
  // 셋째 표는 받은 사람에게 넘긴다(보낸 사람 키는 폐기되고 받은 사람이 새 키를 올린다)
  const offerId = randomUUID();
  expect((await transfers.createOffer({ offerId, ticketId: c, fromAccountId: PAYER, toAccountId: FRIEND, status: 'OFFERED', expiresAtMs: NOW + 48 * HOUR, createdAtMs: NOW }, NOW)).kind).toBe('CREATED');
  expect((await transfers.accept({ offerId, accountId: FRIEND, nowMs: NOW })).kind).toBe('OK');
  await registerKey(c, FRIEND, 'TRANSFER');

  const caseId = randomUUID();
  const out = await transfers.setTransferLock({ caseId, version: 1, locked: true, eventId, accountIds: [PAYER], expiresAtMs: LOCK_EXPIRES_AT, nowMs: NOW });
  expect(out.map((o) => o.result)).toEqual(['LOCKED', 'LOCKED', 'LOCKED']);
  const rows = await database.pool.query('select id, fraud_lock_case_id from ticket where event_id = $1 order by id', [eventId]);
  expect(Object.fromEntries(rows.rows.map((r) => [r.id, r.fraud_lock_case_id]))).toEqual({ [a]: caseId, [b]: caseId, [c]: caseId, [plain!]: null });
  return { eventId, caseId, locked: [a, b, c], plain: plain! };
}

const scanOf = (eventId: string, ticketId: string, deviceSeq: number) => ({
  id: randomUUID(),
  eventId,
  ticketId,
  scannerSessionId: SESSION,
  direction: 'IN' as const,
  method: 'QR' as const,
  result: 'PASS' as const,
  scannedAtDevice: new Date(AFTER_START - 1_000).toISOString(),
  knownSeq: 0,
  deviceSeq,
});

/** 입장 시작 뒤 온라인 스캐너가 네 표를 한 번씩 올린다(ops-svc 풀기 없음) */
async function scanAll(f: Fixture) {
  const ids = [...f.locked, f.plain];
  const scans = ids.map((id, i) => scanOf(f.eventId, id, i + 1));
  const result = await gate.acceptScans({ eventId: f.eventId, deviceId: randomUUID(), sessionId: SESSION, scans, nowMs: AFTER_START });
  expect(result.acceptedIds).toEqual(scans.map((s) => s.id));
  return result;
}

/** 객체 안의 모든 칸 이름(배열·중첩 포함) */
function keysOf(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) for (const v of value) keysOf(v, into);
  else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      into.add(k);
      keysOf(v, into);
    }
  }
  return into;
}

/** 잠금 칸 이름과 사건 ID 값이 둘 다 0건인지 본다 */
function expectNoLockTrace(label: string, value: unknown, caseId: string): void {
  expect([...keysOf(value)].filter((k) => LOCK_KEY.test(k)), `${label}의 잠금 칸`).toEqual([]);
  expect(JSON.stringify(value).includes(caseId), `${label}의 사건 ID`).toBe(false);
}

async function outboxOf(eventId: string): Promise<Record<string, unknown>[]> {
  const rows = (await database.pool.query<{ payload: Buffer }>("select payload from outbox where msg_key = $1 and topic = 'trade.tickets' order by seq", [eventId])).rows;
  return rows.map((r) => JSON.parse(r.payload.toString()) as Record<string, unknown>);
}

beforeAll(async () => {
  pg = await startPostgres();
  database = createDatabase({ url: pg.url, applicationName: 'ticket-svc-scanner-fraud-lock-int', max: 8 });
  await migrateTicket(pg.url);
  const clock = fakeClock({ now: NOW });
  await ensureOutboxPartitions(database, clock, { daysAhead: 3 });
  gate = new DrizzleScannerGateStore(database, { outboxCodec: jsonCodec, clock });
  deviceKeys = new DrizzleDeviceKeyStore({ database, changes: gate });
  const tickets = new DrizzleTicketStore({ database, changes: gate, deviceKeys });
  transfers = new DrizzleTransferStore({ database, deviceKeys });
  service = new TicketService({ store: tickets, clock });
}, 180_000);

afterAll(async () => {
  await database?.close().catch(() => {});
  pg?.stop();
});

describe('O-T43 잠금 걸린 티켓의 정상 입장(ticket-svc 몫)', () => {
  test('O-T43 잠긴 세 표(결제자 둘·받은 사람 하나)가 회차 목록·변경분에 잠금 칸·사건 ID 없이 실린다', async () => {
    const f = await lockedEvent();
    const ids = [...f.locked, f.plain].sort();

    // 잠금이 유효한 입장 시작 전 목록·변경분
    const pkgBefore = await gate.package({ eventId: f.eventId, nowMs: NOW + HOUR });
    expect(pkgBefore.tickets.map((t) => t.ticketId).sort()).toEqual(ids);
    // 잠긴 표의 목록 항목은 잠금 없는 표와 칸 집합이 같다
    const entryKeys = (id: string) => Object.keys(pkgBefore.tickets.find((t) => t.ticketId === id)!).sort();
    for (const id of f.locked) expect(entryKeys(id)).toEqual(entryKeys(f.plain));
    // 셋째 표의 보낸 사람 키는 폐기 목록에, 나머지 네 키는 유효 키로 실린다(목록이 비어 단언이 헛돌지 않게)
    expect(pkgBefore.tickets.every((t) => t.keys.length === 1)).toBe(true);
    expect(pkgBefore.revokedKeyIds).toHaveLength(1);
    expectNoLockTrace('입장 시작 전 회차 목록', pkgBefore, f.caseId);
    const changesBefore = await gate.changes({ eventId: f.eventId, after: 0, limit: 500, nowMs: NOW + HOUR });
    expect(changesBefore.hasMore).toBe(false);
    for (const id of f.locked) expect(changesBefore.changes.some((c) => c.payload['ticketId'] === id), `변경분에 ${id}가 없다`).toBe(true);
    expectNoLockTrace('입장 시작 전 변경분', changesBefore, f.caseId);

    // 입장 시작 뒤 스캔까지 한 다음의 목록·변경분(SCAN_STATE 포함)
    await scanAll(f);
    const pkgAfter = await gate.package({ eventId: f.eventId, nowMs: AFTER_START });
    expect(pkgAfter.tickets.filter((t) => t.scanState?.lastDirection === 'IN').map((t) => t.ticketId).sort()).toEqual(ids);
    expectNoLockTrace('입장 뒤 회차 목록', pkgAfter, f.caseId);
    const changesAfter = await gate.changes({ eventId: f.eventId, after: 0, limit: 500, nowMs: AFTER_START });
    expect(changesAfter.changes.filter((c) => c.kind === 'SCAN_STATE')).toHaveLength(4);
    expectNoLockTrace('입장 뒤 변경분', changesAfter, f.caseId);
  });

  test('O-T43 입장 시작 뒤 온라인 스캔에서 잠긴 세 표가 잠금 없는 표와 같은 판정 사유로 통과하고 transferLocked가 거짓이다', async () => {
    const f = await lockedEvent();
    const result = await scanAll(f);
    expect(result.flags).toEqual([]);
    const rows = (await database.pool.query('select ticket_id, result, reason from scan_event where event_id = $1', [f.eventId])).rows as { ticket_id: string; result: string; reason: string | null }[];
    const verdict = Object.fromEntries(rows.map((r) => [r.ticket_id, { result: r.result, reason: r.reason }]));
    expect(verdict[f.plain]).toEqual({ result: 'PASS', reason: null });
    for (const id of f.locked) expect(verdict[id], `잠긴 표 ${id}`).toEqual(verdict[f.plain]);

    // ops-svc 풀기 없이 입장 시작이 지났다: DB 경로 잠금 판정은 거짓이고, ticket-svc 자체 정비가 표의 사건 표시를 지운다
    for (const id of f.locked) expect(await transfers.lockActive(id, AFTER_START)).toBe(false);
    await transfers.expireFraudLocks(AFTER_START);
    const page = await new DrizzleFanTicketReads(database).listTickets([PAYER, FRIEND], { after: null, limit: 1000 });
    const fan = Object.fromEntries(page.items.filter((t) => f.locked.includes(t.ticketId)).map((t) => [t.ticketId, t.transferLocked]));
    expect(fan).toEqual({ [f.locked[0]]: false, [f.locked[1]]: false, [f.locked[2]]: false });
  });

  test('O-T43 잠긴 표의 ENTRY_SCANNED는 잠금 없는 표와 칸 집합이 같고 사건 ID가 없다', async () => {
    const f = await lockedEvent();
    await scanAll(f);
    const bodies = (await outboxOf(f.eventId)).filter((b) => b['type'] === 'ENTRY_SCANNED');
    expect(bodies).toHaveLength(4);
    const byTicket = new Map(bodies.map((b) => [b['ticketId'] as string, b]));
    const plain = byTicket.get(f.plain)!;
    expect(plain).toMatchObject({ scanResult: 'PASS', reason: null, direction: 'IN' });
    const plainKeys = Object.keys(plain).sort();
    for (const id of f.locked) {
      const body = byTicket.get(id);
      expect(body, `잠긴 표 ${id}의 ENTRY_SCANNED`).toMatchObject({ ticketId: id, scanResult: 'PASS', reason: null, direction: 'IN' });
      expect(Object.keys(body!).sort()).toEqual(plainKeys);
      expectNoLockTrace(`ENTRY_SCANNED ${id}`, body, f.caseId);
    }
  });
});
