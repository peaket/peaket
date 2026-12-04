// PRF-175-FIX FX-04·FX-05 세부 1·FX-06 세부 1·FX-12의 실제 PostgreSQL 18 시험(시험 담당 claude-wave-cs-test-prf175fix, 계획 docs/review/plans/PRF-175-FIX.md §1 D4·D6·§4).
// 닫힌 주문(티켓 없음)의 남은 환급액은 환급 뒤 0이고, 티켓 없는 항목의 환급 행은 항목 열쇠를 ticket_id로 써서 같은 항목의 두 번째 환급을 기존 유일 색인이 막는다.
// 보상으로 끝난 주문(COMPENSATED)은 보상 취소가 이미 환급한 몫이라 0원이다. 미발권(APPROVED) 주문을 환급하면 발권 재시도가 이어지지 않는다.
// 정본: ADR-0400 결정 4(남은 환급액 = 주문 항목 합계 − 이미 환급한 몫), ADR-0423 결정 2(항목 열쇠 = UUID 버전 8(SHA-256('order-item-refund:' + 주문 ID + ':' + 줄 번호)),
// COMPENSATED 0원), transfer-refund §7.2 '실행'(승인 ID가 멱등키, 시스템 잘못 환불은 EXCEPTION·공제 0원 전액), docs/data.md order_cancellation(진행 중 유일 order_cancellation_active_key),
// payment §2 '닫힌 주문에 과금'·보상 ③·T20(APPROVED → COMPENSATED: TICKET_NOT_ISSUED 건을 CS가 확인 → 결제 취소)·§2 '승인 뒤 발권'(보상은 큐 행을 지우고 발권을 막은 뒤 결제사 취소),
// ADR-0106 결정 3(미발권 결제 취소는 CS 확인 뒤 시스템 잘못 환불로만), payment §11 P-T39('모든 경우에 이중 발권 0건').
// ticket-svc·payment-svc·ops-svc는 포트를 satisfies한 기록 대역이다(approval-refund.int.test.ts의 harness와 같은 꼴). 발권 실행기·다시 발권 큐 당기기는 운영 어댑터(Drizzle)다.
// FX-04 세부 1·2는 PRF-175 '넘길 결함' 7의 재현 본문이다.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDatabase, fakeClock, type Database } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { ApprovalBasisOrders } from '../src/modules/booking/application/approval-basis.js';
import {
  DrizzleOrderStore,
  DrizzleTicketIssue,
  DrizzleTicketIssueRequeue,
  TicketIssueRunner,
  type TicketIssueCommand,
  type TicketIssueLog,
  type TicketIssuer,
  type TicketIssueSignals,
} from '../src/modules/booking/index.js';
import { MemorySeatMap } from '../src/modules/inventory/index.js';
import { ApprovalRefunds, DrizzleCancellationOrders, DrizzleCancellationWrites, type PaymentCancellations, type TicketCancellations } from '../src/modules/refund/index.js';
import { migratePurchase } from '../scripts/migrate.mjs';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-04T10:00:00+09:00');
const DAY = 86_400_000;
const HOUR = 3_600_000;

let server: PostgresContainer | undefined;
let database: Database;
let admin: Database;
let seatMap: MemorySeatMap;
const clock = { now: () => NOW, monotonicMs: () => NOW };

beforeAll(async () => {
  server = await startPostgres();
  await migratePurchase(server.url);
  database = createDatabase({ url: server.url, profile: 'general', max: 8, applicationName: 'prf175fix-approval-refund' });
  admin = createDatabase({ url: server.url, profile: 'general', max: 4, applicationName: 'prf175fix-approval-refund-admin' });
  seatMap = new MemorySeatMap();
});

afterAll(async () => {
  await Promise.allSettled([database?.close(), admin?.close()]);
  server?.stop();
});

beforeEach(async () => {
  await admin.pool.query('delete from approval_refund');
  await admin.pool.query('delete from order_cancellation');
  await admin.pool.query('delete from order_compensation');
  await admin.pool.query('delete from ticket_issue_job');
  await admin.pool.query('delete from ticket_void_job');
  await admin.pool.query('delete from order_item');
  await admin.pool.query('delete from order_event');
  await admin.pool.query('delete from purchase_order');
});

interface Seeded {
  eventId: string;
  orderId: string;
  accountId: string;
  createdAt: Date;
  /** 줄 번호(1부터) 차례의 좌석·단가 */
  lines: { lineNo: number; seatId: string; price: number }[];
}

/** 회차 설정과 주문·이력·항목을 한 트랜잭션에 넣는다(상태 이력 지연 제약). 항목의 티켓 ID는 없다(결제 뒤 발권 전) */
async function seedOrder(status: 'FAILED' | 'EXPIRED' | 'COMPENSATED' | 'APPROVED', prices: readonly number[], o: { compensated?: boolean; issueJob?: 'DUE' } = {}): Promise<Seeded> {
  const eventId = randomUUID();
  const orderId = randomUUID();
  const accountId = randomUUID();
  const lines = prices.map((price, i) => ({ lineNo: i + 1, seatId: randomUUID(), price }));
  const eventStartsAtMs = NOW + 7 * DAY;
  seatMap.put(
    { eventId, layoutVersion: 'v1', seatCount: 10, perAccountLimit: 4, saleEndsAtMs: eventStartsAtMs - DAY, tierPrices: { R: Math.max(...prices) } },
    lines.map((l, index) => ({ seatId: l.seatId, index, sectionId: 'A', sectionIndex: 0, seatOffset: index, tierId: 'R' })),
  );
  const createdAt = new Date(NOW - 2 * HOUR);
  const client = await admin.pool.connect();
  try {
    await client.query('begin');
    await client.query(
      `insert into purchase_order (id, account_id, event_id, status, amount, event_seq, idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
       values ($1, $2, $3, $4, $5, 1, $6, 'v1', 'PICK', $7, $8, 'ps-prf175fix')`,
      [orderId, accountId, eventId, status, prices.reduce((s, p) => s + p, 0), randomUUID(), createdAt, randomUUID()],
    );
    await client.query(`insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at) values ($1, 1, null, $2, 'T9', 'test', $3)`, [orderId, status, createdAt]);
    for (const l of lines) {
      await client.query(`insert into order_item (order_id, line_no, seat_id, tier, section_id, unit_price, ticket_id) values ($1, $2, $3, 'R', 'A', $4, null)`, [orderId, l.lineNo, l.seatId, l.price]);
    }
    // 보상 완료(compCancel 뒤 T20): order_compensation도 COMPENSATED다(payment §2 보상 ③)
    if (o.compensated) {
      await client.query(
        `insert into order_compensation (order_id, status, reason, payment_id, started_at, fenced_at, canceled_at, attempts, updated_at)
         values ($1, 'COMPENSATED', 'EVENT_CANCELLED', $2, $3, $3, $3, 1, $3)`,
        [orderId, `pay-${orderId}`, new Date(NOW - HOUR)],
      );
    }
    // 발권 재시도 큐 한 행(승인 + 30분 기한, 다음 시도 = 승인 시각이라 바로 잡힌다)
    if (o.issueJob === 'DUE') {
      await client.query(
        `insert into ticket_issue_job (order_id, event_id, issue_generation, attempts, next_attempt_at, issue_due_at, created_at)
         values ($1, $2, 1, 0, $3, $4, $3)`,
        [orderId, eventId, createdAt, new Date(createdAt.getTime() + 30 * 60_000)],
      );
    }
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  return { eventId, orderId, accountId, createdAt, lines };
}

/** PRF-175 넘길 결함 7 본문의 꼴: 닫힌 주문 한 줄 */
const closedWorld = (status: 'FAILED' | 'EXPIRED', price: number) => seedOrder(status, [price]);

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
  return { orders, writes, refunds, ticketCalls, paymentCalls };
}

/** RFC 9562 §5.8 UUID 버전 8: SHA-256(씨앗)의 앞 16바이트에 버전·변형 비트를 맞춘 값 */
function uuidV8(seed: string): string {
  const b = Buffer.from(createHash('sha256').update(seed).digest().subarray(0, 16));
  b[6] = (b[6]! & 0x0f) | 0x80;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
/** ADR-0423 결정 2의 항목 열쇠(티켓 없는 주문 항목의 환급 행 ticket_id) */
const itemKey = (orderId: string, lineNo: number): string => uuidV8(`order-item-refund:${orderId}:${lineNo}`);

const cancellationRows = async (orderId: string) =>
  (await admin.pool.query<{ ticket_id: string; refund_amount: number; status: string; approval_id: string | null }>('select ticket_id::text, refund_amount, status, approval_id::text from order_cancellation where order_id = $1 order by refund_amount desc', [orderId])).rows;

describe('PRF-175-FIX FX-04 티켓 없는 닫힌 주문의 남은 환급액과 항목 열쇠', () => {
  // PRF-175 '넘길 결함' 7의 재현 본문(이름 앞머리만 바꿈)
  test('P-T39 ④ PRF-175-FIX FX-04 세부 1 환급으로 끝난 닫힌 주문(티켓 없음)의 남은 환급액은 0이다(ADR-0400 결정 4: 주문 항목 합계 − 이미 환급한 몫)', async () => {
    const w = await closedWorld('FAILED', 10_000);
    const h = harness();
    expect(await h.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 10_000 })).toMatchObject({ status: 'REFUNDED' });
    expect((await new ApprovalBasisOrders(h.orders).basis(w.orderId))?.refundableAmount).toBe(0);
  });

  test('P-T39 ④ PRF-175-FIX FX-04 세부 2 환급으로 끝난 닫힌 주문(티켓 없음)에 다른 승인 ID로 다시 실행하면 409 approval-refund-conflict이고 결제 취소는 한 번이다', async () => {
    const w = await closedWorld('EXPIRED', 10_000);
    const h = harness();
    await h.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 10_000 });
    await expect(h.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 10_000 })).rejects.toMatchObject({ status: 409, type: expect.stringContaining('approval-refund-conflict') });
    expect(h.paymentCalls).toHaveLength(1);
  });

  test('P-T39 ④ PRF-175-FIX FX-04 세부 3 두 줄(10,000·5,000) 티켓 없는 닫힌 주문: 환급 전 남은 환급액 15,000, 환급 뒤 0이고, 환급 행 둘의 ticket_id는 줄마다의 항목 열쇠이며 같은 승인 ID로 다시 해도 행·결제 취소는 그대로다(ADR-0423 결정 2)', async () => {
    const w = await seedOrder('FAILED', [10_000, 5_000]);
    const h = harness();
    const basis = new ApprovalBasisOrders(h.orders);
    expect((await basis.basis(w.orderId))?.refundableAmount).toBe(15_000);

    const approvalId = randomUUID();
    const first = await h.refunds.execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 15_000 });
    expect(first).toEqual({ status: 'REFUNDED', cancellationId: approvalId, refundAmount: 15_000 });
    expect(h.paymentCalls).toEqual([{ amount: 15_000, cancellationId: approvalId, orderId: w.orderId, reason: 'EXCEPTION' }]);
    expect(await cancellationRows(w.orderId)).toEqual([
      { ticket_id: itemKey(w.orderId, 1), refund_amount: 10_000, status: 'REFUNDED', approval_id: approvalId },
      { ticket_id: itemKey(w.orderId, 2), refund_amount: 5_000, status: 'REFUNDED', approval_id: approvalId },
    ]);
    expect((await basis.basis(w.orderId))?.refundableAmount).toBe(0);

    // 같은 승인 ID·같은 본문(ops 실행기가 다시 부름): 처음 답, 결제사·새 행 0
    expect(await h.refunds.execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 15_000 })).toEqual(first);
    expect(h.paymentCalls).toHaveLength(1);
    expect(await cancellationRows(w.orderId)).toHaveLength(2);
  });

  test('P-T39 ④ PRF-175-FIX FX-04 세부 4 환급한 항목에 다른 승인으로 같은 항목 열쇠의 행을 넣으면 저장소는 CONFLICT이고, 직접 넣어도 진행 중 유일 색인(order_cancellation_active_key)이 23505로 막는다', async () => {
    const w = await closedWorld('FAILED', 10_000);
    const h = harness();
    await h.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 10_000 });
    const other = randomUUID();
    expect(
      await h.writes.create({
        cancellationId: other,
        orderId: w.orderId,
        ticketId: itemKey(w.orderId, 1),
        reason: 'EXCEPTION',
        daysBefore: 0,
        within24h: false,
        deductionBp: 0,
        deductionAmount: 0,
        refundAmount: 10_000,
        status: 'REFUND_PENDING',
        nowMs: NOW,
        actor: 'system:approval-refund',
        kind: 'SYSTEM_FAULT_REFUND',
        approvalId: other,
      }),
    ).toEqual({ status: 'CONFLICT' });
    const err = await admin.pool
      .query(
        `insert into order_cancellation (id, order_id, ticket_id, reason, days_before, within_24h, deduction_bp, deduction_amount, refund_amount, status, created_at, status_changed_at)
         values ($1, $2, $3, 'EXCEPTION', 0, false, 0, 0, 10000, 'REQUESTED', now(), now())`,
        [randomUUID(), w.orderId, itemKey(w.orderId, 1)],
      )
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(err).toMatchObject({ code: '23505', constraint: 'order_cancellation_active_key' });
    expect(await cancellationRows(w.orderId)).toHaveLength(1);
  });

  // 회귀(통과): 티켓 있는 항목의 남은 환급액은 그 티켓 ID의 VOIDED 아닌 행만 뺀다(지금 동작, 계획 §3). 항목 열쇠는 티켓 없는 항목에만 쓴다
  test('P-T39 ④ PRF-175-FIX FX-04 세부 5 티켓 있는 CONFIRMED 주문의 남은 환급액은 환급한 티켓을 뺀 나머지 티켓 값이고 항목 열쇠 행이 생기지 않는다', async () => {
    const eventId = randomUUID();
    const orderId = randomUUID();
    const seats = [10_000, 12_000].map((price) => ({ seatId: randomUUID(), ticketId: randomUUID(), price }));
    seatMap.put(
      { eventId, layoutVersion: 'v1', seatCount: 10, perAccountLimit: 4, saleEndsAtMs: NOW + 6 * DAY, tierPrices: { R: 12_000 } },
      seats.map((s, index) => ({ seatId: s.seatId, index, sectionId: 'A', sectionIndex: 0, seatOffset: index, tierId: 'R' })),
    );
    const client = await admin.pool.connect();
    try {
      await client.query('begin');
      await client.query(
        `insert into purchase_order (id, account_id, event_id, status, amount, event_seq, idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
         values ($1, $2, $3, 'CONFIRMED', 22000, 1, $4, 'v1', 'PICK', $5, $6, 'ps-prf175fix')`,
        [orderId, randomUUID(), eventId, randomUUID(), new Date(NOW - 12 * DAY), randomUUID()],
      );
      await client.query(`insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at) values ($1, 1, null, 'CONFIRMED', 'T18', 'test', $2)`, [orderId, new Date(NOW - 12 * DAY)]);
      for (const [i, s] of seats.entries()) {
        await client.query(`insert into order_item (order_id, line_no, seat_id, tier, section_id, unit_price, ticket_id) values ($1, $2, $3, 'R', 'A', $4, $5)`, [orderId, i + 1, s.seatId, s.price, s.ticketId]);
      }
      await client.query('commit');
    } finally {
      client.release();
    }
    await admin.pool.query(
      `insert into order_cancellation (id, order_id, ticket_id, reason, days_before, within_24h, deduction_bp, deduction_amount, refund_amount, status, created_at, status_changed_at)
       values ($1, $2, $3, 'USER', 0, false, 0, 0, 10000, 'REFUNDED', now(), now())`,
      [randomUUID(), orderId, seats[0]!.ticketId],
    );
    const h = harness();
    expect((await new ApprovalBasisOrders(h.orders).basis(orderId))?.refundableAmount).toBe(12_000);
    const approvalId = randomUUID();
    expect(await h.refunds.execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId, amount: 12_000 })).toEqual({ status: 'REFUNDED', cancellationId: approvalId, refundAmount: 12_000 });
    expect((await admin.pool.query('select ticket_id::text from order_cancellation where approval_id = $1', [approvalId])).rows).toEqual([{ ticket_id: seats[1]!.ticketId }]);
  });
});

// P-T75 꼴 짝: ops test/approval-basis-http-ports.test.ts가 같은 표를 답하는 로컬 HTTP 서버로 실제 HttpApprovalLifecyclePorts를 돌린다
interface FixtureOrder {
  name: string;
  orderStatus: 'FAILED' | 'EXPIRED' | 'COMPENSATED';
  compensated: boolean;
  basis: Record<string, unknown>;
}
const FIXTURE = JSON.parse(readFileSync(fileURLToPath(new URL('../test/fixtures/closed-order-approval-basis.json', import.meta.url)), 'utf8')) as { unitPrice: number; orders: FixtureOrder[] };
const filled = (o: FixtureOrder, values: Record<string, string>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(o.basis).map(([k, v]) => [k, typeof v === 'string' && /^\{\w+\}$/.test(v) ? values[v.slice(1, -1)] : v]));

describe('PRF-175-FIX FX-05·FX-06 닫힌 주문 승인 근거와 보상 완료 주문', () => {
  test('P-T39 ④ PRF-175-FIX FX-05 세부 1 닫힌 주문 셋(FAILED·EXPIRED·COMPENSATED, 티켓 없음)의 실제 ApprovalBasisOrders.basis JSON은 짝 표(closed-order-approval-basis.json)와 같다(COMPENSATED 남은 환급액 0, ADR-0423 결정 2)', async () => {
    expect(FIXTURE.orders.map((o) => o.orderStatus)).toEqual(['FAILED', 'EXPIRED', 'COMPENSATED']);
    const h = harness();
    for (const o of FIXTURE.orders) {
      const w = await seedOrder(o.orderStatus, [FIXTURE.unitPrice], { compensated: o.compensated });
      const answer = JSON.parse(JSON.stringify(await new ApprovalBasisOrders(h.orders).basis(w.orderId))) as unknown;
      expect(answer, o.name).toEqual(filled(o, { orderId: w.orderId, eventId: w.eventId, payerAccountId: w.accountId, paidAt: w.createdAt.toISOString() }));
    }
  });

  test('P-T39 ④ PRF-175-FIX FX-06 세부 1 보상 완료(order_compensation COMPENSATED) 주문에 늦게 온 과금의 시스템 잘못 환불 실행은 409 approval-refund-conflict이고 결제 취소·환급 행은 0이다(ADR-0423 결정 2, ADR-0355 결정 3·4)', async () => {
    const w = await seedOrder('COMPENSATED', [10_000], { compensated: true });
    const h = harness();
    expect((await new ApprovalBasisOrders(h.orders).basis(w.orderId))?.refundableAmount).toBe(0);
    await expect(h.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 10_000 })).rejects.toMatchObject({ status: 409, type: expect.stringContaining('approval-refund-conflict') });
    expect(h.paymentCalls).toEqual([]);
    expect(h.ticketCalls).toEqual([]);
    expect(await cancellationRows(w.orderId)).toEqual([]);
  });
});

// FX-12(감독 결정 ③): 미발권(APPROVED) 주문을 '시스템 잘못 환불'로 환급한 뒤에는 그 주문의 발권 재시도 큐가 다시 발권하지 않는다.
// 정본은 보상 길(payment §2 '승인 뒤 발권': 큐 행을 지우고 ticket-svc 발권을 막은 뒤 결제사 취소, T20)과 P-T39 '이중 발권 0건'이다.
// 큐 잡기·다시 발권 당기기는 DB now()·주입 시계로 '지금 이후'를 보므로 발권 실행기의 시계는 먼 앞날(2100년)이다(실제 시계를 기다리지 않는다).
const FAR = Date.parse('2100-01-01T00:00:00.000Z');
const quietLog = { stopped: () => undefined, overdue: () => undefined, staleAnswer: () => undefined, runError: () => undefined } satisfies TicketIssueLog;
const noSignals = { jobs: () => undefined, attempt: () => undefined, delayed: () => undefined, overdue: () => undefined } satisfies TicketIssueSignals;

/** 발권 실행기(운영 Drizzle 큐)와 ticket-svc IssueTickets 기록 대역. 대역은 답할 티켓이 없어 실행기가 멈춤(BAD_ANSWER)으로 적는다: 이 시험은 '불렀는가'만 본다 */
function issuing() {
  const issueCalls: string[] = [];
  const issuer = {
    async issue(c: TicketIssueCommand) {
      issueCalls.push(c.orderId);
      return [];
    },
  } satisfies TicketIssuer;
  const jobs = new DrizzleTicketIssue({ database, store: new DrizzleOrderStore({ clock: fakeClock({ now: FAR }) }), clock: fakeClock({ now: FAR }) });
  const runner = new TicketIssueRunner({ jobs, issuer, log: quietLog, signals: noSignals, clock: fakeClock({ now: FAR }) });
  return { jobs, runner, issueCalls, requeue: new DrizzleTicketIssueRequeue(database) };
}

describe('PRF-175-FIX FX-12 미발권 주문 환급 뒤 발권 재시도', () => {
  test('P-T39 ② PRF-175-FIX FX-12 세부 1 재시도 중인(다음 시도 시각이 지난) 미발권 주문을 시스템 잘못 환불로 환급하면 발권 실행기가 그 주문을 다시 발권하지 않는다(같은 꼴의 환급 안 한 주문은 발권을 부른다)', async () => {
    const refunded = await seedOrder('APPROVED', [10_000], { issueJob: 'DUE' });
    const control = await seedOrder('APPROVED', [10_000], { issueJob: 'DUE' });
    const h = harness();
    await h.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: refunded.orderId, amount: 10_000 });

    const t = issuing();
    await t.runner.runOne(refunded.orderId);
    await t.runner.runOne(control.orderId);
    expect(t.issueCalls).toEqual([control.orderId]);
  });

  test('P-T39 ④ PRF-175-FIX FX-12 세부 2 자동 재시도가 멈춘 미발권 주문을 환급한 뒤 CS 다시 발권(큐 당기기)은 받아들이지 않고 발권 실행기도 부르지 않는다(환급 안 한 주문은 당겨져 발권을 부른다)', async () => {
    const refunded = await seedOrder('APPROVED', [10_000], { issueJob: 'DUE' });
    const control = await seedOrder('APPROVED', [10_000], { issueJob: 'DUE' });
    const t = issuing();
    // 다시 보내도 같은 실패(FAILED_PRECONDITION)로 자동 재시도를 멈춘 행(payment §2 '다시 보내지 않는 실패', P-T39 ④)
    for (const w of [refunded, control]) expect(await t.jobs.stop({ orderId: w.orderId, code: 'FAILED_PRECONDITION', leaseUntilMs: undefined })).toBe(true);
    const h = harness();
    await h.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: refunded.orderId, amount: 10_000 });

    expect(await t.requeue.requeue(control.orderId)).toBe('ok');
    expect(['not-found', 'not-approved']).toContain(await t.requeue.requeue(refunded.orderId));
    await t.runner.runOne(refunded.orderId);
    await t.runner.runOne(control.orderId);
    expect(t.issueCalls).toEqual([control.orderId]);
  });
});
