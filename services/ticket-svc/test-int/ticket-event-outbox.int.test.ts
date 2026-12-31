// GAT-180 ENTRY_SCANNED·ENTRY_CLOSED Outbox 생산자 통합 시험 — 실제 PostgreSQL 18.
// 스캔 저장·입장 기록 마감과 같은 트랜잭션에 trade.tickets Outbox 행이 남는지, 같은 스캔·마감을 다시 해도 한 행인지 본다.
// 정본: docs/features/offline-gate.md §7.3 'GAT-180 마감 규칙', docs/data.md §4 Outbox, docs/api/avro/peaket/trade/TicketEvent.avsc.
import { createDatabase, ensureOutboxPartitions, fakeClock, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { DrizzleEntryCloseStore } from '../src/modules/scanner/adapters/db/drizzle-entry-close-store.js';
import { DrizzleScannerGateStore } from '../src/modules/scanner/adapters/db/drizzle-scanner-gate-store.js';
import { DrizzleTicketStore, ticketEventKeyOf, type TransferEventCodec } from '../src/modules/ticket/index.js';
import { TicketService } from '../src/modules/ticket/application/ticket-service.js';
import { newPaperKeys } from '../test/paper-ticket-key.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

const NOW = Date.parse('2026-12-03T10:00:00.000Z');
const ROLE_END_AFTER_ENDS_MS = 7_200_000;
const ACCOUNT = '0190f3a1-7c2e-7a00-8000-000000000201';
const ORDER = '0190f3a1-7c2e-7a00-8000-000000000202';
const SESSION = '0190f3a1-7c2e-7a00-8000-000000000203';
const SEAT = '0190f3a1-7c2e-7a00-8000-000000000204';
const jsonCodec: TransferEventCodec = { encode: (message) => Buffer.from(JSON.stringify(message)) };

let pg: PostgresContainer;
let database: Database;
let clock: ReturnType<typeof fakeClock>;

async function seedTicket(eventId: string, ticketId: string): Promise<void> {
  await database.pool.query(
    `insert into ticket (id, account_id, payer_account_id, order_id, event_id, seat_id, gate_zone, status, issue_generation, qr_payload, key_hash, created_at)
     values ($1, $2, $2, $3, $4, $5, '동문', 'ACTIVE', 0, $6, 'hash', now())`,
    [ticketId, ACCOUNT, ORDER, eventId, randomUUID(), `PEAKET1:${ticketId}`],
  );
}

async function outboxOf(eventId: string): Promise<{ topic: string; key: string; body: Record<string, unknown> }[]> {
  const rows = (
    await database.pool.query<{ topic: string; msg_key: string; payload: Buffer }>('select topic, msg_key, payload from outbox where msg_key = $1 order by seq', [eventId])
  ).rows;
  return rows.map((r) => ({ topic: r.topic, key: r.msg_key, body: JSON.parse(r.payload.toString()) as Record<string, unknown> }));
}

const scanOf = (eventId: string, ticketId: string) => ({
  id: randomUUID(),
  eventId,
  ticketId,
  scannerSessionId: SESSION,
  direction: 'IN' as const,
  method: 'QR' as const,
  result: 'PASS' as const,
  gateZone: '동문',
  scannedAtDevice: new Date(NOW - 1_000).toISOString(),
  knownSeq: 0,
  deviceSeq: 1,
});

beforeAll(async () => {
  pg = await startPostgres();
  database = createDatabase({ url: pg.url, applicationName: 'ticket-svc-event-outbox-int', max: 4 });
  await migrateTicket(pg.url);
  clock = fakeClock({ now: NOW });
  await ensureOutboxPartitions(database, clock, { daysAhead: 3 });
}, 180_000);

afterAll(async () => {
  await database?.close().catch(() => {});
  pg?.stop();
});

describe('GAT-180 trade.tickets Outbox(PostgreSQL)', () => {
  test('GAT-180 ③ 처음 받은 스캔은 판정과 같은 트랜잭션에 ENTRY_SCANNED 한 행을 쓴다', async () => {
    const eventId = randomUUID();
    const ticketId = randomUUID();
    await seedTicket(eventId, ticketId);
    const scan = scanOf(eventId, ticketId);
    const gate = new DrizzleScannerGateStore(database, { outboxCodec: jsonCodec, clock });
    const result = await gate.acceptScans({ eventId, deviceId: randomUUID(), sessionId: SESSION, scans: [scan], nowMs: NOW });
    expect(result.acceptedIds).toEqual([scan.id]);

    const rows = await outboxOf(eventId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.topic).toBe('trade.tickets');
    expect(rows[0]!.body).toEqual({
      ticketId,
      eventId,
      orderId: ORDER,
      accountId: ACCOUNT,
      type: 'ENTRY_SCANNED',
      scanId: scan.id,
      scanResult: 'PASS',
      reason: null,
      gateZone: '동문',
      direction: 'IN',
      scannedAt: NOW - 1_000,
      occurredAt: NOW - 1_000,
      eventKey: ticketEventKeyOf('ENTRY_SCANNED', scan.id),
    });
  });

  test('GAT-180 ④ 같은 스캔을 다시 올려도 Outbox는 한 행이고, 거부 스캔은 사유를 싣는다', async () => {
    const eventId = randomUUID();
    const ticketId = randomUUID();
    await seedTicket(eventId, ticketId);
    const gate = new DrizzleScannerGateStore(database, { outboxCodec: jsonCodec, clock });
    const scan = scanOf(eventId, ticketId);
    await gate.acceptScans({ eventId, deviceId: randomUUID(), sessionId: SESSION, scans: [scan], nowMs: NOW });
    const again = await gate.acceptScans({ eventId, deviceId: randomUUID(), sessionId: SESSION, scans: [scan], nowMs: NOW });
    expect(again.duplicateIds).toEqual([scan.id]);
    expect(await outboxOf(eventId)).toHaveLength(1);

    const rejected = scanOf(eventId, randomUUID());
    const res = await gate.acceptScans({ eventId, deviceId: randomUUID(), sessionId: SESSION, scans: [rejected], nowMs: NOW });
    expect(res.acceptedIds).toEqual([rejected.id]);
    const rows = await outboxOf(eventId);
    expect(rows).toHaveLength(2);
    expect(rows[1]!.body).toMatchObject({ type: 'ENTRY_SCANNED', scanId: rejected.id, scanResult: 'REJECT', reason: 'UNKNOWN_TICKET', ticketId: rejected.ticketId, orderId: '', accountId: '' });
  });

  test('GAT-180 ⑤ 입장 기록 마감은 ENTRY_CLOSED 한 행을 쓰고 두 번째 마감은 쓰지 않는다', async () => {
    const eventId = randomUUID();
    const ticketId = randomUUID();
    await seedTicket(eventId, ticketId);
    const endsAtMs = NOW - ROLE_END_AFTER_ENDS_MS - 1;
    const store = new DrizzleEntryCloseStore(database, { outboxCodec: jsonCodec, clock });
    const first = await store.close({ eventId, nowMs: NOW, endsAtMs, clockNow: () => NOW });
    expect(first).toEqual({ closed: true, reason: 'ALL_REPORTED', closedAtMs: NOW, unreported: 0 });
    const rows = await outboxOf(eventId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.topic).toBe('trade.tickets');
    expect(rows[0]!.body).toEqual({
      ticketId: '',
      eventId,
      orderId: '',
      accountId: '',
      type: 'ENTRY_CLOSED',
      scanId: null,
      scanResult: null,
      reason: null,
      gateZone: null,
      direction: null,
      scannedAt: null,
      occurredAt: NOW,
      eventKey: ticketEventKeyOf('ENTRY_CLOSED', eventId),
    });

    expect((await store.close({ eventId, nowMs: NOW + 60_000, endsAtMs, clockNow: () => NOW + 60_000 })).closed).toBe(false);
    expect(await outboxOf(eventId)).toHaveLength(1);
  });

  test('GAT-180 ⑦ 같은 묶음에서 늦게 올라온 더 이른 기록이 앞 기록을 내리면 Outbox도 내려간 판정으로 쓴다(C1-03)', async () => {
    const eventId = randomUUID();
    const ticketId = randomUUID();
    await seedTicket(eventId, ticketId);
    const later = { ...scanOf(eventId, ticketId), id: randomUUID(), direction: 'IN' as const, scannedAtDevice: new Date(NOW).toISOString(), deviceSeq: 2 };
    const earlier = { ...scanOf(eventId, ticketId), id: randomUUID(), direction: 'IN' as const, scannedAtDevice: new Date(NOW - 5_000).toISOString(), deviceSeq: 1 };
    const gate = new DrizzleScannerGateStore(database, { outboxCodec: jsonCodec, clock });
    const result = await gate.acceptScans({ eventId, deviceId: randomUUID(), sessionId: SESSION, scans: [later, earlier], nowMs: NOW });
    expect(result.acceptedIds).toEqual([later.id, earlier.id]);

    const rows = (await outboxOf(eventId)).filter((r) => r.body.type === 'ENTRY_SCANNED');
    expect(rows.map((r) => r.body)).toEqual([
      expect.objectContaining({ scanId: later.id, scanResult: 'REJECT', reason: 'ALREADY_IN' }),
      expect.objectContaining({ scanId: earlier.id, scanResult: 'PASS', reason: null }),
    ]);
    const stored = await database.pool.query<{ id: string; result: string; reason: string | null }>('select id, result, reason from scan_event where event_id = $1 order by scanned_at_device', [eventId]);
    expect(stored.rows).toEqual([
      { id: earlier.id, result: 'PASS', reason: null },
      { id: later.id, result: 'REJECT', reason: 'ALREADY_IN' },
    ]);
  });

  test('P-T61 ADR-0674 팬·운영자·회차 취소는 같은 트랜잭션에 REFUNDED 한 행을 쓰고, 다시 불러도 늘지 않는다', async () => {
    const store = new DrizzleTicketStore({ database, outboxCodec: jsonCodec, clock });
    const eventId = randomUUID();
    const [byFan, byOperator, byEvent, untouched] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    // 한 주문의 자리는 표마다 다르다
    for (const id of [byFan, byOperator, byEvent, untouched]) await seedTicket(eventId, id);
    const cancelAll = async () => {
      await store.cancel({ orderId: ORDER, ticketIds: [byFan], requestedByAccountId: ACCOUNT, cancellationId: fanCancel, nowMs: NOW, reason: 'USER' });
      await store.operatorCancel({ ...operator, targets: [{ ticketId: byOperator, expectedHolderAccountId: ACCOUNT }] });
      await store.eventCancel({ ...whole, targets: [{ ticketId: byEvent, cancellationId: eventCancel }] });
    };
    const [fanCancel, eventCancel] = [randomUUID(), randomUUID()];
    const operator = { approvalId: randomUUID(), fraudCaseId: randomUUID(), eventId, nowMs: NOW };
    const whole = { cancellationRequestId: randomUUID(), eventId, nowMs: NOW };
    await cancelAll();
    await cancelAll();

    const rows = await outboxOf(eventId);
    expect(rows.map((r) => [r.topic, r.body.type, r.body.ticketId, r.body.eventKey])).toEqual([byFan, byOperator, byEvent].map((id) => ['trade.tickets', 'REFUNDED', id, ticketEventKeyOf('REFUNDED', id)]));
  });

  test('GAT-180 ⑨ 이상 표시가 서면 SCAN_FLAGGED를, 처리하면 결과마다 SCAN_FLAG_RESOLVED를 한 행씩 쓴다(ADR-0689)', async () => {
    const [eventId, ticketId, lead] = [randomUUID(), randomUUID(), randomUUID()];
    await seedTicket(eventId, ticketId);
    const gate = new DrizzleScannerGateStore(database, { outboxCodec: jsonCodec, clock });
    const first = scanOf(eventId, ticketId);
    // 기기가 통과로 판정해 올린 두 번째 입장은 중복 입장 표시가 선다
    const second = { ...scanOf(eventId, ticketId), scannedAtDevice: new Date(NOW).toISOString(), deviceSeq: 2, gateZone: '서문' };
    const { flags } = await gate.acceptScans({ eventId, deviceId: randomUUID(), sessionId: SESSION, scans: [first, second], nowMs: NOW });
    expect(flags.map((f) => f.kind)).toEqual(['DUPLICATE']);
    const flagId = flags[0]!.flagId;
    await gate.resolveFlag({ eventId, flagId, status: 'SUSPECT', resolvedBy: lead, nowMs: NOW + 60_000 });

    const noScan = { scanId: null, scanResult: null, reason: null, direction: null, scannedAt: null };
    const rows = (await outboxOf(eventId)).filter((r) => r.body.type !== 'ENTRY_SCANNED');
    expect(rows.map((r) => r.body)).toEqual([
      // 게이트 구역은 찍은 문(서문)이 아니라 그 표의 구역이다. 현장 목록과 같은 자리에 센다
      { ticketId, eventId, orderId: ORDER, accountId: ACCOUNT, type: 'SCAN_FLAGGED', ...noScan, gateZone: '동문', occurredAt: NOW, eventKey: ticketEventKeyOf('SCAN_FLAGGED', flagId) },
      { ticketId, eventId, orderId: ORDER, accountId: ACCOUNT, type: 'SCAN_FLAG_RESOLVED', ...noScan, gateZone: null, occurredAt: NOW + 60_000, eventKey: ticketEventKeyOf('SCAN_FLAG_RESOLVED', `${flagId}:SUSPECT`) },
    ]);
  });

  test('GAT-180 ⑩ 양도 회수는 같은 트랜잭션에 TICKET_RECLAIMED 한 행을 쓰고, 다시 보내거나 건너뛴 회수는 쓰지 않는다(ADR-0689)', async () => {
    const [eventId, ticketId, payer, approvalId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await seedTicket(eventId, ticketId);
    // 입장 시작 전이어야 회수한다
    await database.pool.query('update ticket set payer_account_id = $2, event_starts_at = $3 where id = $1', [ticketId, payer, new Date(NOW + 7 * 86_400_000)]);
    const store = new DrizzleTicketStore({ database, clock, outboxCodec: jsonCodec });
    const input = { approvalId, ticketId, expectedPayerAccountId: payer, expectedHolderAccountId: ACCOUNT, nowMs: NOW };
    expect((await store.reclaimTransfer(input)).result).toBe('RECLAIMED');
    await store.reclaimTransfer(input);
    expect((await store.reclaimTransfer({ ...input, approvalId: randomUUID() })).result).toBe('SKIPPED_NOT_TRANSFERRED');
    const rows = await outboxOf(eventId);
    expect(rows.map((r) => r.body)).toEqual([
      expect.objectContaining({ type: 'TICKET_RECLAIMED', ticketId, orderId: ORDER, accountId: payer, gateZone: null, occurredAt: NOW, eventKey: ticketEventKeyOf('TICKET_RECLAIMED', approvalId) }),
    ]);
  });

  describe('F-04-23 ADR-0670 발권과 무효의 사건', () => {
    const issuing = () => {
      const service = new TicketService({ store: new DrizzleTicketStore({ database, outboxCodec: jsonCodec, clock }), clock, paperSigner: newPaperKeys().signer });
      const order = { orderId: randomUUID(), eventId: randomUUID() };
      return { service, ...order, issue: (seats: number, issueGeneration = 1) => service.issue({ ...order, payerAccountId: ACCOUNT, seatIds: Array.from({ length: seats }, () => randomUUID()), issueGeneration }) };
    };
    const lifecycle = async (eventId: string) => (await outboxOf(eventId)).filter((r) => r.body.type === 'ISSUED' || r.body.type === 'VOIDED').map((r) => `${String(r.body.type)} ${String(r.body.ticketId)}`);
    const said = (type: 'ISSUED' | 'VOIDED', ids: readonly (string | undefined)[]) => ids.map((id) => `${type} ${id}`);
    const enter = (eventId: string, ticketId: string) => new DrizzleScannerGateStore(database, { outboxCodec: jsonCodec, clock }).acceptScans({ eventId, deviceId: randomUUID(), sessionId: SESSION, scans: [scanOf(eventId, ticketId)], nowMs: NOW });

    test('F-04-23 발권은 표마다 ISSUED 한 줄이고, 같은 요청이 겹치거나 다시 와도 늘지 않는다', async () => {
      const t = issuing();
      const seatIds = [randomUUID(), randomUUID()];
      const request = { orderId: t.orderId, eventId: t.eventId, payerAccountId: ACCOUNT, seatIds, issueGeneration: 1 };
      const answers = await Promise.all(Array.from({ length: 4 }, () => t.service.issue(request)));
      const ids = answers[0]!.tickets.map((x) => x.ticketId);
      await t.service.issue(request);
      expect((await lifecycle(t.eventId)).sort()).toEqual(said('ISSUED', ids).sort());
      expect((await outboxOf(t.eventId))[0]).toMatchObject({ topic: 'trade.tickets', key: t.eventId, body: { orderId: t.orderId, accountId: ACCOUNT, eventKey: ticketEventKeyOf('ISSUED', (await outboxOf(t.eventId))[0]!.body.ticketId as string) } });
    });

    test('F-04-23 다시 뽑기는 앞 세대를 무효로, 새 세대를 발권으로 남기고, 다시 불러도 늘지 않는다', async () => {
      const t = issuing();
      const paper = (issueGeneration: number) => t.service.issue({ orderId: t.orderId, eventId: t.eventId, payerAccountId: '', seatIds: [SEAT], issueGeneration, paper: true });
      const old = (await paper(1)).tickets[0]!.ticketId;
      const reissue = async () => {
        await t.service.voidBeforeEntry({ orderId: t.orderId, eventId: t.eventId, issueGeneration: 1 });
        return (await paper(2)).tickets[0]!.ticketId;
      };
      const fresh = await reissue();
      expect(await reissue()).toBe(fresh);
      expect(await lifecycle(t.eventId)).toEqual([...said('ISSUED', [old]), ...said('VOIDED', [old]), ...said('ISSUED', [fresh])]);
      // 종이 표는 주인 계정이 없다
      expect((await outboxOf(t.eventId)).map((r) => r.body.accountId)).toEqual(['', '', '']);
    });

    test('F-04-23 발권 막기는 아직 끝나지 않은 표만 VOIDED로 남기고, 다시 막아도 늘지 않으며, 막힌 주문의 발권은 아무것도 남기지 않는다', async () => {
      const t = issuing();
      const [refunded, left] = (await t.issue(2)).tickets.map((x) => x.ticketId);
      await t.service.cancel({ orderId: t.orderId, ticketIds: [refunded!], requestedByAccountId: ACCOUNT, cancellationId: randomUUID(), nowMs: NOW, reason: 'USER' });
      for (let n = 0; n < 2; n += 1) await t.service.blockIssue({ orderId: t.orderId, reason: 'COMPENSATED' });
      await expect(t.issue(1, 2)).rejects.toThrow();
      expect((await lifecycle(t.eventId)).sort()).toEqual([...said('ISSUED', [refunded, left]), ...said('VOIDED', [left])].sort());
    });

    test('F-04-23 공연이 시작된 뒤의 취소와 입장한 표의 무효도 VOIDED 한 줄씩이고, 발권에서 무효를 뺀 수가 무효가 아닌 표의 수와 같다', async () => {
      const t = issuing();
      const ids = (await t.issue(3)).tickets.map((x) => x.ticketId);
      const [cancelled, entered] = ids;
      await database.pool.query('update ticket set event_starts_at = $2 where event_id = $1', [t.eventId, new Date(NOW - 60_000)]);
      await enter(t.eventId, entered!);
      const cancellationId = randomUUID();
      for (let n = 0; n < 2; n += 1) {
        expect(await t.service.cancel({ orderId: t.orderId, ticketIds: [cancelled!], requestedByAccountId: ACCOUNT, cancellationId, nowMs: NOW, reason: 'USER' })).toEqual([{ ticketId: cancelled, result: 'REFUND_AFTER_CLOSE' }]);
        await t.service.voidOrderTickets({ orderId: t.orderId, eventId: t.eventId, issueGeneration: 1, ticketIds: [entered!] });
      }
      const events = await lifecycle(t.eventId);
      expect(events.toSorted()).toEqual([...said('ISSUED', ids), ...said('VOIDED', [cancelled, entered])].sort());
      const valid = await database.pool.query<{ n: number }>("select count(*)::int n from ticket where event_id = $1 and status <> 'VOIDED'", [t.eventId]);
      expect(events.filter((e) => e.startsWith('ISSUED')).length - events.filter((e) => e.startsWith('VOIDED')).length).toBe(valid.rows[0]!.n);
    });
  });

  test('GAT-180 ⑧ Outbox 쓰기가 실패하면 스캔 저장도 같은 트랜잭션에서 되돌아간다', async () => {
    const eventId = randomUUID();
    const ticketId = randomUUID();
    await seedTicket(eventId, ticketId);
    const scan = scanOf(eventId, ticketId);
    // 이 시험 파일의 DB에서만 Outbox를 없애 쓰기 실패를 만든다. 스캔 저장이 먼저 커밋되면 기록이 남는다
    await database.pool.query('drop table outbox cascade');
    const gate = new DrizzleScannerGateStore(database, { outboxCodec: jsonCodec, clock });
    await expect(gate.acceptScans({ eventId, deviceId: randomUUID(), sessionId: SESSION, scans: [scan], nowMs: NOW })).rejects.toThrow();
    const stored = await database.pool.query<{ n: number }>('select count(*)::int as n from scan_event where event_id = $1', [eventId]);
    expect(stored.rows[0]!.n).toBe(0);
  });
});
