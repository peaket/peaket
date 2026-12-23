// FIX-entry-freeze-2026-12-24(GAT-060·GAT-050) 소유권 동결이 공연 시작이 아니라 입장 시작부터 걸리는가. 실제 PostgreSQL 18과 Drizzle 저장소를 쓴다.
// 정본: docs/features/offline-gate.md §5·O-T22, docs/features/transfer-refund.md §3.1·§4.1·§5, ADR-0051 결정 10, ADR-0541.
// 문이 열린 뒤 공연 시작 전에 '들어간 뒤 돌려주기'가 되면 한 장으로 두 명이 들어가고 이상 표시도 남지 않는다.
import 'reflect-metadata';
import { createDatabase, ensureOutboxPartitions, fakeClock, type Database } from '@peaket/platform';
import { exportJWK, generateKeyPair } from 'jose';
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runMigrations } from '@peaket/platform/migrations';
import pgDriver from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { DrizzleScannerGateStore } from '../src/modules/scanner/adapters/db/drizzle-scanner-gate-store.js';
import { DrizzleAccountMergeReads } from '../src/modules/ticket/adapters/db/drizzle-account-merge-reads.js';
import { DrizzleDeviceKeyStore } from '../src/modules/ticket/adapters/db/drizzle-device-key-store.js';
import { DrizzleTicketStore } from '../src/modules/ticket/adapters/db/drizzle-ticket-store.js';
import { DrizzleTransferStore } from '../src/modules/ticket/adapters/db/drizzle-transfer-store.js';
import { DrizzleEntryTimeStore } from '../src/modules/ticket/adapters/db/event-entry-time.js';
import { DeviceKeys } from '../src/modules/ticket/application/device-keys.js';
import { EntryTimes } from '../src/modules/ticket/application/entry-times.js';
import { TicketService } from '../src/modules/ticket/application/ticket-service.js';
import { mergeBlocksOf } from '../src/modules/ticket/domain/account-merge.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

const NOW = Date.parse('2026-12-01T03:00:00.000Z');
const HOUR = 3_600_000;
const MIN = 60_000;
/** 공연은 사흘 뒤, 문은 그 3시간 전에 열린다(공연 2시간 전보다 이르다) */
const STARTS = NOW + 72 * HOUR;
const OPENS = STARTS - 3 * HOUR;
const SESSION = randomUUID();

let pg: PostgresContainer;
let database: Database;
beforeAll(async () => {
  pg = await startPostgres();
  await migrateTicket(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'ticket-svc-entry-freeze', max: 6 });
  await ensureOutboxPartitions(database, fakeClock({ now: NOW }), { daysAhead: 60 });
}, 180_000);
afterAll(async () => {
  await database?.close().catch(() => {});
  pg?.stop();
});

/** 시계와 저장소 한 벌. core는 시험이 바꿀 수 있는 회차 시각 표다 */
function stage() {
  const clock = fakeClock({ now: NOW });
  const gate = new DrizzleScannerGateStore(database);
  const deviceKeys = new DrizzleDeviceKeyStore({ database, changes: gate });
  const tickets = new DrizzleTicketStore({ database, changes: gate, deviceKeys });
  const core = new Map<string, { startsAtMs?: number; entryOpensAtMs?: number }>();
  return {
    clock,
    gate,
    tickets,
    core,
    service: new TicketService({ store: tickets, clock }),
    transfers: new DrizzleTransferStore({ database, deviceKeys, clock }),
    keys: new DeviceKeys({ store: deviceKeys, clock, reauth: { verify: async () => true } }),
    times: new EntryTimes({ store: new DrizzleEntryTimeStore(database), core: { get: async (id) => core.get(id) }, clock }),
  };
}
type Stage = ReturnType<typeof stage>;

const until = (s: Stage, ms: number) => s.clock.advance(ms - s.clock.now());

/** 결제자 A가 산 표 한 장. core가 입장 시작을 알려 준 뒤다(coreKnows가 거짓이면 공연 시작만 안다) */
async function world(s: Stage, o: { coreKnows?: boolean; startsAtMs?: number | null } = {}) {
  const w = { a: randomUUID(), b: randomUUID(), eventId: randomUUID(), ticketId: '' };
  const starts = o.startsAtMs === null ? {} : { eventStartsAtMs: o.startsAtMs ?? STARTS };
  const r = await s.service.issue({ orderId: randomUUID(), eventId: w.eventId, payerAccountId: w.a, seatIds: [randomUUID()], issueGeneration: 0, ...starts });
  w.ticketId = r.tickets[0]!.ticketId;
  if (o.coreKnows !== false) {
    s.core.set(w.eventId, { startsAtMs: STARTS, entryOpensAtMs: OPENS });
    await s.times.refresh();
  }
  return w;
}
type World = Awaited<ReturnType<typeof world>>;

async function offer(s: Stage, w: World, offerId = randomUUID()) {
  const nowMs = s.clock.now();
  const r = await s.transfers.createOffer({ offerId, ticketId: w.ticketId, fromAccountId: w.a, toAccountId: w.b, status: 'OFFERED', expiresAtMs: nowMs + 100 * HOUR, createdAtMs: nowMs }, nowMs);
  return { offerId, r };
}
const accept = (s: Stage, w: World, offerId: string) => s.transfers.accept({ offerId, accountId: w.b, nowMs: s.clock.now() });
const giveBack = (s: Stage, w: World) => s.transfers.returnToPayer({ ticketId: w.ticketId, accountId: w.b, nowMs: s.clock.now(), idempotencyKey: randomUUID() });
async function transferred(s: Stage, w: World): Promise<void> {
  const o = await offer(s, w);
  expect(o.r.kind).toBe('CREATED');
  expect((await accept(s, w, o.offerId)).kind).toBe('OK');
}
const register = async (s: Stage, w: World, accountId: string, reason: 'ISSUE' | 'TRANSFER' | 'REISSUE') => {
  const jwk = await exportJWK((await generateKeyPair('ES256', { extractable: true })).publicKey);
  return (await s.keys.register({ ticketId: w.ticketId, accountId, sessionId: SESSION, publicKeyJwk: jwk as never, reason, reauthToken: 'r' })).keyId;
};
const holder = async (w: World): Promise<string> => (await database.pool.query('select account_id from ticket where id = $1', [w.ticketId])).rows[0].account_id;
const timesRow = async (eventId: string) => {
  const r = (await database.pool.query('select starts_at, entry_opens_at from event_entry_time where event_id = $1', [eventId])).rows[0];
  return { starts: r.starts_at?.getTime() ?? null, entry: r.entry_opens_at?.getTime() ?? null };
};

describe('입장 시작부터 소유권 동결(O-T22, R-T17)', () => {
  test('O-T22 R-T17 문이 열리면 공연 시작 전이어도 돌려주기를 막아, 들어간 사람의 표가 결제자에게 돌아가지 않는다', async () => {
    const s = stage();
    const w = await world(s);
    await transferred(s, w);
    await register(s, w, w.b, 'TRANSFER');
    until(s, OPENS + 10 * MIN); // 받은 사람이 오프라인 스캐너로 들어갔고 그 기록은 아직 올라오지 않았다
    expect(await giveBack(s, w)).toEqual({ kind: 'REJECTED', reason: 'ENTRY_STARTED' });
    expect(await holder(w)).toBe(w.b);
    expect((await database.pool.query('select 1 from device_key where ticket_id = $1 and revoked_at is null', [w.ticketId])).rowCount).toBe(1);
  });

  test('R-T17 POL-017 문이 열리기 1ms 전까지는 요청·수락·돌려주기가 되고, 열리는 때부터 모두 막는다', async () => {
    const s = stage();
    const early = await world(s);
    const waiting = await world(s);
    const received = await world(s);
    const pending = await offer(s, waiting);
    await transferred(s, received);
    until(s, OPENS - 1);
    const last = await offer(s, early);
    expect(last.r.kind).toBe('CREATED');
    expect((await accept(s, early, last.offerId)).kind).toBe('OK');
    expect((await giveBack(s, early)).kind).toBe('OK');
    s.clock.advance(1);
    expect((await offer(s, early)).r).toEqual({ kind: 'REJECTED', reason: 'ENTRY_STARTED' });
    expect(await accept(s, waiting, pending.offerId)).toEqual({ kind: 'REJECTED', reason: 'ENTRY_STARTED' });
    expect(await giveBack(s, received)).toEqual({ kind: 'REJECTED', reason: 'ENTRY_STARTED' });
  });

  test('R-T17 POL-038 승인된 양도 회수는 문이 열리면 SKIPPED_ENTRY_STARTED이고, 승인 전 대조 값도 입장 시작을 준다', async () => {
    const s = stage();
    const w = await world(s);
    await transferred(s, w);
    until(s, OPENS);
    expect((await s.tickets.reclaimBasis({ ticketId: w.ticketId, nowMs: OPENS }))?.entryStartsAtMs).toBe(OPENS);
    const r = await s.tickets.reclaimTransfer({ approvalId: randomUUID(), ticketId: w.ticketId, expectedPayerAccountId: w.a, expectedHolderAccountId: w.b, nowMs: OPENS });
    expect(r.result).toBe('SKIPPED_ENTRY_STARTED');
    expect(await holder(w)).toBe(w.b);
  });

  test('I-T31 R-T17 탈퇴 참여자는 문이 열린 뒤 받은 표를 돌려주지 않고 PENDING이며, 계정 병합도 막는다', async () => {
    const s = stage();
    const w = await world(s);
    await transferred(s, w);
    until(s, OPENS);
    const candidates = await new DrizzleAccountMergeReads(database).entryCandidates({ accountIds: [w.b], nowMs: OPENS });
    expect(mergeBlocksOf({ primaryAccountId: w.b, absorbedAccountId: randomUUID(), absorbedTicketIds: [], entryCandidates: candidates, nowMs: OPENS })).toEqual([
      { reason: 'TICKET_IN_ENTRY_WINDOW', accountId: w.b, refId: w.eventId },
    ]);
    expect(await s.transfers.processAccountWithdrawal({ accountId: w.b, nowMs: OPENS })).toMatchObject({ state: 'PENDING', returnedTickets: 0, pendingReceivedTickets: 1 });
    expect(await holder(w)).toBe(w.b);
  });

  test('GAT-080 팬 취소는 문이 열린 뒤 REFUND_AFTER_CLOSE다', async () => {
    const s = stage();
    const cancel = async (w: World) => {
      const orderId = (await database.pool.query('select order_id from ticket where id = $1', [w.ticketId])).rows[0].order_id;
      return (await s.service.cancel({ orderId, ticketIds: [w.ticketId], requestedByAccountId: w.a, cancellationId: randomUUID(), nowMs: s.clock.now(), reason: 'USER' }))[0]!.result;
    };
    const [before, after] = [await world(s), await world(s)];
    until(s, OPENS - 1);
    expect(await cancel(before)).toBe('REFUND_NOW');
    s.clock.advance(1);
    expect(await cancel(after)).toBe('REFUND_AFTER_CLOSE');
  });
});

describe('같은 시각을 쓰는 다른 판정', () => {
  test('R-T31 ⑨ 부정 예매 잠금은 문이 열리면 정비가 풀고 표의 표시도 지운다', async () => {
    const s = stage();
    const w = await world(s);
    const caseId = randomUUID();
    await s.transfers.setTransferLock({ caseId, version: 1, locked: true, eventId: w.eventId, accountIds: [w.a], expiresAtMs: NOW + 14 * 24 * HOUR, nowMs: NOW });
    const marked = async () => (await database.pool.query('select fraud_lock_case_id from ticket where id = $1', [w.ticketId])).rows[0].fraud_lock_case_id;
    await s.transfers.expireFraudLocks(OPENS - 1);
    expect(await marked()).toBe(caseId);
    expect(await s.transfers.activeTransferLock(w.eventId, w.a, OPENS - 1)).toBeDefined();
    expect(await s.transfers.activeTransferLock(w.eventId, w.a, OPENS)).toBeUndefined();
    await s.transfers.expireFraudLocks(OPENS);
    expect(await marked()).toBeNull();
  });

  test('O-T47 ADR-0050 결정 2: 문이 열린 뒤에는 월렛에서 입장용 키를 다시 발급하지 않고 부스로 보낸다', async () => {
    const s = stage();
    const w = await world(s);
    await register(s, w, w.a, 'ISSUE');
    until(s, OPENS);
    await expect(register(s, w, w.a, 'REISSUE')).rejects.toMatchObject({ code: 'REISSUE_AT_BOOTH' });
  });
});

describe('입장 시작을 모르거나 바뀔 때(ADR-0541)', () => {
  test('O-T22 입장 시작을 아직 모르는 회차는 공연 시작 24시간 전부터 막고, core가 알려 주면 그 시각을 쓴다', async () => {
    const s = stage();
    const w = await world(s, { coreKnows: false });
    await transferred(s, w);
    until(s, STARTS - 24 * HOUR);
    expect(await giveBack(s, w)).toEqual({ kind: 'REJECTED', reason: 'ENTRY_STARTED' });
    s.core.set(w.eventId, { startsAtMs: STARTS, entryOpensAtMs: OPENS });
    await s.times.refresh();
    expect((await giveBack(s, w)).kind).toBe('OK');
  });

  test('O-T22 공연 시작도 없이 발권된 표는 양도를 열어 두지 않고, core가 답하면 풀린다', async () => {
    const s = stage();
    const w = await world(s, { coreKnows: false, startsAtMs: null });
    await s.times.refresh(); // core가 아직 답하지 않는다
    expect((await offer(s, w)).r).toEqual({ kind: 'REJECTED', reason: 'ENTRY_STARTED' });
    s.core.set(w.eventId, { startsAtMs: STARTS, entryOpensAtMs: OPENS });
    s.clock.advance(MIN);
    await s.times.refresh();
    expect((await offer(s, w)).r.kind).toBe('CREATED');
  });

  test('O-T22 파트너가 승인 뒤 입장 시작을 앞당기면 다음 확인 때 따라간다', async () => {
    const s = stage();
    const w = await world(s);
    s.core.set(w.eventId, { startsAtMs: STARTS, entryOpensAtMs: OPENS - HOUR });
    s.clock.advance(5 * MIN);
    await s.times.refresh();
    expect(await timesRow(w.eventId)).toEqual({ starts: STARTS, entry: OPENS - HOUR });
  });

  test('R-T25 연기하면 입장 시작도 같은 만큼 옮기고, 다시 부르거나 core의 옛 사본을 읽어도 그대로다', async () => {
    const s = stage();
    const w = await world(s);
    await transferred(s, w);
    const moved = STARTS + 7 * 24 * HOUR;
    for (let n = 0; n < 2; n += 1) await s.transfers.withdrawForEvent({ eventId: w.eventId, reason: 'EVENT_POSTPONED', postponedToMs: moved, nowMs: NOW });
    const shifted = { starts: moved, entry: moved - 3 * HOUR };
    expect(await timesRow(w.eventId)).toEqual(shifted);
    await s.times.refresh(); // core의 판매 설정 사본은 옛 시작 그대로다(transfer-refund §5)
    expect(await timesRow(w.eventId)).toEqual(shifted);
    // 옛 날짜로 마감된 회차여도 옮긴 날짜의 동결은 새 입장 시작부터 걸린다
    await database.pool.query("insert into entry_close (event_id, closed_at, reason, role_ends_at) values ($1, $2, 'ALL_REPORTED', $2)", [w.eventId, new Date(STARTS + 10 * HOUR)]);
    until(s, moved - 3 * HOUR);
    expect(await giveBack(s, w)).toEqual({ kind: 'REJECTED', reason: 'ENTRY_STARTED' });
  });

  test('R-T25 core 사본이 연기를 따라온 뒤에는 바뀐 날짜에서 고친 시각도 그대로 따른다', async () => {
    const s = stage();
    const w = await world(s);
    const moved = STARTS + 7 * 24 * HOUR;
    await s.transfers.withdrawForEvent({ eventId: w.eventId, reason: 'EVENT_POSTPONED', postponedToMs: moved, nowMs: NOW });
    s.core.set(w.eventId, { startsAtMs: moved, entryOpensAtMs: moved - 3 * HOUR });
    await s.times.refresh();
    s.core.set(w.eventId, { startsAtMs: moved - HOUR, entryOpensAtMs: moved - 5 * HOUR });
    s.clock.advance(5 * MIN);
    await s.times.refresh();
    expect(await timesRow(w.eventId)).toEqual({ starts: moved - HOUR, entry: moved - 5 * HOUR });
  });

  test('R-T25 입장 시작을 모른 채 연기한 회차는 뒤에 core의 입장 간격을 옮긴 시작에 맞춰 쓴다', async () => {
    const s = stage();
    const w = await world(s, { coreKnows: false });
    const moved = STARTS + 48 * HOUR;
    await s.transfers.withdrawForEvent({ eventId: w.eventId, reason: 'EVENT_POSTPONED', postponedToMs: moved, nowMs: NOW });
    expect(await timesRow(w.eventId)).toEqual({ starts: moved, entry: null });
    s.core.set(w.eventId, { startsAtMs: STARTS, entryOpensAtMs: OPENS });
    await s.times.refresh();
    expect(await timesRow(w.eventId)).toEqual({ starts: moved, entry: moved - 3 * HOUR });
  });

  test('GAT-060 마이그레이션 0031은 이미 발권된 회차마다 가장 이른 공연 시작으로 한 줄을 만든다', async () => {
    const dir = fileURLToPath(new URL('../migrations', import.meta.url));
    const before = readdirSync(dir).filter((n) => n.endsWith('.sql') && n < '0031').sort();
    const old = mkdtempSync(join(tmpdir(), 'ticket-mig-0031-'));
    await database.pool.query('create database peaket_entry_time_upgrade');
    const url = pg.url.replace(/\/peaket$/, '/peaket_entry_time_upgrade');
    const client = new pgDriver.Client({ connectionString: url });
    await client.connect();
    try {
      for (const n of before) copyFileSync(join(dir, n), join(old, n));
      await runMigrations({ client, dir: old });
      const [known, unknown] = [randomUUID(), randomUUID()];
      const insert = (eventId: string, startsAt: Date | null) =>
        client.query(
          `insert into ticket (id, account_id, payer_account_id, order_id, event_id, seat_id, gate_zone, status, issue_generation, qr_payload, key_hash, event_starts_at, created_at)
           values ($1, $2, $2, $3, $4, $5, '', 'ACTIVE', 1, 'qr', 'hash', $6, now())`,
          [randomUUID(), randomUUID(), randomUUID(), eventId, randomUUID(), startsAt],
        );
      await insert(known, new Date(STARTS));
      await insert(known, new Date(STARTS + HOUR));
      await insert(unknown, null);
      await migrateTicket(url);
      const rows = (await client.query('select event_id, starts_at, entry_opens_at from event_entry_time')).rows;
      expect(rows).toHaveLength(2);
      expect(rows).toEqual(expect.arrayContaining([{ event_id: known, starts_at: new Date(STARTS), entry_opens_at: null }, { event_id: unknown, starts_at: null, entry_opens_at: null }]));
    } finally {
      await client.end();
      rmSync(old, { recursive: true, force: true });
    }
  });
});
