// 온라인 표를 종이로 바꾸기의 실제 PostgreSQL 통합 시험(ADR-0708, docs/features/box-office.md §7.4, 마이그레이션 0054·0055).
// 계약은 test/paper-exchange-store-contract.ts를 메모리 저장소와 함께 쓰고, 여기서는 키 폐기·스캐너 변경분·기록·기기 전환과의 맞물림을 더 본다.
import { createDatabase, ensureOutboxPartitions, fakeClock, type Database } from '@peaket/platform';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { DrizzleScannerGateStore } from '../src/modules/scanner/adapters/db/drizzle-scanner-gate-store.js';
import { DrizzleAdmissionDeviceStore } from '../src/modules/ticket/adapters/db/drizzle-admission-device-store.js';
import { DrizzleDeviceKeyStore } from '../src/modules/ticket/adapters/db/drizzle-device-key-store.js';
import { DrizzlePaperExchangeStore } from '../src/modules/ticket/adapters/db/drizzle-paper-exchange-store.js';
import { DrizzleTicketStore } from '../src/modules/ticket/adapters/db/drizzle-ticket-store.js';
import { DrizzleWalletReminderCandidateRepository } from '../src/modules/ticket/adapters/db/drizzle-wallet-reminder-candidates.js';
import { TicketService } from '../src/modules/ticket/application/ticket-service.js';
import type { TicketRecord } from '../src/modules/ticket/domain/ticket.js';
import { EXCHANGE_NOW, paperExchangeStoreContract, STAFF } from '../test/paper-exchange-store-contract.js';
import pg from 'pg';
import { newPaperKeys } from '../test/paper-ticket-key.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const clock = fakeClock({ now: EXCHANGE_NOW });
const { signer, publicKeys } = newPaperKeys();
let container: PostgresContainer;
let database: Database;
let gate: DrizzleScannerGateStore;
let keys: DrizzleDeviceKeyStore;
let tickets: DrizzleTicketStore;
let store: DrizzlePaperExchangeStore;

beforeAll(async () => {
  container = await startPostgres();
  await migrateTicket(container.url);
  database = createDatabase({ url: container.url, applicationName: 'ticket-svc-paper-exchange', max: 8 });
  await ensureOutboxPartitions(database, clock, { daysAhead: 3 });
  gate = new DrizzleScannerGateStore(database, { clock });
  keys = new DrizzleDeviceKeyStore({ database, changes: gate });
  tickets = new DrizzleTicketStore({ database, changes: gate, deviceKeys: keys, clock });
  store = new DrizzlePaperExchangeStore({ database, changes: gate, deviceKeys: keys, clock });
}, 180_000);
afterAll(async () => {
  await database?.close().catch(() => {});
  container?.stop();
});

const accept = (t: TicketRecord, over: { paperIssuedAtMs?: number; scannedAtMs?: number } = {}) => {
  const id = randomUUID();
  const scannerSessionId = randomUUID();
  const scan = {
    id,
    eventId: t.eventId,
    ticketId: t.ticketId,
    scannerSessionId,
    direction: 'IN' as const,
    method: 'QR' as const,
    result: 'PASS' as const,
    gateZone: t.gateZone,
    keyId: publicKeys[0]!.keyId,
    ...(over.paperIssuedAtMs === undefined ? {} : { qrTimestamp: new Date(over.paperIssuedAtMs).toISOString() }),
    scannedAtDevice: new Date(over.scannedAtMs ?? EXCHANGE_NOW).toISOString(),
    knownSeq: 0,
    deviceSeq: 1,
  };
  return gate.acceptScans({ eventId: t.eventId, deviceId: STAFF.deviceId, placements: [{ gateZone: '동문', mode: 'IN' }], sessionId: scannerSessionId, scans: [scan], nowMs: EXCHANGE_NOW });
};
const query = async <T extends object>(sql: string, args: unknown[]) => (await database.pool.query<T>(sql, args)).rows;
/** 앱 역할은 기록과 Outbox를 넣기만 하고 읽지 못한다. 주인으로 읽는다 */
const asOwner = async <T extends object>(sql: string, args: unknown[] = []) => {
  const owner = new pg.Client({ connectionString: container.url });
  await owner.connect();
  return (await owner.query<T>(sql, args).finally(() => owner.end())).rows;
};

paperExchangeStoreContract('PostgreSQL', () => ({
  tickets,
  store,
  signer,
  // 계정이 있는 표의 입장 기록. 예외 통과로 남겨 휴대폰 키를 따로 등록하지 않는다
  enter: async (t) => {
    await query(`insert into scan_event (id, event_id, ticket_id, scanner_device_id, scanner_session_id, direction, method, result, scanned_at_device, known_seq, device_seq, received_at, flag, gate_zone)
      values ($1, $2, $3, $4, $5, 'IN', 'OVERRIDE', 'PASS', $6, 0, 1, $6, 'NONE', '동문')`, [randomUUID(), t.eventId, t.ticketId, STAFF.deviceId, randomUUID(), new Date(EXCHANGE_NOW)]);
  },
  handOver: async (t, toAccountId) => {
    await query('update ticket set account_id = $2 where id = $1', [t.ticketId, toAccountId]);
  },
  offerTransfer: async (t) => {
    await query(`update ticket set status = 'TRANSFER_PENDING', transfer_pending = true where id = $1`, [t.ticketId]);
  },
  announced: async (orderId) => {
    const rows = await asOwner<{ payload: Buffer }>(`select payload from outbox where topic = 'trade.tickets'`);
    const events = rows.map((r) => JSON.parse(r.payload.toString('utf8')) as Record<string, unknown>);
    return events.filter((e) => e.type === 'EXCHANGED_TO_PAPER' && e.orderId === orderId).map((e) => ({ ticketId: String(e.ticketId), accountId: String(e.accountId), occurredAtMs: Number(e.occurredAt) }));
  },
}));

describe('종이로 바꾼 표와 키·스캐너(PostgreSQL)', () => {
  async function ticketWithPhone() {
    const [orderId, eventId, accountId] = [randomUUID(), randomUUID(), randomUUID()];
    const service = new TicketService({ store: tickets, clock });
    const [ticket] = (await service.issue({ orderId, eventId, payerAccountId: accountId, seatIds: [randomUUID()], seatLabels: ['R구역 1열 1번'], gateZones: ['동문'], issueGeneration: 0, eventStartsAtMs: EXCHANGE_NOW + 3 * 86_400_000 })).tickets;
    const devices = new DrizzleAdmissionDeviceStore({ database, changes: gate });
    const phone = (n: number) => ({ accountId, deviceId: randomUUID(), clientDeviceId: `phone-${String(n).padStart(16, '0')}`, keyId: new Uint8Array(randomBytes(8)), publicKey: new Uint8Array(randomBytes(33)), name: `휴대폰 ${n}`, platform: 'mobile' as const, nowMs: EXCHANGE_NOW });
    await devices.register(phone(1));
    const exchange = (nowMs = EXCHANGE_NOW, reissue = false) => store.exchange({ orderId, eventId, ticketIds: [ticket!.ticketId], actor: STAFF, nowMs, ...(reissue ? { reissueReason: 'LOST' as const } : {}) });
    const confirm = () => store.confirmPrint({ eventId, ticketIds: [ticket!.ticketId], actor: STAFF, nowMs: EXCHANGE_NOW });
    const activeKeys = async () => (await query('select 1 from device_key where ticket_id = $1 and revoked_at is null', [ticket!.ticketId])).length;
    return { orderId, eventId, accountId, ticket: ticket!, devices, phone, exchange, confirm, activeKeys };
  }

  test('BX-T26 ⑤ 휴대폰 키를 폐기해 스캐너에 알리고, 입장 기기를 바꿔도 종이로 바꾼 표에는 다시 잇지 않는다', async () => {
    const t = await ticketWithPhone();
    expect(await t.activeKeys()).toBe(1);
    const before = (await gate.changes({ eventId: t.eventId, after: 0, limit: 100 })).lastSeq;
    await t.exchange();
    expect(await t.activeKeys()).toBe(0);
    const { changes } = await gate.changes({ eventId: t.eventId, after: before, limit: 100 });
    expect(changes.map((c) => c.kind)).toEqual(['KEY_REVOKED', 'TICKET_STATUS']);
    expect(changes[1]!.payload).toMatchObject({ v: 1, ticketId: t.ticket.ticketId, status: 'ISSUED', version: 1, paperValidFrom: '2026-12-31T08:00:00.000Z' });
    await t.devices.register(t.phone(2));
    expect(await t.activeKeys()).toBe(0);
    const listed = await gate.package({ eventId: t.eventId, nowMs: EXCHANGE_NOW });
    expect(listed.tickets.map((x) => [x.keys, x.paperValidFrom])).toEqual([[[], '2026-12-31T08:00:00.000Z']]);
    // 월렛을 열라는 안내도 보내지 않는다
    expect((await new DrizzleWalletReminderCandidateRepository(database).list(t.eventId, null, 10)).tickets).toEqual([]);
  });

  test('BX-T26 ⑥ 바꾼 사람·기기·시각과 다시 뽑은 까닭이 기록에 남는다', async () => {
    const t = await ticketWithPhone();
    await t.exchange();
    await t.exchange();
    await t.confirm();
    await t.exchange(EXCHANGE_NOW + 60_000, true);
    const rows = await asOwner('select action, reason, staff_account_id, scanner_device_id from paper_exchange_log where ticket_id = $1 order by created_at, action', [t.ticket.ticketId]);
    const who = { staff_account_id: STAFF.staffAccountId, scanner_device_id: STAFF.deviceId };
    expect(rows).toEqual([
      { action: 'EXCHANGED', reason: null, ...who },
      { action: 'PRINTED', reason: null, ...who },
      { action: 'REISSUED', reason: 'LOST', ...who },
    ]);
  });

  test('BX-T27 ③ 지금 종이의 기록은 입장으로 세고, 다시 뽑은 뒤 끊긴 스캐너가 통과시킨 옛 종이에는 표시를 단다', async () => {
    const current = await ticketWithPhone();
    await current.exchange();
    expect((await accept(current.ticket, { paperIssuedAtMs: EXCHANGE_NOW, scannedAtMs: EXCHANGE_NOW + 1_000 })).flags).toEqual([]);
    const old = await ticketWithPhone();
    await old.exchange();
    await old.confirm();
    await old.exchange(EXCHANGE_NOW + 60_000, true);
    const flagged = await accept(old.ticket, { paperIssuedAtMs: EXCHANGE_NOW - 500, scannedAtMs: EXCHANGE_NOW + 120_000 });
    expect(flagged.flags.map((f) => f.kind)).toEqual(['STALE_VERSION']);
    expect(await query('select result from scan_event where ticket_id = $1', [old.ticket.ticketId])).toEqual([{ result: 'PASS' }]);
  });

  test('BX-T25 ⑩ 입장 기록과 바꾸기가 겹치면 하나가 먼저 끝난다. 둘 다 되더라도 들어간 표의 종이는 다시 나오지 않는다', async () => {
    const t = await ticketWithPhone();
    const [exchanged] = await Promise.all([t.exchange(), accept(t.ticket, { paperIssuedAtMs: EXCHANGE_NOW })]);
    const after = await t.exchange();
    expect(['EXCHANGED', 'BLOCKED']).toContain(exchanged.kind);
    const [entry] = await query<{ result: string }>('select result from scan_event where ticket_id = $1', [t.ticket.ticketId]);
    expect(after.kind).toBe(entry!.result === 'PASS' ? 'BLOCKED' : 'EXCHANGED');
  });
});
