// 매표소 종이 표의 실제 PostgreSQL 통합 시험(ADR-0648, docs/features/box-office.md §7·§9, 마이그레이션 0045·0046).
// 계약은 test/paper-ticket-store-contract.ts를 메모리 저장소와 함께 쓰고, 여기서는 계정 검사, TICKET_ISSUED 변경분, 스캔 판정, 무효와 스캔의 경합을 더 본다.
import { createDatabase, ensureOutboxPartitions, fakeClock, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { DrizzleScannerGateStore } from '../src/modules/scanner/adapters/db/drizzle-scanner-gate-store.js';
import type { ScanEventInput } from '../src/modules/scanner/domain/scanner-gate.js';
import { DrizzleDeviceKeyStore } from '../src/modules/ticket/adapters/db/drizzle-device-key-store.js';
import { DrizzleTicketStore } from '../src/modules/ticket/adapters/db/drizzle-ticket-store.js';
import { DrizzleTransferStore } from '../src/modules/ticket/adapters/db/drizzle-transfer-store.js';
import { DrizzleWalletReminderCandidateRepository } from '../src/modules/ticket/adapters/db/drizzle-wallet-reminder-candidates.js';
import { TicketService } from '../src/modules/ticket/application/ticket-service.js';
import type { TicketRecord } from '../src/modules/ticket/domain/ticket.js';
import { newPaperKeys } from '../test/paper-ticket-key.js';
import { PAPER_NOW, paperTicketStoreContract } from '../test/paper-ticket-store-contract.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const DEVICE = randomUUID();
const clock = fakeClock({ now: PAPER_NOW });
const { signer, publicKeys } = newPaperKeys();
let pg: PostgresContainer;
let database: Database;
let gate: DrizzleScannerGateStore;
let store: DrizzleTicketStore;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateTicket(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'ticket-svc-paper', max: 8 });
  await ensureOutboxPartitions(database, clock, { daysAhead: 3 });
  gate = new DrizzleScannerGateStore(database, { clock });
  store = new DrizzleTicketStore({ database, changes: gate, deviceKeys: new DrizzleDeviceKeyStore({ database, changes: gate }), clock });
}, 180_000);
afterAll(async () => {
  await database?.close().catch(() => {});
  pg?.stop();
});

const scanOf = (t: TicketRecord, over: Partial<ScanEventInput> = {}): ScanEventInput => ({
  id: randomUUID(),
  eventId: t.eventId,
  ticketId: t.ticketId,
  scannerSessionId: randomUUID(),
  direction: 'IN',
  method: 'QR',
  result: 'PASS',
  gateZone: t.gateZone,
  keyId: publicKeys[0]!.keyId,
  scannedAtDevice: new Date(PAPER_NOW).toISOString(),
  knownSeq: 0,
  deviceSeq: 1,
  ...over,
});
const accept = (scan: ScanEventInput) =>
  gate.acceptScans({ eventId: scan.eventId, deviceId: DEVICE, placements: [{ gateZone: '동문', mode: 'IN' }], sessionId: scan.scannerSessionId, scans: [scan], nowMs: PAPER_NOW });
const savedScan = async (id: string) => (await database.pool.query('select result, reason, flag from scan_event where id = $1', [id])).rows[0];
const sell = async (over: object = {}) =>
  (
    await new TicketService({ store, clock, paperSigner: signer }).issue({
      orderId: randomUUID(),
      eventId: randomUUID(),
      payerAccountId: '',
      paper: true,
      seatIds: [randomUUID()],
      seatLabels: ['R구역 1열 1번'],
      gateZones: ['동문'],
      issueGeneration: 1,
      ...over,
    })
  ).tickets[0]!;

paperTicketStoreContract('PostgreSQL', () => ({
  store,
  signer,
  enter: async (t) => {
    await accept(scanOf(t));
  },
}));

describe('매표소 종이 표(PostgreSQL)', () => {
  test('BX-T6 ⑨ 종이 표만 계정이 비고, 온라인 표의 계정이 비거나 종이 표에 계정이 있으면 저장하지 못한다', async () => {
    const insert = (paper: boolean, account: string | null, payer: string | null) =>
      database.pool.query(
        `insert into ticket (id, account_id, payer_account_id, paper, order_id, event_id, seat_id, status, issue_generation, qr_payload, key_hash, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, 'ISSUED', 1, 'qr', 'hash', now())`,
        [randomUUID(), account, payer, paper, randomUUID(), randomUUID(), randomUUID()],
      );
    for (const [paper, account, payer] of [
      [false, null, null],
      [false, randomUUID(), null],
      [true, randomUUID(), randomUUID()],
      [true, null, randomUUID()],
    ] as const) {
      await expect(insert(paper, account, payer)).rejects.toMatchObject({ code: '23514', constraint: 'ticket_paper_account_check' });
    }
    await insert(true, null, null);
    await insert(false, randomUUID(), randomUUID());
  });

  test('RS-T12 ③ 초대권은 목록과 변경분에 초대로 남고, 계정이 있는 표는 초대로 저장하지 못한다', async () => {
    const t = await sell({ invitation: true });
    const { eventId } = t;
    const paid = await sell({ eventId });
    const { tickets } = await gate.package({ eventId, nowMs: PAPER_NOW });
    expect(new Map(tickets.map((x) => [x.ticketId, x.invitation]))).toEqual(new Map([[t.ticketId, true], [paid.ticketId, undefined]]));
    expect((await gate.changes({ eventId, after: 0, limit: 10 })).changes.map((c) => c.payload.invitation)).toEqual([true, undefined]);
    await expect(database.pool.query('update ticket set paper = false, account_id = $2, payer_account_id = $2 where id = $1', [t.ticketId, randomUUID()])).rejects.toMatchObject({ code: '23514', constraint: 'ticket_invitation_check' });
  });

  test('BX-T7 ⑨ 발권과 같은 트랜잭션에 TICKET_ISSUED가 남고 목록에도 든다. 달 파티션과 DEFAULT 파티션 모두 새 종류를 받는다', async () => {
    // UUIDv7이 아닌 회차는 DEFAULT 파티션, 이번 달에 만든 회차는 달 파티션에 든다
    const month = `${Date.now().toString(16).padStart(12, '0')}`;
    const events = [randomUUID(), `${month.slice(0, 8)}-${month.slice(8)}-7000-8000-${randomUUID().slice(-12)}`];
    for (const eventId of events) {
      const t = await sell({ eventId });
      const { changes } = await gate.changes({ eventId, after: 0, limit: 10 });
      expect(changes).toEqual([
        { seq: 1, kind: 'TICKET_ISSUED', payload: { v: 1, ticketId: t.ticketId, gateZone: '동문', seatLabel: 'R구역 1열 1번', status: 'ISSUED', version: 0, paper: true } },
      ]);
      const listed = await gate.package({ eventId, nowMs: PAPER_NOW });
      expect(listed.tickets).toEqual([{ ticketId: t.ticketId, gateZone: '동문', seatLabel: 'R구역 1열 1번', status: 'ISSUED', keys: [] }]);
      expect(listed.versionVector).toMatchObject({ seq: 1, ticketSeq: 1 });
    }
    const partitions = await database.pool.query('select tableoid::regclass::text as name from scanner_change where event_id = any($1::uuid[]) group by 1', [events]);
    expect(partitions.rows.map((r: { name: string }) => r.name).sort()).toEqual([expect.stringMatching(/_default$/), expect.stringMatching(/_p\d{6}$/)]);
  });

  test('BX-T7 ⑩ 종이 표의 스캔 기록을 모르는 키로 되돌리지 않는다. BX-T8 ⑤ 두 스캐너가 통과시키면 뒤 기록이 중복이다', async () => {
    const t = await sell();
    const [first, second] = [scanOf(t), scanOf(t, { scannedAtDevice: new Date(PAPER_NOW + 5_000).toISOString(), deviceSeq: 2 })];
    expect((await accept(first)).flags).toEqual([]);
    expect(await savedScan(first.id)).toEqual({ result: 'PASS', reason: null, flag: 'NONE' });
    expect((await accept(second)).flags.map((f) => f.kind)).toEqual(['DUPLICATE']);
    expect(await savedScan(second.id)).toEqual({ result: 'REJECT', reason: 'ALREADY_IN', flag: 'DUPLICATE' });
  });

  test('BX-T8 ⑥ 무효로 하기와 입장 기록이 겹치면 하나만 이긴다: 무효로 했으면 입장이 취소 뒤 입장이고, 입장했으면 표가 그대로다', async () => {
    for (let round = 0; round < 10; round += 1) {
      const t = await sell();
      const scan = scanOf(t);
      const [voided] = await Promise.all([store.voidBeforeEntry({ orderId: t.orderId, eventId: t.eventId, issueGeneration: 1, nowMs: PAPER_NOW }), accept(scan)]);
      const { rows } = await database.pool.query('select status from ticket where id = $1', [t.ticketId]);
      const saved = await savedScan(scan.id);
      if (voided.voided === 1) {
        expect(rows).toEqual([{ status: 'VOIDED' }]);
        expect(saved.flag).toBe('AFTER_CANCEL');
      } else {
        expect(voided).toEqual({ voided: 0, alreadyEntered: 1 });
        expect(rows).toEqual([{ status: 'ISSUED' }]);
        expect(saved).toEqual({ result: 'PASS', reason: null, flag: 'NONE' });
      }
    }
  });

  test('BX-T6 ⑩ 종이 표는 월렛 안내 후보·양도·기기 키 등록에 나오지 않는다', async () => {
    const t = await sell();
    const account = randomUUID();
    expect(await new DrizzleWalletReminderCandidateRepository(database).list(t.eventId, null, 10)).toEqual({ tickets: [], nextCursor: null });
    const transfers = new DrizzleTransferStore({ database, clock });
    expect(await transfers.ticket(t.ticketId)).toBeUndefined();
    expect(
      await transfers.createOffer({ offerId: randomUUID(), ticketId: t.ticketId, fromAccountId: account, toAccountId: randomUUID(), status: 'OFFERED', expiresAtMs: PAPER_NOW + 1_000, createdAtMs: PAPER_NOW }, PAPER_NOW),
    ).toEqual({ kind: 'REJECTED', reason: 'NOT_HOLDER' });
    expect(await transfers.returnToPayer({ ticketId: t.ticketId, accountId: account, nowMs: PAPER_NOW, idempotencyKey: randomUUID() })).toEqual({ kind: 'REJECTED', reason: 'NOT_FOUND' });
    expect(await transfers.lockActive(t.ticketId, PAPER_NOW)).toBe(false);
    const registered = await new DrizzleDeviceKeyStore({ database }).register({ ticketId: t.ticketId, accountId: account, keyId: new Uint8Array(8), publicKey: new Uint8Array(33), reason: 'ISSUE', nowMs: PAPER_NOW, reauthVerified: true });
    expect(registered).toEqual({ kind: 'NOT_HOLDER' });
  });
});
