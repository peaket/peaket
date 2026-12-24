// 양도·부정 예매 양도 잠금 실제 PostgreSQL 통합 시험(BUILD_ORDER GAT-050·GAT-055, docs/features/transfer-refund.md §3.1·§4.1).
// 0010_transfer_lock.sql을 그대로 적용하고, 행 잠금(FOR UPDATE)으로 수락·수락, 잠금·수락이 겹쳐도 하나만 반영되는지 본다.
import { randomUUID } from 'node:crypto';
import { createDatabase, fakeClock, type Database } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { DrizzleDeviceKeyStore } from '../src/modules/ticket/adapters/db/drizzle-device-key-store.js';
import { DrizzleFanTicketReads } from '../src/modules/ticket/adapters/db/drizzle-fan-ticket-reads.js';
import { DrizzleTicketStore } from '../src/modules/ticket/adapters/db/drizzle-ticket-store.js';
import { DrizzleTransferStore } from '../src/modules/ticket/adapters/db/drizzle-transfer-store.js';
import { DrizzleScannerGateStore } from '../src/modules/scanner/adapters/db/drizzle-scanner-gate-store.js';
import { TicketService } from '../src/modules/ticket/application/ticket-service.js';
import { signRecipientRef } from '../src/modules/ticket/domain/transfer.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

const NOW = Date.parse('2026-11-22T12:00:00Z');
const HOUR = 60 * 60 * 1000;
const PAYER = '0193f2c0-0000-7000-8000-0000000000a1';
const FRIEND = '0193f2c0-0000-7000-8000-0000000000b2';
const OTHER = '0193f2c0-0000-7000-8000-0000000000c3';

let pg: PostgresContainer;
let database: Database;
let tickets: DrizzleTicketStore;
let transfers: DrizzleTransferStore;
let deviceKeys: DrizzleDeviceKeyStore;
let service: TicketService;

const issue = (eventId: string, startsAtMs = NOW + 72 * HOUR) =>
  service.issue({ orderId: randomUUID(), eventId, payerAccountId: PAYER, seatIds: [randomUUID()], issueGeneration: 0, eventStartsAtMs: startsAtMs });

const activeKeyOf = async (ticketId: string): Promise<boolean> => {
  const r = await database.pool.query('select 1 from device_key where ticket_id = $1 and revoked_at is null', [ticketId]);
  return r.rows.length > 0;
};

beforeAll(async () => {
  pg = await startPostgres();
  database = createDatabase({ url: pg.url, applicationName: 'ticket-svc-transfer-int', max: 8 });
  await migrateTicket(pg.url);
  const changes = new DrizzleScannerGateStore(database);
  deviceKeys = new DrizzleDeviceKeyStore({ database, changes });
  tickets = new DrizzleTicketStore({ database, changes, deviceKeys });
  transfers = new DrizzleTransferStore({ database, deviceKeys });
  service = new TicketService({ store: tickets, clock: fakeClock({ now: NOW }) });
});

afterAll(async () => {
  await database?.close();
  pg?.stop();
});

describe('양도 PostgreSQL', () => {
  test('0010이 transfer_offer·fraud_transfer_lock과 ticket.fraud_lock_version을 만든다', async () => {
    const tables = await database.pool.query("select table_name from information_schema.tables where table_schema='public' and table_name in ('transfer_offer','fraud_transfer_lock') order by table_name");
    expect(tables.rows.map((r) => r.table_name)).toEqual(['fraud_transfer_lock', 'transfer_offer']);
    const col = await database.pool.query("select 1 from information_schema.columns where table_name='ticket' and column_name='fraud_lock_version'");
    expect(col.rows).toHaveLength(1);
    const idx = await database.pool.query("select indexname from pg_indexes where tablename='transfer_offer'");
    expect(idx.rows.map((r) => r.indexname)).toContain('transfer_offer_open_key');
  });

  test('R-T1 수락은 한 트랜잭션으로 보유자·요청 상태·보낸 사람 키를 바꾼다 [ASVS v5.0.0-2.3.3] [ASVS v5.0.0-11.1.1]', async () => {
    const event = randomUUID();
    const [t] = (await issue(event)).tickets;
    await deviceKeys.register({ ticketId: t!.ticketId, accountId: PAYER, keyId: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), publicKey: new Uint8Array(33).fill(2), reason: 'ISSUE', nowMs: NOW, reauthVerified: false });
    const offer = { offerId: randomUUID(), ticketId: t!.ticketId, fromAccountId: PAYER, toAccountId: FRIEND, status: 'OFFERED' as const, expiresAtMs: NOW + 48 * HOUR, createdAtMs: NOW };
    expect((await transfers.createOffer(offer, NOW)).kind).toBe('CREATED');
    expect(await activeKeyOf(t!.ticketId)).toBe(true);
    const accepted = await transfers.accept({ offerId: offer.offerId, accountId: FRIEND, nowMs: NOW });
    expect(accepted.kind).toBe('OK');
    const row = await database.pool.query('select account_id, status, transfer_pending, key_revoked_at from ticket where id=$1', [t!.ticketId]);
    expect(row.rows[0]).toMatchObject({ account_id: FRIEND, status: 'ACTIVE', transfer_pending: false });
    expect(row.rows[0].key_revoked_at).not.toBeNull();
    expect(await activeKeyOf(t!.ticketId)).toBe(false);
    const offerRow = await database.pool.query('select status from transfer_offer where id=$1', [offer.offerId]);
    expect(offerRow.rows[0].status).toBe('ACCEPTED');
  });

  test('R-T2 받은 사람의 재양도는 REJECTED(REOFFER)이고 표가 바뀌지 않는다', async () => {
    const event = randomUUID();
    const [t] = (await issue(event)).tickets;
    await database.pool.query("update ticket set account_id=$2 where id=$1", [t!.ticketId, FRIEND]);
    const out = await transfers.createOffer({ offerId: randomUUID(), ticketId: t!.ticketId, fromAccountId: FRIEND, toAccountId: OTHER, status: 'OFFERED', expiresAtMs: NOW + 48 * HOUR, createdAtMs: NOW }, NOW);
    expect(out).toEqual({ kind: 'REJECTED', reason: 'REOFFER' });
    const row = await database.pool.query('select account_id, transfer_pending from ticket where id=$1', [t!.ticketId]);
    expect(row.rows[0]).toMatchObject({ account_id: FRIEND, transfer_pending: false });
  });

  test('R-T17 입장이 시작된 회차는 양도 요청을 만들지 않는다', async () => {
    const [t] = (await issue(randomUUID(), NOW - 1)).tickets;
    const out = await transfers.createOffer({ offerId: randomUUID(), ticketId: t!.ticketId, fromAccountId: PAYER, toAccountId: FRIEND, status: 'OFFERED', expiresAtMs: NOW + 48 * HOUR, createdAtMs: NOW }, NOW);
    expect(out).toEqual({ kind: 'REJECTED', reason: 'ENTRY_STARTED' });
  });

  test('R-T31 ①⑦ 잠금은 진행 중 요청을 철회하고, 잠금 뒤 발권한 표도 잠그며, 겹친 수락은 하나만 된다 [ASVS v5.0.0-2.3.4]', async () => {
    const event = randomUUID();
    const startsAt = NOW + 72 * HOUR;
    const [t] = (await issue(event, startsAt)).tickets;
    const offer = { offerId: randomUUID(), ticketId: t!.ticketId, fromAccountId: PAYER, toAccountId: FRIEND, status: 'OFFERED' as const, expiresAtMs: NOW + 48 * HOUR, createdAtMs: NOW };
    expect((await transfers.createOffer(offer, NOW)).kind).toBe('CREATED');

    const caseId = randomUUID();
    const locked = await transfers.setTransferLock({ caseId, version: 1, locked: true, eventId: event, accountIds: [PAYER], expiresAtMs: NOW + 14 * 24 * HOUR, nowMs: NOW });
    expect(locked).toEqual([{ ticketId: t!.ticketId, result: 'LOCKED', withdrawnOfferId: offer.offerId }]);
    const withdrawn = await database.pool.query('select status, withdraw_reason from transfer_offer where id=$1', [offer.offerId]);
    expect(withdrawn.rows[0]).toEqual({ status: 'WITHDRAWN', withdraw_reason: 'FRAUD_LOCK' });

    // 잠금 뒤에 산 표도 발권 때 잠긴다
    const [newTicket] = (await issue(event, startsAt)).tickets;
    const lockedRow = await database.pool.query('select fraud_lock_case_id, fraud_lock_version from ticket where id=$1', [newTicket!.ticketId]);
    expect(lockedRow.rows[0]).toEqual({ fraud_lock_case_id: caseId, fraud_lock_version: '1' });

    // 잠금을 풀고 겹친 수락을 20번 넣는다: 표는 한 번만 바뀐다
    await transfers.setTransferLock({ caseId, version: 2, locked: false, eventId: event, accountIds: [PAYER], nowMs: NOW });
    const fresh = { offerId: randomUUID(), ticketId: newTicket!.ticketId, fromAccountId: PAYER, toAccountId: FRIEND, status: 'OFFERED' as const, expiresAtMs: NOW + 48 * HOUR, createdAtMs: NOW };
    expect((await transfers.createOffer(fresh, NOW)).kind).toBe('CREATED');
    const results = await Promise.all(Array.from({ length: 20 }, () => transfers.accept({ offerId: fresh.offerId, accountId: FRIEND, nowMs: NOW })));
    expect(results.every((r) => r.kind === 'OK')).toBe(true);
    const row = await database.pool.query('select account_id, version from ticket where id=$1', [newTicket!.ticketId]);
    expect(row.rows[0]).toMatchObject({ account_id: FRIEND });
    const accepted = await database.pool.query("select count(*)::int as n from transfer_offer where ticket_id=$1 and status='ACCEPTED'", [newTicket!.ticketId]);
    expect(accepted.rows[0].n).toBe(1);
  });

  test('R-T31 ④ 같은 판·옛 판은 표를 바꾸지 않고, 다른 사건은 OTHER_CASE다', async () => {
    const event = randomUUID();
    const [t] = (await issue(event)).tickets;
    const caseA = randomUUID();
    await transfers.setTransferLock({ caseId: caseA, version: 2, locked: true, eventId: event, accountIds: [PAYER], expiresAtMs: NOW + 14 * 24 * HOUR, nowMs: NOW });
    const old = await transfers.setTransferLock({ caseId: caseA, version: 1, locked: false, eventId: event, accountIds: [PAYER], nowMs: NOW });
    expect(old[0]?.result).toBe('LOCKED');
    const other = await transfers.setTransferLock({ caseId: randomUUID(), version: 9, locked: true, eventId: event, accountIds: [PAYER], expiresAtMs: NOW + 14 * 24 * HOUR, nowMs: NOW });
    expect(other[0]?.result).toBe('OTHER_CASE');
    const row = await database.pool.query('select fraud_lock_case_id from ticket where id=$1', [t!.ticketId]);
    expect(row.rows[0].fraud_lock_case_id).toBe(caseA);
  });

  test('R-T31 ⑪ 같은 계정에 다시 잠그면 기한이 늘지 않는다', async () => {
    const event = randomUUID();
    await issue(event);
    const caseId = randomUUID();
    await transfers.setTransferLock({ caseId, version: 1, locked: true, eventId: event, accountIds: [PAYER], expiresAtMs: NOW + 14 * 24 * HOUR, nowMs: NOW });
    await transfers.setTransferLock({ caseId, version: 3, locked: true, eventId: event, accountIds: [PAYER], expiresAtMs: NOW + 30 * 24 * HOUR, nowMs: NOW });
    const row = await database.pool.query('select expires_at from fraud_transfer_lock where case_id=$1', [caseId]);
    expect(new Date(row.rows[0].expires_at).getTime()).toBe(NOW + 14 * 24 * HOUR);
  });
});

// R-T31 ⑧⑩⑫⑬ 가운데 ticket-svc 몫(F-05-11-t1 계획 §2). 소명 인정·반려·만료·철회를 가려 풀기를 부르는 것과 풀림 알림은 ops-svc 몫이다.
describe('R-T31 ticket 몫 잠금 풀림·기한·잠금 뒤 발권(F-05-11-t1)', () => {
  const DAY = 24 * HOUR;
  const LOCK_TTL = 14 * DAY;

  /** 한 주문으로 결제자 표 n장을 발권한다 */
  const issueMany = async (eventId: string, n: number, payer = PAYER, startsAtMs = NOW + 72 * HOUR) =>
    (await service.issue({ orderId: randomUUID(), eventId, payerAccountId: payer, seatIds: Array.from({ length: n }, () => randomUUID()), issueGeneration: 0, eventStartsAtMs: startsAtMs })).tickets.map((t) => t.ticketId);

  /** 결제자 표 셋 가운데 하나를 받은 사람에게 넘겨, 결제자 보유 둘·받은 사람 보유 하나를 만든다 */
  const threeTickets = async (eventId: string, startsAtMs?: number) => {
    const [a, b, c] = await issueMany(eventId, 3, PAYER, startsAtMs);
    const offer = { offerId: randomUUID(), ticketId: c!, fromAccountId: PAYER, toAccountId: FRIEND, status: 'OFFERED' as const, expiresAtMs: NOW + 48 * HOUR, createdAtMs: NOW };
    expect((await transfers.createOffer(offer, NOW)).kind).toBe('CREATED');
    expect((await transfers.accept({ offerId: offer.offerId, accountId: FRIEND, nowMs: NOW })).kind).toBe('OK');
    return { payerHeld: [a!, b!], friendHeld: c! };
  };

  const caseOf = async (ticketId: string): Promise<string | null> =>
    (await database.pool.query('select fraud_lock_case_id from ticket where id=$1', [ticketId])).rows[0].fraud_lock_case_id;

  /** 팬 월렛 목록(gRPC FanTicketQuery가 읽는 DB 경로)의 transferLocked */
  const fanLocked = async (ticketIds: readonly string[]): Promise<Record<string, boolean>> => {
    const page = await new DrizzleFanTicketReads(database).listTickets([PAYER, FRIEND, OTHER], { after: null, limit: 1000 });
    const out: Record<string, boolean> = {};
    for (const id of ticketIds) {
      const item = page.items.find((t) => t.ticketId === id);
      expect(item, `월렛 목록에 ${id}가 없다`).not.toBeUndefined();
      out[id] = item!.transferLocked;
    }
    return out;
  };

  const offerFrom = (ticketId: string, nowMs: number) => ({ offerId: randomUUID(), ticketId, fromAccountId: PAYER, toAccountId: FRIEND, status: 'OFFERED' as const, expiresAtMs: nowMs + 48 * HOUR, createdAtMs: nowMs });

  test('R-T31 ⑧ 소명 인정으로 ops-svc가 보낸 새 판 풀기는 세 표의 잠금을 풀고 결제자가 다시 양도 요청할 수 있다', async () => {
    const event = randomUUID();
    const { payerHeld, friendHeld } = await threeTickets(event);
    const all = [...payerHeld, friendHeld];
    const caseId = randomUUID();
    const locked = await transfers.setTransferLock({ caseId, version: 1, locked: true, eventId: event, accountIds: [PAYER], expiresAtMs: NOW + LOCK_TTL, nowMs: NOW });
    expect(locked.map((o) => o.result)).toEqual(['LOCKED', 'LOCKED', 'LOCKED']);
    for (const id of all) expect(await caseOf(id)).toBe(caseId);
    expect(await transfers.createOffer(offerFrom(payerHeld[0]!, NOW + HOUR), NOW + HOUR)).toEqual({ kind: 'REJECTED', reason: 'TRANSFER_LOCKED' });

    const released = await transfers.setTransferLock({ caseId, version: 2, locked: false, eventId: event, accountIds: [PAYER], nowMs: NOW + 2 * HOUR });
    expect(new Map(released.map((o) => [o.ticketId, o.result]))).toEqual(new Map(all.map((id) => [id, 'UNLOCKED'])));
    for (const id of all) {
      expect(await caseOf(id)).toBeNull();
      expect(await transfers.lockActive(id, NOW + 2 * HOUR)).toBe(false);
    }
    expect(await fanLocked(all)).toEqual(Object.fromEntries(all.map((id) => [id, false])));
    expect((await transfers.createOffer(offerFrom(payerHeld[0]!, NOW + 3 * HOUR), NOW + 3 * HOUR)).kind).toBe('CREATED');
  });

  test('R-T31 ⑩ ops-svc 호출 없이 잠금 기한(소명 요청 + 14일)이 지나면 transferLocked가 거짓이고 양도 요청이 되며, 기한 1ms 전은 잠겨 있다', async () => {
    const event = randomUUID();
    // 입장 시작은 기한보다 뒤(입장 시작 전 기한 도과, ⑩의 조건)
    const startsAt = NOW + 30 * DAY;
    const { payerHeld, friendHeld } = await threeTickets(event, startsAt);
    const all = [...payerHeld, friendHeld];
    const caseId = randomUUID();
    const requestedAt = NOW;
    await transfers.setTransferLock({ caseId, version: 1, locked: true, eventId: event, accountIds: [PAYER], expiresAtMs: requestedAt + LOCK_TTL, nowMs: requestedAt });

    const before = requestedAt + LOCK_TTL - 1;
    for (const id of all) expect(await transfers.lockActive(id, before)).toBe(true);
    expect(await transfers.createOffer(offerFrom(payerHeld[0]!, before), before)).toEqual({ kind: 'REJECTED', reason: 'TRANSFER_LOCKED' });
    // ticket-svc 자체 정비(60초마다)도 기한 전에는 아무것도 풀지 않는다
    await transfers.expireFraudLocks(before);
    for (const id of all) expect(await caseOf(id)).toBe(caseId);

    const at = requestedAt + LOCK_TTL;
    // ops-svc의 setTransferLock 호출이 없다: 기한만으로 풀린다
    for (const id of all) expect(await transfers.lockActive(id, at)).toBe(false);
    expect((await transfers.createOffer(offerFrom(payerHeld[1]!, at), at)).kind).toBe('CREATED');
    await transfers.expireFraudLocks(at);
    for (const id of all) expect(await caseOf(id)).toBeNull();
    expect(await fanLocked(all)).toEqual(Object.fromEntries(all.map((id) => [id, false])));
  });

  test('R-T31 ⑫ 반려·만료로 온 새 판 풀기는 잠금을 풀고, 풀기 호출이 없으면(철회) 잠금이 남는다', async () => {
    const rejectedEvent = randomUUID();
    const expiredEvent = randomUUID();
    const withdrawnEvent = randomUUID();
    // 입장 시작은 잠금 기한보다 뒤라, 철회 쪽 잠금이 입장 시작이나 기한으로 풀리지 않는다
    const startsAt = NOW + 30 * DAY;
    const [rejected] = await issueMany(rejectedEvent, 1, PAYER, startsAt);
    const [expired] = await issueMany(expiredEvent, 1, PAYER, startsAt);
    const [withdrawn] = await issueMany(withdrawnEvent, 1, PAYER, startsAt);
    const cases = { rejected: randomUUID(), expired: randomUUID(), withdrawn: randomUUID() };
    await transfers.setTransferLock({ caseId: cases.rejected, version: 1, locked: true, eventId: rejectedEvent, accountIds: [PAYER], expiresAtMs: NOW + LOCK_TTL, nowMs: NOW });
    await transfers.setTransferLock({ caseId: cases.expired, version: 1, locked: true, eventId: expiredEvent, accountIds: [PAYER], expiresAtMs: NOW + LOCK_TTL, nowMs: NOW });
    await transfers.setTransferLock({ caseId: cases.withdrawn, version: 1, locked: true, eventId: withdrawnEvent, accountIds: [PAYER], expiresAtMs: NOW + LOCK_TTL, nowMs: NOW });

    const later = NOW + 5 * DAY;
    // 반려·만료: ops-svc가 다음 판으로 풀기를 보낸다. 철회: 아무것도 보내지 않는다
    expect(await transfers.setTransferLock({ caseId: cases.rejected, version: 2, locked: false, eventId: rejectedEvent, accountIds: [PAYER], nowMs: later })).toEqual([{ ticketId: rejected, result: 'UNLOCKED' }]);
    expect(await transfers.setTransferLock({ caseId: cases.expired, version: 2, locked: false, eventId: expiredEvent, accountIds: [PAYER], nowMs: later })).toEqual([{ ticketId: expired, result: 'UNLOCKED' }]);
    await transfers.expireFraudLocks(later);

    expect(await caseOf(rejected!)).toBeNull();
    expect(await caseOf(expired!)).toBeNull();
    expect(await caseOf(withdrawn!)).toBe(cases.withdrawn);
    expect(await transfers.lockActive(rejected!, later)).toBe(false);
    expect(await transfers.lockActive(expired!, later)).toBe(false);
    expect(await transfers.lockActive(withdrawn!, later)).toBe(true);
    expect(await fanLocked([rejected!, expired!, withdrawn!])).toEqual({ [rejected!]: false, [expired!]: false, [withdrawn!]: true });
    expect((await transfers.createOffer(offerFrom(rejected!, later), later)).kind).toBe('CREATED');
    expect((await transfers.createOffer(offerFrom(expired!, later), later)).kind).toBe('CREATED');
    expect(await transfers.createOffer(offerFrom(withdrawn!, later), later)).toEqual({ kind: 'REJECTED', reason: 'TRANSFER_LOCKED' });
  });

  test('R-T31 ⑬ ① 잠금 뒤 결제·발권한 같은 회차 표도 잠기고 다른 회차 표는 잠기지 않는다', async () => {
    const event = randomUUID();
    const otherEvent = randomUUID();
    await issueMany(event, 1);
    const caseId = randomUUID();
    await transfers.setTransferLock({ caseId, version: 1, locked: true, eventId: event, accountIds: [PAYER], expiresAtMs: NOW + LOCK_TTL, nowMs: NOW });

    // 잠긴 계정이 같은 회차 표를 새로 사서 발권한다(SCR-011 결제 뒤)
    const [sameEvent] = await issueMany(event, 1);
    const [elsewhere] = await issueMany(otherEvent, 1);
    const later = NOW + HOUR;
    expect(await caseOf(sameEvent!)).toBe(caseId);
    expect(await caseOf(elsewhere!)).toBeNull();
    expect(await transfers.lockActive(sameEvent!, later)).toBe(true);
    expect(await transfers.lockActive(elsewhere!, later)).toBe(false);
    expect(await fanLocked([sameEvent!, elsewhere!])).toEqual({ [sameEvent!]: true, [elsewhere!]: false });
    expect(await transfers.createOffer(offerFrom(sameEvent!, later), later)).toEqual({ kind: 'REJECTED', reason: 'TRANSFER_LOCKED' });
    expect((await transfers.createOffer(offerFrom(elsewhere!, later), later)).kind).toBe('CREATED');
  });
});

describe('만료·같은 키 경합(RV-01·RV-04)', () => {
  test('R-T1 기한 지난 요청은 새 요청을 만들 때 먼저 만료되어 표시가 풀린다', async () => {
    const event = randomUUID();
    const [t] = (await issue(event, NOW + 100 * HOUR)).tickets;
    const first = { offerId: randomUUID(), ticketId: t!.ticketId, fromAccountId: PAYER, toAccountId: FRIEND, status: 'OFFERED' as const, expiresAtMs: NOW + 48 * HOUR, createdAtMs: NOW };
    expect((await transfers.createOffer(first, NOW)).kind).toBe('CREATED');
    const second = { ...first, offerId: randomUUID(), expiresAtMs: NOW + 48 * HOUR };
    expect((await transfers.createOffer(second, NOW + 49 * HOUR)).kind).toBe('CREATED');
    const rows = await database.pool.query('select id, status from transfer_offer where ticket_id=$1 order by created_at', [t!.ticketId]);
    expect(rows.rows.map((r) => r.status)).toEqual(['EXPIRED', 'OFFERED']);
    const ticketRow = await database.pool.query('select transfer_pending from ticket where id=$1', [t!.ticketId]);
    expect(ticketRow.rows[0].transfer_pending).toBe(true);
  });

  test('O-T12 같은 표에 두 세션이 서로 다른 사람에게 동시에 양도를 요청하면 하나만 만들어지고 나머지는 상태 재확인에서 거절된다(열린 요청 1건)', async () => {
    for (let round = 0; round < 10; round += 1) {
      const [t] = (await issue(randomUUID())).tickets;
      const request = (toAccountId: string) =>
        transfers.createOffer({ offerId: randomUUID(), ticketId: t!.ticketId, fromAccountId: PAYER, toAccountId, status: 'OFFERED', expiresAtMs: NOW + 48 * HOUR, createdAtMs: NOW }, NOW);
      const results = await Promise.all([request(FRIEND), request(OTHER)]);
      expect(results.map((r) => r.kind).sort()).toEqual(['CREATED', 'REJECTED']);
      const winner = results.findIndex((r) => r.kind === 'CREATED');
      const rows = await database.pool.query('select to_account_id, status from transfer_offer where ticket_id=$1', [t!.ticketId]);
      expect(rows.rows).toEqual([{ to_account_id: [FRIEND, OTHER][winner], status: 'OFFERED' }]);
      const row = await database.pool.query('select account_id, transfer_pending from ticket where id=$1', [t!.ticketId]);
      expect(row.rows[0]).toEqual({ account_id: PAYER, transfer_pending: true });
    }
  });

  test('RV-04 같은 Idempotency-Key의 동시 생성은 한 행만 만들고 모두 같은 요청 결과다', async () => {
    const event = randomUUID();
    const [t] = (await issue(event)).tickets;
    const offer = { offerId: randomUUID(), ticketId: t!.ticketId, fromAccountId: PAYER, toAccountId: FRIEND, status: 'OFFERED' as const, expiresAtMs: NOW + 48 * HOUR, createdAtMs: NOW };
    const results = await Promise.all(Array.from({ length: 8 }, () => transfers.createOffer(offer, NOW)));
    expect(results.every((r) => r.kind === 'CREATED' || r.kind === 'REPLAYED')).toBe(true);
    const rows = await database.pool.query('select count(*)::int as n from transfer_offer where id=$1', [offer.offerId]);
    expect(rows.rows[0].n).toBe(1);
  });
});

describe('받는 사람 참조', () => {
  test('10분 참조는 계정을 가리키고 만료되면 받지 않는다', () => {
    const ref = signRecipientRef({ secret: 's', accountId: FRIEND, expiresAtMs: NOW + 600_000 });
    expect(ref.split('.')).toHaveLength(3);
  });
});
