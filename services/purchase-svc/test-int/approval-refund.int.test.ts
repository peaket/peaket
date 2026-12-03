// F-06-3 T1 승인된 예외 환불 실행의 실제 PostgreSQL 18 시험(구현 담당, 2026-12-02).
// 정본: docs/features/transfer-refund.md §3.2·§7.2, POL-038 ①②⑧, docs/data.md approval_refund·order_cancellation,
// docs/api/openapi.yaml ApprovalRequest.kind. 실제 Drizzle 저장소로 금액·상태 전이·409·멱등·부분 환불·입장 뒤 환급 시각을 본다.
// ticket-svc·payment-svc는 기록 대역이다(이 시험은 purchase DB 기록과 실행 경계만 본다).
import { randomUUID } from 'node:crypto';
import { createDatabase, ensureOutboxPartitions, fakeClock, type Database } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { DrizzleOrderStore } from '../src/modules/booking/index.js';
import { MemorySeatMap } from '../src/modules/inventory/index.js';
import {
  ApprovalRefunds,
  DrizzleCancellationOrders,
  DrizzleCancellationWrites,
  ENTRY_CLOSE_SAFE_MS,
  type PaymentCancellations,
  type TicketCancellations,
} from '../src/modules/refund/index.js';
import { migratePurchase } from '../scripts/migrate.mjs';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-02T10:00:00+09:00');
const DAY = 86_400_000;
const HOUR = 3_600_000;
const PRICE = 33_333;

let server: PostgresContainer | undefined;
let database: Database;
let admin: Database;
let seatMap: MemorySeatMap;
const clock = { now: () => NOW, monotonicMs: () => NOW };

beforeAll(async () => {
  server = await startPostgres();
  await migratePurchase(server.url);
  database = createDatabase({ url: server.url, profile: 'general', max: 8, applicationName: 'f063-approval-refund' });
  admin = createDatabase({ url: server.url, profile: 'general', max: 4, applicationName: 'f063-approval-refund-admin' });
  // Outbox 일 파티션은 마이그레이션 뒤 실행기가 실제 시계로 만든다(docs/devops.md §7.2, docs/data.md Outbox 일 파티션). 이 파일의 시계(NOW) 날의 파티션을 따로 만든다
  await ensureOutboxPartitions(admin, clock);
  seatMap = new MemorySeatMap();
});

afterAll(async () => {
  await Promise.allSettled([database?.close(), admin?.close()]);
  server?.stop();
});

beforeEach(async () => {
  await admin.pool.query('delete from approval_refund');
  await admin.pool.query('delete from order_cancellation');
  await admin.pool.query('delete from order_item');
  await admin.pool.query('delete from order_event');
  await admin.pool.query('delete from purchase_order');
});

interface World {
  eventId: string;
  orderId: string;
  accountId: string;
  ticketId: string;
  seats: { seatId: string; ticketId: string; price: number }[];
  eventStartsAtMs: number;
  entryOpensAtMs?: number;
}

/** 회차 설정·주문·이력·항목을 넣는다(주문 상태는 CONFIRMED, 항목마다 티켓 ID) */
async function world(o: { prices?: number[]; entryOpensAtMs?: number; eventStartsAtMs?: number } = {}): Promise<World> {
  const eventId = randomUUID();
  const orderId = randomUUID();
  const accountId = randomUUID();
  const prices = o.prices ?? [PRICE];
  const eventStartsAtMs = o.eventStartsAtMs ?? NOW + 7 * DAY;
  const saleEndsAtMs = eventStartsAtMs - DAY;
  const seats = prices.map((price) => ({ seatId: randomUUID(), ticketId: randomUUID(), price }));
  seatMap.put(
    {
      eventId,
      layoutVersion: 'v1',
      seatCount: 10,
      perAccountLimit: 4,
      saleEndsAtMs,
      tierPrices: { R: Math.max(...prices) },
      ...(o.entryOpensAtMs !== undefined ? { entryOpensAtMs: o.entryOpensAtMs } : {}),
    },
    seats.map((s, index) => ({ seatId: s.seatId, index, sectionId: 'A', sectionIndex: 0, seatOffset: index, tierId: 'R' })),
  );
  const amount = prices.reduce((sum, p) => sum + p, 0);
  const bookedAt = new Date(NOW - 12 * DAY);
  const client = await admin.pool.connect();
  try {
    await client.query('begin');
    await client.query(
      `insert into purchase_order (id, account_id, event_id, status, amount, event_seq, idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
       values ($1, $2, $3, 'CONFIRMED', $4, 1, $5, 'v1', 'PICK', $6, $7, 'ps-f063')`,
      [orderId, accountId, eventId, amount, randomUUID(), bookedAt, randomUUID()],
    );
    await client.query(
      `insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at)
       values ($1, 1, null, 'CONFIRMED', 'T1', 'test', $2)`,
      [orderId, bookedAt],
    );
    for (let i = 0; i < seats.length; i += 1) {
      await client.query(
        `insert into order_item (order_id, line_no, seat_id, tier, section_id, unit_price, ticket_id)
         values ($1, $2, $3, 'R', 'A', $4, $5)`,
        [orderId, i + 1, seats[i]!.seatId, seats[i]!.price, seats[i]!.ticketId],
      );
    }
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  return { eventId, orderId, accountId, ticketId: seats[0]!.ticketId, seats, eventStartsAtMs, ...(o.entryOpensAtMs !== undefined ? { entryOpensAtMs: o.entryOpensAtMs } : {}) };
}

async function seedCancellation(w: World, o: { ticketId?: string; refundAmount: number; status: string; reason?: string }): Promise<string> {
  const cancellationId = randomUUID();
  await admin.pool.query(
    `insert into order_cancellation (id, order_id, ticket_id, reason, days_before, within_24h, deduction_bp, deduction_amount, refund_amount, status, created_at, status_changed_at)
     values ($1, $2, $3, $4, 0, false, 0, 0, $5, $6, now(), now())`,
    [cancellationId, w.orderId, o.ticketId ?? w.ticketId, o.reason ?? 'USER', o.refundAmount, o.status],
  );
  return cancellationId;
}

function harness() {
  const orders = new DrizzleCancellationOrders(database, seatMap);
  const writes = new DrizzleCancellationWrites(database, new DrizzleOrderStore({ clock }));
  const ticketCalls: unknown[] = [];
  const paymentCalls: { amount: number; cancellationId: string; orderId: string; reason: string }[] = [];
  const tickets: TicketCancellations = {
    async cancel(q) {
      ticketCalls.push({ ...q });
      return 'REFUND_NOW';
    },
  };
  const payments: PaymentCancellations = {
    async cancel(q) {
      paymentCalls.push({ amount: q.amount, cancellationId: q.cancellationId, orderId: q.orderId, reason: q.reason });
      return 'CANCELLED';
    },
  };
  const refunds = new ApprovalRefunds({ orders, writes, tickets, payments, clock });
  return { orders, writes, tickets, payments, refunds, ticketCalls, paymentCalls };
}

async function receiptOf(approvalId: string) {
  const r = await admin.pool.query('select * from approval_refund where approval_id = $1', [approvalId]);
  return r.rows[0] as
    | { approval_id: string; order_id: string; ticket_id: string; kind: string; amount: string | number; refund_amount: string | number; cancellation_id: string; status: string }
    | undefined;
}

describe('F-06-3 T1 승인된 예외 환불 실행', () => {
  test('F-06-3 R-T26 ① SYSTEM_FAULT_REFUND는 EXCEPTION·공제 0원 전액을 환급하고 approval_refund에 남긴다(재호출 멱등)', async () => {
    const w = await world();
    const h = harness();
    const approvalId = randomUUID();
    const first = await h.refunds.execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: PRICE });
    expect(first).toMatchObject({ status: 'REFUNDED', refundAmount: PRICE, cancellationId: approvalId });
    expect(h.ticketCalls).toHaveLength(1);
    expect(h.paymentCalls).toEqual([{ amount: PRICE, cancellationId: approvalId, orderId: w.orderId, reason: 'EXCEPTION' }]);
    const rows = await admin.pool.query('select ticket_id, reason, deduction_amount, refund_amount, status, approval_id, approval_kind from order_cancellation where order_id = $1', [w.orderId]);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({ ticket_id: w.ticketId, reason: 'EXCEPTION', deduction_amount: 0, refund_amount: PRICE, status: 'REFUNDED', approval_id: approvalId, approval_kind: 'SYSTEM_FAULT_REFUND' });
    expect(await receiptOf(approvalId)).toMatchObject({ order_id: w.orderId, ticket_id: w.ticketId, kind: 'SYSTEM_FAULT_REFUND', status: 'REFUNDED', cancellation_id: approvalId });
    expect(Number((await receiptOf(approvalId))!.amount)).toBe(PRICE);
    expect(Number((await receiptOf(approvalId))!.refund_amount)).toBe(PRICE);
    // 주문 전이 행위자는 ACTOR_PATTERN을 지나는 system:<이름>이다(승인 ID는 order_cancellation.approval_id에 있다)
    expect((await admin.pool.query("select cause, actor from order_event where order_id = $1 and actor = 'system:approval-refund'", [w.orderId])).rows[0]).toMatchObject({ cause: 'T24', actor: 'system:approval-refund' });

    // 같은 승인 ID·같은 본문: 처음 답, 티켓·결제사·새 행 0
    const second = await h.refunds.execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: PRICE });
    expect(second).toEqual(first);
    expect(h.ticketCalls).toHaveLength(1);
    expect(h.paymentCalls).toHaveLength(1);
    expect((await admin.pool.query('select count(*)::int as n from order_cancellation where approval_id = $1', [approvalId])).rows[0]).toMatchObject({ n: 1 });
    expect((await admin.pool.query('select count(*)::int as n from approval_refund where approval_id = $1', [approvalId])).rows[0]).toMatchObject({ n: 1 });

    // 같은 승인 ID·다른 본문: 409, 쓰기 0
    await expect(h.refunds.execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: PRICE - 1 })).rejects.toMatchObject({
      status: 409,
      type: expect.stringContaining('approval-refund-conflict'),
    });
    expect(h.paymentCalls).toHaveLength(1);
  });

  test('F-06-3 R-T26 ① 부분 환불된 두 장 주문은 남은 티켓만 취소·환급하고, 이미 환급된 티켓은 다시 건드리지 않는다', async () => {
    const w = await world({ prices: [10_000, 12_000] });
    await seedCancellation(w, { ticketId: w.seats[0]!.ticketId, refundAmount: 10_000, status: 'REFUNDED' });
    const h = harness();
    const approvalId = randomUUID();
    const out = await h.refunds.execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 12_000 });
    expect(out).toMatchObject({ status: 'REFUNDED', refundAmount: 12_000, cancellationId: approvalId });
    expect(h.ticketCalls).toEqual([expect.objectContaining({ ticketIds: [w.seats[1]!.ticketId] })]);
    expect(h.paymentCalls).toEqual([{ amount: 12_000, cancellationId: approvalId, orderId: w.orderId, reason: 'EXCEPTION' }]);
    const rows = await admin.pool.query('select ticket_id, refund_amount from order_cancellation where approval_id = $1', [approvalId]);
    expect(rows.rows).toEqual([{ ticket_id: w.seats[1]!.ticketId, refund_amount: 12_000 }]);
    expect(await receiptOf(approvalId)).toMatchObject({ kind: 'SYSTEM_FAULT_REFUND', status: 'REFUNDED' });
    expect(Number((await receiptOf(approvalId))!.refund_amount)).toBe(12_000);
  });

  test('F-06-3 R-T26 ① 이미 환급으로 끝난 주문은 409 approval-refund-conflict이고 쓰기가 0이다', async () => {
    const w = await world();
    await seedCancellation(w, { refundAmount: PRICE, status: 'REFUNDED' });
    const h = harness();
    await expect(h.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: PRICE })).rejects.toMatchObject({
      status: 409,
      type: expect.stringContaining('approval-refund-conflict'),
    });
    expect(h.ticketCalls).toHaveLength(0);
    expect(h.paymentCalls).toHaveLength(0);
  });

  test('F-06-3 R-T26 ② DISCRETIONARY_WAIVER는 티켓을 취소하지 않고 면제분만 부분 환급한다', async () => {
    const w = await world();
    const h = harness();
    const approvalId = randomUUID();
    const out = await h.refunds.execute(approvalId, { kind: 'DISCRETIONARY_WAIVER', orderId: w.orderId, amount: 30_000 });
    expect(out).toMatchObject({ status: 'REFUNDED', refundAmount: 30_000, cancellationId: approvalId });
    expect(h.ticketCalls).toHaveLength(0);
    expect(h.paymentCalls).toEqual([{ amount: 30_000, cancellationId: approvalId, orderId: w.orderId, reason: 'EXCEPTION' }]);
    expect(await receiptOf(approvalId)).toMatchObject({ kind: 'DISCRETIONARY_WAIVER', status: 'REFUNDED' });
    expect(Number((await receiptOf(approvalId))!.refund_amount)).toBe(30_000);
  });

  test('F-06-3 R-T26 ① 입장 시작 뒤에는 REQUESTED로 두고, 마감 시각(공연 시작+50시간)에 환급 실행기가 집는다', async () => {
    const w = await world({ entryOpensAtMs: NOW - 1 });
    const h = harness();
    const approvalId = randomUUID();
    const out = await h.refunds.execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: PRICE });
    expect(out).toMatchObject({ status: 'REQUESTED', refundAmount: PRICE });
    expect(h.paymentCalls).toHaveLength(0);
    const dueMs = w.eventStartsAtMs + ENTRY_CLOSE_SAFE_MS;
    const row = (
      await admin.pool.query('select status, refund_due_at from order_cancellation where approval_id = $1', [approvalId])
    ).rows[0] as { status: string; refund_due_at: Date | null };
    expect(row.status).toBe('REQUESTED');
    expect(row.refund_due_at === null ? 0 : new Date(row.refund_due_at).getTime()).toBe(dueMs);
    expect((await h.writes.dueRefunds(dueMs - 1, 10)).some((r) => r.cancellationId === approvalId)).toBe(false);
    expect((await h.writes.dueRefunds(dueMs, 10)).some((r) => r.cancellationId === approvalId)).toBe(true);
    expect(await receiptOf(approvalId)).toMatchObject({ status: 'REQUESTED' });
  });

  test('F-06-3 R-T26 ① FLAGGED REFUND가 이미 있는 REQUESTED 취소를 이어 받으면 approval_refund도 남는다', async () => {
    const w = await world();
    const cancellationId = await seedCancellation(w, { refundAmount: PRICE, status: 'REQUESTED', reason: 'USER' });
    const h = harness();
    const approvalId = randomUUID();
    const out = await h.refunds.execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId: cancellationId, amount: PRICE });
    expect(out).toMatchObject({ status: 'REFUNDED', cancellationId, refundAmount: PRICE });
    expect(h.ticketCalls).toHaveLength(0);
    expect(h.paymentCalls).toEqual([{ amount: PRICE, cancellationId, orderId: w.orderId, reason: 'EXCEPTION' }]);
    expect((await admin.pool.query('select status from order_cancellation where id = $1', [cancellationId])).rows[0]).toMatchObject({ status: 'REFUNDED' });
    expect(await receiptOf(approvalId)).toMatchObject({ order_id: w.orderId, kind: 'SYSTEM_FAULT_REFUND', status: 'REFUNDED', cancellation_id: cancellationId });
    expect(Number((await receiptOf(approvalId))!.refund_amount)).toBe(PRICE);
  });
});
