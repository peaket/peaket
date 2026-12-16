// PRF-175-FIX FX-04·FX-05 세부 1·FX-06 세부 1·FX-12·FX-13의 실제 PostgreSQL 18 시험(시험 담당 claude-wave-cs-test-prf175fix, 계획 docs/review/plans/PRF-175-FIX.md §1 D4·D6·D12·D13·§4).
// 닫힌 주문(티켓 없음)의 남은 환급액은 환급 뒤 0이고, 티켓 없는 항목의 환급 행은 항목 열쇠를 ticket_id로 써서 같은 항목의 두 번째 환급을 기존 유일 색인이 막는다.
// 보상으로 끝난 주문(COMPENSATED)은 보상 취소가 이미 환급한 몫이라 0원이다. 미발권(APPROVED) 주문을 환급하면 발권 재시도가 이어지지 않는다.
// 정본: ADR-0400 결정 4(남은 환급액 = 주문 항목 합계 − 이미 환급한 몫), ADR-0423 결정 2(항목 열쇠 = UUID 버전 8(SHA-256('order-item-refund:' + 주문 ID + ':' + 줄 번호)),
// COMPENSATED 0원), transfer-refund §7.2 '실행'(승인 ID가 멱등키, 시스템 잘못 환불은 EXCEPTION·공제 0원 전액), docs/data.md order_cancellation(진행 중 유일 order_cancellation_active_key),
// payment §2 '닫힌 주문에 과금'·보상 ③·T20(APPROVED → COMPENSATED: TICKET_NOT_ISSUED 건을 CS가 확인 → 결제 취소)·§2 '승인 뒤 발권'(보상은 큐 행을 지우고 발권을 막은 뒤 결제사 취소),
// ADR-0106 결정 3(미발권 결제 취소는 CS 확인 뒤 시스템 잘못 환불로만), payment §11 P-T39('모든 경우에 이중 발권 0건'),
// ADR-0423 결정 7(발권 전 주문의 시스템 잘못 환불은 사유 EXCEPTION 보상 세 걸음: 큐 행 지움·STARTED → 발권 막기 → 결제 취소 → T20, 답 REFUND_PENDING·REFUNDED·409)·
// 결정 8(재량 면제 몫도 '이미 환급한 몫'이라 줄 번호 차례로 깎는다), specs/payment.qnt csConfirm → compStart·compFence·compCancel.
// ticket-svc·payment-svc·ops-svc는 포트를 satisfies한 기록 대역이다(approval-refund.int.test.ts의 harness와 같은 꼴). 발권 실행기·다시 발권 큐 당기기·보상 저장소(DrizzleCompensation)·
// 보상 실행기(CompensationRunner·FenceCompensation·CancelCompensation)는 운영 코드이고, 보상의 발권 막기(BlockTicketIssuance)·결제 취소(CancelPayment)만 포트 기록 대역이다.
// FX-04 세부 1·2는 PRF-175 '넘길 결함' 7의 재현 본문이다.
// 시험 리뷰 반영(review-fix): TR-01 보상 갈래의 금액 경계(FX-12 세부 9~11), TR-02 진행 중 보상의 다시 실행(세부 12), TR-03 시작 직전 발권 겨룸(세부 13),
// TR-06 공제·면제 겹침(FX-13 세부 4~7, 계획 §9-10·ADR-0423 결정 8), TR-08 보상 실패 후보 계약 표의 운영 짝(FX-14 세부 8), TR-13·TR-15 단언·이름 조이기,
// 시험 이의 10 판단(ADR-0423 결정 8 '면제 뒤 주문 상태는 그대로이고 주문 사건도 내지 않는다'): FX-13 세부 1·5가 면제 뒤 주문 상태와 order_event 행 수를 본다.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDatabase, ensureOutboxPartitions, fakeClock, type Database } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { ApprovalBasisOrders } from '../src/modules/booking/application/approval-basis.js';
import {
  CancelCompensation,
  CompensationRunner,
  DrizzleCompensation,
  DrizzleOrderStore,
  DrizzleTicketIssue,
  DrizzleTicketIssueRequeue,
  FenceCompensation,
  noopCompensationLog,
  noopCompensationSignals,
  TicketIssueRunner,
  type PaymentCompensator,
  type TicketFencer,
  type TicketIssueCommand,
  type TicketIssueLog,
  type TicketIssuer,
  type TicketIssueSignals,
} from '../src/modules/booking/index.js';
import { MemorySeatMap } from '../src/modules/inventory/index.js';
import { compensationFailureContract } from '../test/compensation-failure-contract.js';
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
  // 주문 상태 옮기기·보상의 Outbox 행 ID(UUIDv7)는 주입한 시계(NOW)로 만든다. 마이그레이션은 실제 오늘부터 일 파티션을 만드므로
  // 고정 시계 날짜의 파티션을 따로 만든다(cancellation.int와 같은 방법, PRF-175 '넘길 결함' 12의 날짜 의존을 막음)
  await ensureOutboxPartitions(admin, fakeClock({ now: NOW }));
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
async function seedOrder(
  status: 'FAILED' | 'EXPIRED' | 'COMPENSATED' | 'APPROVED',
  prices: readonly number[],
  o: { compensated?: boolean; compensationReason?: 'EVENT_CANCELLED' | 'EXCEPTION'; issueJob?: 'DUE' } = {},
): Promise<Seeded> {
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
         values ($1, 'COMPENSATED', $4, $2, $3, $3, $3, 1, $3)`,
        [orderId, `pay-${orderId}`, new Date(NOW - HOUR), o.compensationReason ?? 'EVENT_CANCELLED'],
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

/** 발권이 끝난(CONFIRMED) 주문: 줄마다 티켓 하나(order_item.ticket_id). 상태 이력 지연 제약 때문에 한 트랜잭션에 쓴다 */
async function ticketedOrder(prices: readonly number[]): Promise<{ orderId: string; seats: { seatId: string; ticketId: string; price: number }[] }> {
  const eventId = randomUUID();
  const orderId = randomUUID();
  const seats = prices.map((price) => ({ seatId: randomUUID(), ticketId: randomUUID(), price }));
  seatMap.put(
    { eventId, layoutVersion: 'v1', seatCount: 10, perAccountLimit: 4, saleEndsAtMs: NOW + 6 * DAY, tierPrices: { R: Math.max(...prices) } },
    seats.map((s, index) => ({ seatId: s.seatId, index, sectionId: 'A', sectionIndex: 0, seatOffset: index, tierId: 'R' })),
  );
  const client = await admin.pool.connect();
  try {
    await client.query('begin');
    await client.query(
      `insert into purchase_order (id, account_id, event_id, status, amount, event_seq, idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
       values ($1, $2, $3, 'CONFIRMED', $4, 1, $5, 'v1', 'PICK', $6, $7, 'ps-prf175fix')`,
      [orderId, randomUUID(), eventId, prices.reduce((sum, p) => sum + p, 0), randomUUID(), new Date(NOW - 12 * DAY), randomUUID()],
    );
    await client.query(`insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at) values ($1, 1, null, 'CONFIRMED', 'T18', 'test', $2)`, [orderId, new Date(NOW - 12 * DAY)]);
    for (const [i, seat] of seats.entries()) {
      await client.query(`insert into order_item (order_id, line_no, seat_id, tier, section_id, unit_price, ticket_id) values ($1, $2, $3, 'R', 'A', $4, $5)`, [orderId, i + 1, seat.seatId, seat.price, seat.ticketId]);
    }
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  return { orderId, seats };
}

/**
 * 승인 환급 실행 조립. 기본은 운영 보상 저장소(DrizzleCompensation)를 compensations로 꽂는다(계획 §3, 운영 조립과 같다).
 * { compensations: false }는 보상 연결이 조립되지 않은 실행이다(ADR-0423 결정 7 마지막 줄). 다른 값을 주면 그 보상 포트를 꽂는다(TR-03의 겨룸 주입)
 */
function harness(o: { compensations?: boolean | CompensationPort } = {}) {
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
  const compensations = new DrizzleCompensation({ database, store: new DrizzleOrderStore({ clock }), clock });
  const port: CompensationPort | undefined = o.compensations === false ? undefined : o.compensations === undefined || o.compensations === true ? compensations : o.compensations;
  // 승인의 행 쓰기(approvalWrites)도 운영처럼 같은 저장소다(FIX-refund-retry-2026-12-16, ADR-0473)
  const deps = { orders, writes, approvalWrites: writes, tickets, payments, clock, ...(port === undefined ? {} : { compensations: port }) };
  const refunds = new ApprovalRefunds(deps);
  return { orders, writes, refunds, compensations, ticketCalls, paymentCalls };
}

/** ApprovalRefunds의 보상 포트(계획 §3 `compensations`: booking 보상 저장소의 start·get 모양) */
type CompensationPort = Pick<DrizzleCompensation, 'start' | 'get'>;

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
const compensationOf = async (orderId: string) => (await admin.pool.query<{ status: string; reason: string }>('select status, reason from order_compensation where order_id = $1', [orderId])).rows;
const issueJobsOf = async (orderId: string): Promise<number> => (await admin.pool.query<{ n: number }>('select count(*)::int as n from ticket_issue_job where order_id = $1', [orderId])).rows[0]!.n;
const orderStatusOf = async (orderId: string): Promise<string | undefined> => (await admin.pool.query<{ status: string }>('select status from purchase_order where id = $1', [orderId])).rows[0]?.status;
/** 한 주문의 주문 사건(order_event) 행: 차례·옮긴 상태·까닭 */
const orderEventsOf = async (orderId: string): Promise<{ seq: number; to_status: string; cause: string }[]> =>
  (await admin.pool.query<{ seq: number; to_status: string; cause: string }>('select seq::int as seq, to_status, cause from order_event where order_id = $1 order by seq', [orderId])).rows;
/** ADR-0423 결정 7의 보상 결제 취소 ID: UUID 버전 8(SHA-256('compensation:' + 주문 ID)) */
const compensationCancellationIdOf = (orderId: string): string => uuidV8(`compensation:${orderId}`);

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
    // 결제 취소는 합계 하나가 아니라 취소 행마다 하나다(FIX-refund-retry-2026-12-16, ADR-0473 결정 2)
    expect(h.paymentCalls.map((c) => [c.amount, c.orderId, c.reason])).toEqual([
      [10_000, w.orderId, 'EXCEPTION'],
      [5_000, w.orderId, 'EXCEPTION'],
    ]);
    const ids = (await admin.pool.query<{ id: string }>('select id::text from order_cancellation where order_id = $1 order by refund_amount desc', [w.orderId])).rows.map((r) => r.id);
    expect(h.paymentCalls.map((c) => c.cancellationId)).toEqual(ids);
    expect(ids[0]).toBe(approvalId);
    expect(await cancellationRows(w.orderId)).toEqual([
      { ticket_id: itemKey(w.orderId, 1), refund_amount: 10_000, status: 'REFUNDED', approval_id: approvalId },
      { ticket_id: itemKey(w.orderId, 2), refund_amount: 5_000, status: 'REFUNDED', approval_id: approvalId },
    ]);
    expect((await basis.basis(w.orderId))?.refundableAmount).toBe(0);

    // 같은 승인 ID·같은 본문(ops 실행기가 다시 부름): 처음 답, 결제사·새 행 0
    expect(await h.refunds.execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 15_000 })).toEqual(first);
    expect(h.paymentCalls).toHaveLength(2);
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
    const { orderId, seats } = await ticketedOrder([10_000, 12_000]);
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
    // 보상 시작 뒤 주문은 APPROVED이고 큐 행만 없다: ops 다시 발권의 404 order-not-found('발권 큐 행이 없는 주문')다(시험 리뷰 TR-13)
    expect(await t.requeue.requeue(refunded.orderId)).toBe('not-found');
    await t.runner.runOne(refunded.orderId);
    await t.runner.runOne(control.orderId);
    expect(t.issueCalls).toEqual([control.orderId]);
  });

  // 세부 3~8(ADR-0423 결정 7, 계획 §4 FX-12): 발권 전 주문의 시스템 잘못 환불은 사유 EXCEPTION 보상 세 걸음이다
  test('P-T39 ② PRF-175-FIX FX-12 세부 3 발권 전(APPROVED) 주문의 시스템 잘못 환불 실행은 사유 EXCEPTION 보상을 시작한다: 답 REFUND_PENDING·취소 ID는 보상 취소 ID, order_compensation STARTED·EXCEPTION, 발권 큐 행 0, 실행이 부른 결제·티켓 취소 0, 환급 행 0이고 주문은 아직 APPROVED다(ADR-0423 결정 7)', async () => {
    const w = await seedOrder('APPROVED', [10_000], { issueJob: 'DUE' });
    const h = harness();
    expect(await h.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 10_000 })).toEqual({
      status: 'REFUND_PENDING',
      cancellationId: compensationCancellationIdOf(w.orderId),
      refundAmount: 10_000,
    });
    expect(await compensationOf(w.orderId)).toEqual([{ status: 'STARTED', reason: 'EXCEPTION' }]);
    expect(await issueJobsOf(w.orderId)).toBe(0);
    expect([h.paymentCalls, h.ticketCalls]).toEqual([[], []]);
    expect(await cancellationRows(w.orderId)).toEqual([]);
    expect(await orderStatusOf(w.orderId)).toBe('APPROVED');
  });

  test('P-T39 ② PRF-175-FIX FX-12 세부 4 이어서 실제 보상 실행기 한 틱: 발권 막기(사유 EXCEPTION) 한 번이 결제 취소보다 먼저이고, 결제 취소는 보상 취소 ID(UUIDv8(compensation: + 주문 ID))·사유 EXCEPTION 한 번이며 주문은 T20으로 COMPENSATED다. 같은 승인 ID 다시·다른 승인 ID 모두 REFUNDED(10,000)이고 새 호출은 0이다', async () => {
    const w = await seedOrder('APPROVED', [10_000], { issueJob: 'DUE' });
    const h = harness();
    const approvalId = randomUUID();
    const input = { kind: 'SYSTEM_FAULT_REFUND' as const, orderId: w.orderId, amount: 10_000 };
    await h.refunds.execute(approvalId, input);

    const steps: string[] = [];
    const fence = {
      async block(i: Parameters<TicketFencer['block']>[0]) {
        steps.push(`fence:${i.orderId}:${i.reason}`);
        return { blocked: true as const, alreadyEntered: 0 };
      },
    } satisfies TicketFencer;
    const compensator = {
      async cancel(i: Parameters<PaymentCompensator['cancel']>[0]) {
        steps.push(`cancel:${i.orderId}:${i.cancellationId}:${i.reason}`);
        return { kind: 'CANCELED' as const, paymentId: `pay-${i.orderId}` };
      },
    } satisfies PaymentCompensator;
    const runner = new CompensationRunner({
      jobs: h.compensations,
      fence: new FenceCompensation({ store: h.compensations, fence, clock }),
      cancel: new CancelCompensation({ store: h.compensations, payments: compensator, clock }),
      log: noopCompensationLog,
      signals: noopCompensationSignals,
      clock,
    });
    expect(await runner.tick()).toMatchObject({ claimed: 1, compensated: 1, failed: 0 });
    expect(steps).toEqual([`fence:${w.orderId}:EXCEPTION`, `cancel:${w.orderId}:${compensationCancellationIdOf(w.orderId)}:EXCEPTION`]);
    expect(await orderStatusOf(w.orderId)).toBe('COMPENSATED');
    expect(await compensationOf(w.orderId)).toEqual([{ status: 'COMPENSATED', reason: 'EXCEPTION' }]);

    const done = { status: 'REFUNDED', cancellationId: compensationCancellationIdOf(w.orderId), refundAmount: 10_000 };
    expect(await h.refunds.execute(approvalId, input)).toEqual(done);
    expect(await h.refunds.execute(randomUUID(), input)).toEqual(done);
    expect(steps).toHaveLength(2);
    expect([h.paymentCalls, h.ticketCalls]).toEqual([[], []]);
    expect(await cancellationRows(w.orderId)).toEqual([]);
  });

  test('P-T39 ② PRF-175-FIX FX-12 세부 5 겨룸: 발권 실행기가 이미 잡은(임대 중) 큐 행의 주문을 환급하면 보상 시작이 큐 행을 지워, 그 뒤 온 발권 성공 반영은 LEASE_LOST이고 주문은 CONFIRMED가 아니며 티켓 ID도 적히지 않는다(ADR-0423 결정 7 이미 날아간 발권 호출과의 겨룸)', async () => {
    const w = await seedOrder('APPROVED', [10_000], { issueJob: 'DUE' });
    const jobs = new DrizzleTicketIssue({ database, store: new DrizzleOrderStore({ clock }), clock: fakeClock({ now: NOW }) });
    const job = await jobs.claim(w.orderId, 30_000);
    expect(job?.orderId).toBe(w.orderId);
    const h = harness();
    await h.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 10_000 });

    // ticket-svc가 답을 늦게 준 발권: 임대를 쥔 실행기가 성공을 반영하려 한다
    const late = await jobs.complete({ orderId: w.orderId, tickets: [{ seatId: w.lines[0]!.seatId, ticketId: randomUUID() }], actor: 'system:ticket-issue', leaseUntilMs: job?.leaseUntilMs ?? 0 });
    expect(late).toEqual({ status: 'LEASE_LOST' });
    expect(await orderStatusOf(w.orderId)).toBe('APPROVED');
    expect((await admin.pool.query('select ticket_id from order_item where order_id = $1', [w.orderId])).rows).toEqual([{ ticket_id: null }]);
    expect(await compensationOf(w.orderId)).toEqual([{ status: 'STARTED', reason: 'EXCEPTION' }]);
  });

  test('P-T39 ③ PRF-175-FIX FX-12 세부 6 회차 취소 보상(사유 EVENT_CANCELLED)이 STARTED인 발권 전 주문에 시스템 잘못 환불을 실행하면 409 approval-refund-conflict이고 보상 행·결제·티켓 호출·환급 행이 그대로다(ADR-0423 결정 7 겹침)', async () => {
    const w = await seedOrder('APPROVED', [10_000], { issueJob: 'DUE' });
    const h = harness();
    expect(await h.compensations.start({ orderId: w.orderId, reason: 'EVENT_CANCELLED', nowMs: NOW })).toEqual({ status: 'CREATED' });
    await expect(h.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 10_000 })).rejects.toMatchObject({ status: 409, type: expect.stringContaining('approval-refund-conflict') });
    expect(await compensationOf(w.orderId)).toEqual([{ status: 'STARTED', reason: 'EVENT_CANCELLED' }]);
    expect([h.paymentCalls, h.ticketCalls]).toEqual([[], []]);
    expect(await cancellationRows(w.orderId)).toEqual([]);
  });

  test('P-T39 ② PRF-175-FIX FX-12 세부 7 발권 전 주문의 재량 면제·미성년자 계약 취소 실행과 보상 연결 없이 조립한 시스템 잘못 환불 실행은 409이고, 결제·티켓 호출·보상 행·환급 행이 0이며 발권 큐 행은 그대로다(ADR-0423 결정 7 마지막 줄)', async () => {
    const w = await seedOrder('APPROVED', [10_000], { issueJob: 'DUE' });
    const h = harness();
    await expect(h.refunds.execute(randomUUID(), { kind: 'DISCRETIONARY_WAIVER', orderId: w.orderId, amount: 5_000 })).rejects.toMatchObject({ status: 409 });
    await expect(h.refunds.execute(randomUUID(), { kind: 'MINOR_CONTRACT_CANCEL', orderId: w.orderId, amount: 10_000 })).rejects.toMatchObject({ status: 409 });
    const bare = harness({ compensations: false });
    await expect(bare.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 10_000 })).rejects.toMatchObject({ status: 409 });
    expect([h.paymentCalls, h.ticketCalls, bare.paymentCalls, bare.ticketCalls]).toEqual([[], [], [], []]);
    expect(await compensationOf(w.orderId)).toEqual([]);
    expect(await cancellationRows(w.orderId)).toEqual([]);
    expect(await issueJobsOf(w.orderId)).toBe(1);
  });

  test('P-T39 ② PRF-175-FIX FX-12 세부 8 사유 EXCEPTION 보상이 FAILED로 끝난 주문의 시스템 잘못 환불 실행은 2xx가 아닌 409 approval-refund-conflict이고 결제·티켓 호출·환급 행이 0이며 보상 행은 FAILED 그대로다(ADR-0423 결정 7 답: ops가 승인을 FAILED와 실행 실패 건으로 남긴다)', async () => {
    const w = await seedOrder('APPROVED', [10_000], { issueJob: 'DUE' });
    const h = harness();
    expect(await h.compensations.start({ orderId: w.orderId, reason: 'EXCEPTION', nowMs: NOW })).toEqual({ status: 'CREATED' });
    expect(await h.compensations.failed({ orderId: w.orderId, code: 'REFUND_ACCOUNT_REQUIRED', nowMs: NOW })).toBe(true);
    await expect(h.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 10_000 })).rejects.toMatchObject({ status: 409, type: expect.stringContaining('approval-refund-conflict') });
    expect([h.paymentCalls, h.ticketCalls]).toEqual([[], []]);
    expect(await cancellationRows(w.orderId)).toEqual([]);
    expect(await compensationOf(w.orderId)).toEqual([{ status: 'FAILED', reason: 'EXCEPTION' }]);
  });
});

// FX-13(ADR-0423 결정 8): 재량 면제(티켓을 취소하지 않고 면제분만 부분 취소, transfer-refund §3.2·§7.2)로 환급한 몫도 ADR-0400 결정 4의 '이미 환급한 몫'이다.
// 남은 환급액은 티켓별 취소 행을 뺀 뒤 VOIDED가 아닌 재량 면제 행 합을 줄 번호 차례로 항목에서 0원까지 깎는다. 경계는 190,000(안쪽)·190,001(바깥)이다
describe('PRF-175-FIX FX-13 재량 면제 몫과 남은 환급액', () => {
  test('R-T26 ② PRF-175-FIX FX-13 세부 1 티켓 둘(각 100,000)인 CONFIRMED 주문에 재량 면제 10,000을 실행하면 남은 환급액은 190,000이고 주문은 CONFIRMED 그대로·order_event 새 행 0이며, 두 번째 면제 190,001은 422 approval-refund-amount-mismatch이고 결제 호출·행은 그대로다(ADR-0423 결정 8, ADR-0400 결정 4)', async () => {
    const { orderId } = await ticketedOrder([100_000, 100_000]);
    const h = harness();
    const basis = new ApprovalBasisOrders(h.orders);
    expect((await basis.basis(orderId))?.refundableAmount).toBe(200_000);
    const eventsBefore = await orderEventsOf(orderId);
    expect(eventsBefore.map((e) => e.to_status)).toEqual(['CONFIRMED']);
    const waiverId = randomUUID();
    expect(await h.refunds.execute(waiverId, { kind: 'DISCRETIONARY_WAIVER', orderId, amount: 10_000 })).toEqual({ status: 'REFUNDED', cancellationId: waiverId, refundAmount: 10_000 });
    expect((await basis.basis(orderId))?.refundableAmount).toBe(190_000);
    // 면제는 티켓을 취소하지 않으므로 주문 상태 옮기기(T22~T25) 셈에 들지 않는다: CONFIRMED 그대로이고 주문 사건을 내지 않는다(시험 이의 10)
    expect(await orderStatusOf(orderId)).toBe('CONFIRMED');
    expect(await orderEventsOf(orderId)).toEqual(eventsBefore);
    await expect(h.refunds.execute(randomUUID(), { kind: 'DISCRETIONARY_WAIVER', orderId, amount: 190_001 })).rejects.toMatchObject({ status: 422, type: expect.stringContaining('approval-refund-amount-mismatch') });
    expect(h.paymentCalls.map((c) => c.amount)).toEqual([10_000]);
    expect(await cancellationRows(orderId)).toHaveLength(1);
  });

  test('R-T26 ② PRF-175-FIX FX-13 세부 2 재량 면제 10,000 뒤 시스템 잘못 환불은 남은 환급액 190,000으로 실행돼 결제 취소는 표마다 90,000·100,000이고, 환급 행은 줄 번호 차례로 면제 몫을 깎은 1번 티켓 90,000·2번 티켓 100,000(합 190,000)이다(ADR-0423 결정 8)', async () => {
    const { orderId, seats } = await ticketedOrder([100_000, 100_000]);
    const h = harness();
    await h.refunds.execute(randomUUID(), { kind: 'DISCRETIONARY_WAIVER', orderId, amount: 10_000 });
    const approvalId = randomUUID();
    expect(await h.refunds.execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId, amount: 190_000 })).toEqual({ status: 'REFUNDED', cancellationId: approvalId, refundAmount: 190_000 });
    // 결제 취소는 합계 하나가 아니라 취소 행마다 하나다(FIX-refund-retry-2026-12-16, ADR-0473 결정 2)
    expect(h.paymentCalls.map((c) => c.amount)).toEqual([10_000, 90_000, 100_000]);
    const rows = (await admin.pool.query<{ ticket_id: string; refund_amount: number }>('select ticket_id::text, refund_amount from order_cancellation where approval_id = $1 order by refund_amount', [approvalId])).rows;
    expect(rows).toEqual([
      { ticket_id: seats[0]!.ticketId, refund_amount: 90_000 },
      { ticket_id: seats[1]!.ticketId, refund_amount: 100_000 },
    ]);
    expect((await new ApprovalBasisOrders(h.orders).basis(orderId))?.refundableAmount).toBe(0);
  });

  test('R-T26 ② PRF-175-FIX FX-13 세부 3 VOIDED로 끝난 재량 면제 행은 깎지 않고 VOIDED가 아닌 면제 행만 깎는다(면제 VOIDED 10,000·REFUNDED 5,000 → 남은 환급액 195,000)', async () => {
    const { orderId } = await ticketedOrder([100_000, 100_000]);
    for (const [status, amount] of [
      ['VOIDED', 10_000],
      ['REFUNDED', 5_000],
    ] as const) {
      const id = randomUUID();
      await admin.pool.query(
        `insert into order_cancellation (id, order_id, ticket_id, reason, days_before, within_24h, deduction_bp, deduction_amount, refund_amount, status, created_at, status_changed_at, approval_id, approval_kind)
         values ($1, $2, $3, 'EXCEPTION', 0, false, 0, 0, $4, $5, now(), now(), $1, 'DISCRETIONARY_WAIVER')`,
        [id, orderId, randomUUID(), amount, status],
      );
    }
    expect((await new ApprovalBasisOrders(harness().orders).basis(orderId))?.refundableAmount).toBe(195_000);
  });
});

// FX-14 세부 5·6(ADR-0423 결정 9, 계획 §1 D14): 보상이 FAILED로 끝나면 보상 실행기 틱 끝이 '환급 실패' 건을 한 번 연다.
// 새 칸 order_compensation.failure_case_opened_at과 부분 색인은 purchase 마이그레이션 0048(전체 감독 승인)이 더한다. 시험이 정한 저장소 면은
// DrizzleCompensation.pendingFailureCases(limit) → { orderId, failedAtMs }[](FAILED 시각 = 실패를 쓴 시각)·markFailureCaseOpened(orderId, nowMs) → boolean이다
describe('PRF-175-FIX FX-14 보상 실패 CS 건(통합)', () => {
  test('P-T39 ③ PRF-175-FIX FX-14 세부 5 실제 PostgreSQL: order_compensation에 failure_case_opened_at(timestamptz·빈 값 허용·기본값 없음)과 FAILED이면서 건을 열지 않은 행의 부분 색인이 있고, 칸이 빈 FAILED 행(두 사유)만 후보이며 STARTED·FENCED·COMPENSATED는 아니고, 연 시각은 한 번만 적힌다', async () => {
    expect((await admin.pool.query("select data_type, is_nullable, column_default from information_schema.columns where table_name = 'order_compensation' and column_name = 'failure_case_opened_at'")).rows).toEqual([
      { data_type: 'timestamp with time zone', is_nullable: 'YES', column_default: null },
    ]);
    const idx = (await admin.pool.query<{ indexdef: string }>("select indexdef from pg_indexes where tablename = 'order_compensation' and indexdef ilike '%failure_case_opened_at%'")).rows;
    expect(idx).toHaveLength(1);
    expect(idx[0]!.indexdef).toMatch(/ WHERE /);
    expect(idx[0]!.indexdef).toMatch(/status = 'FAILED'/);
    expect(idx[0]!.indexdef).toMatch(/failure_case_opened_at IS NULL/i);

    const h = harness();
    const store = h.compensations;
    const [failedEvent, failedException, started, fenced, compensated] = await Promise.all(Array.from({ length: 5 }, () => seedOrder('APPROVED', [10_000], { issueJob: 'DUE' })));
    for (const [w, reason] of [
      [failedEvent!, 'EVENT_CANCELLED'],
      [failedException!, 'EXCEPTION'],
      [started!, 'EXCEPTION'],
      [fenced!, 'EVENT_CANCELLED'],
      [compensated!, 'EXCEPTION'],
    ] as const) {
      expect(await store.start({ orderId: w.orderId, reason, nowMs: NOW - 10 * 60_000 })).toEqual({ status: 'CREATED' });
    }
    expect(await store.failed({ orderId: failedEvent!.orderId, code: 'REJECTED', nowMs: NOW - 3 * 60_000 })).toBe(true);
    expect(await store.failed({ orderId: failedException!.orderId, code: 'REFUND_ACCOUNT_REQUIRED', nowMs: NOW - 2 * 60_000 })).toBe(true);
    expect(await store.fenced({ orderId: fenced!.orderId, nowMs: NOW - 5 * 60_000 })).toBe(true);
    expect(await store.fenced({ orderId: compensated!.orderId, nowMs: NOW - 5 * 60_000 })).toBe(true);
    expect(await store.compensated({ orderId: compensated!.orderId, nowMs: NOW - 4 * 60_000 })).toEqual({ status: 'COMPENSATED' });

    const byOrder = (rows: readonly { orderId: string; failedAtMs: number }[]) => [...rows].sort((a, b) => (a.orderId < b.orderId ? -1 : 1));
    expect(byOrder(await store.pendingFailureCases(10))).toEqual(
      byOrder([
        { orderId: failedEvent!.orderId, failedAtMs: NOW - 3 * 60_000 },
        { orderId: failedException!.orderId, failedAtMs: NOW - 2 * 60_000 },
      ]),
    );
    expect(await store.pendingFailureCases(1)).toHaveLength(1);

    expect(await store.markFailureCaseOpened(failedEvent!.orderId, NOW)).toBe(true);
    expect(await store.markFailureCaseOpened(failedEvent!.orderId, NOW + 1_000)).toBe(false);
    expect(await store.markFailureCaseOpened(started!.orderId, NOW)).toBe(false);
    expect(await store.markFailureCaseOpened(compensated!.orderId, NOW)).toBe(false);
    const opened = (await admin.pool.query<{ order_id: string; opened: Date | null }>('select order_id::text, failure_case_opened_at as opened from order_compensation where failure_case_opened_at is not null')).rows;
    expect(opened.map((r) => [r.order_id, r.opened?.getTime()])).toEqual([[failedEvent!.orderId, NOW]]);
    expect(await store.pendingFailureCases(10)).toEqual([{ orderId: failedException!.orderId, failedAtMs: NOW - 2 * 60_000 }]);
  });

  test('P-T39 ③ PRF-175-FIX FX-14 세부 6 미발권 주문 환급(FX-12 흐름)의 보상 결제 취소가 REJECTED면 보상은 FAILED이고, 보상 실행기가 그 주문의 건 요청을 한 번(FAILED 시각과 함께) 보내 연 시각을 적으며 다음 틱에는 다시 보내지 않는다(ADR-0423 결정 9)', async () => {
    const w = await seedOrder('APPROVED', [10_000], { issueJob: 'DUE' });
    const h = harness();
    await h.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 10_000 });
    const fence = {
      async block() {
        return { blocked: true as const, alreadyEntered: 0 };
      },
    } satisfies TicketFencer;
    const compensator = {
      async cancel() {
        return { kind: 'FAILED' as const, code: 'REJECTED' };
      },
    } satisfies PaymentCompensator;
    const opens: { orderId: string; failedAtMs: number; nowMs: number }[] = [];
    // 새 선택 칸(계획 §3 purchase D14 failureNotice)은 따로 만든 값으로 펼친다: 구현 전 조립에도 기존 칸은 그대로다
    const failureWiring = {
      failureNotice: {
        async open(q: { orderId: string; failedAtMs: number; nowMs: number }) {
          opens.push({ orderId: q.orderId, failedAtMs: q.failedAtMs, nowMs: q.nowMs });
        },
      },
    };
    const runner = new CompensationRunner({
      jobs: h.compensations,
      fence: new FenceCompensation({ store: h.compensations, fence, clock }),
      cancel: new CancelCompensation({ store: h.compensations, payments: compensator, clock }),
      log: noopCompensationLog,
      signals: noopCompensationSignals,
      clock,
      ...failureWiring,
    });
    await runner.tick();
    await runner.tick();
    expect(await compensationOf(w.orderId)).toEqual([{ status: 'FAILED', reason: 'EXCEPTION' }]);
    expect(opens).toEqual([{ orderId: w.orderId, failedAtMs: NOW, nowMs: NOW }]);
    expect((await admin.pool.query<{ opened: Date | null }>('select failure_case_opened_at as opened from order_compensation where order_id = $1', [w.orderId])).rows[0]?.opened?.getTime()).toBe(NOW);
    await runner.tick();
    expect(opens).toHaveLength(1);
  });
});

// 시험 리뷰 TR-01·TR-02·TR-03(ADR-0423 결정 7 '금액'·'겹침'·'시작이 NOT_APPROVED면 409', 계획 §9-8): 보상 갈래도 승인 금액 = 주문 항목 합계이고,
// 진행 중 보상의 다시 실행은 그 보상 하나의 상태로 답하며, 시작 직전에 발권이 끝나면 409 뒤 같은 승인 ID로 발권된 주문의 길을 탄다
describe('PRF-175-FIX FX-12 보상 갈래의 금액·겹침·겨룸', () => {
  test('P-T39 ② PRF-175-FIX FX-12 세부 9 한 줄 10,000 발권 전 주문에 승인 금액 9,999·10,001·0은 보상을 시작하기 전에 422 approval-refund-amount-mismatch이고 보상 행 0·큐 행 그대로·결제·티켓 호출 0이다(TR-01)', async () => {
    const w = await seedOrder('APPROVED', [10_000], { issueJob: 'DUE' });
    const h = harness();
    for (const amount of [9_999, 10_001, 0]) {
      await expect(h.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount }), String(amount)).rejects.toMatchObject({
        status: 422,
        type: expect.stringContaining('approval-refund-amount-mismatch'),
      });
    }
    expect(await compensationOf(w.orderId)).toEqual([]);
    expect(await issueJobsOf(w.orderId)).toBe(1);
    expect([h.paymentCalls, h.ticketCalls]).toEqual([[], []]);
    expect(await cancellationRows(w.orderId)).toEqual([]);
  });

  test('P-T39 ② PRF-175-FIX FX-12 세부 10 두 줄(10,000·5,000) 발권 전 주문에 한 줄 몫 10,000은 422이고 보상 행 0, 합계 15,000은 REFUND_PENDING·보상 STARTED다(TR-01)', async () => {
    const w = await seedOrder('APPROVED', [10_000, 5_000], { issueJob: 'DUE' });
    const h = harness();
    await expect(h.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 10_000 })).rejects.toMatchObject({ status: 422, type: expect.stringContaining('approval-refund-amount-mismatch') });
    expect(await compensationOf(w.orderId)).toEqual([]);
    expect(await issueJobsOf(w.orderId)).toBe(1);
    expect(await h.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 15_000 })).toEqual({
      status: 'REFUND_PENDING',
      cancellationId: compensationCancellationIdOf(w.orderId),
      refundAmount: 15_000,
    });
    expect(await compensationOf(w.orderId)).toEqual([{ status: 'STARTED', reason: 'EXCEPTION' }]);
    expect([h.paymentCalls, h.ticketCalls]).toEqual([[], []]);
  });

  test('P-T39 ② PRF-175-FIX FX-12 세부 11 사유 EXCEPTION 보상으로 끝난(COMPENSATED) 주문에 9,999는 422이고 10,000은 REFUNDED(보상 취소 ID)이며 결제·티켓 호출·환급 행 0이다(TR-01, 이미 있는 보상 행에 답할 때도 같은 금액 검사)', async () => {
    const w = await seedOrder('COMPENSATED', [10_000], { compensated: true, compensationReason: 'EXCEPTION' });
    const h = harness();
    await expect(h.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 9_999 })).rejects.toMatchObject({ status: 422, type: expect.stringContaining('approval-refund-amount-mismatch') });
    expect(await h.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 10_000 })).toEqual({
      status: 'REFUNDED',
      cancellationId: compensationCancellationIdOf(w.orderId),
      refundAmount: 10_000,
    });
    expect([h.paymentCalls, h.ticketCalls]).toEqual([[], []]);
    expect(await cancellationRows(w.orderId)).toEqual([]);
  });

  /** 한 줄 10,000 주문의 어긋난 금액 둘(9,999·10,001)은 새 승인 ID로 보내도 422 approval-refund-amount-mismatch다(ADR-0423 결정 7 금액) */
  const expectAmountMismatch = async (h: ReturnType<typeof harness>, orderId: string): Promise<void> => {
    for (const amount of [9_999, 10_001]) {
      await expect(h.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId, amount }), String(amount)).rejects.toMatchObject({ status: 422, type: expect.stringContaining('approval-refund-amount-mismatch') });
    }
  };

  test('P-T39 ② PRF-175-FIX FX-12 세부 12 보상이 STARTED·FENCED로 진행 중일 때 같은 승인 ID 다시·다른 승인 ID 실행은 모두 REFUND_PENDING·같은 보상 취소 ID이고, 어긋난 금액(9,999·10,001)은 두 상태 모두 422이며, 보상 행은 하나(상태 그대로)이고 결제·티켓 호출 0·큐 행 0이다(TR-02·TR-16, ADR-0423 결정 7 겹침·금액)', async () => {
    const w = await seedOrder('APPROVED', [10_000], { issueJob: 'DUE' });
    const h = harness();
    const input = { kind: 'SYSTEM_FAULT_REFUND' as const, orderId: w.orderId, amount: 10_000 };
    const approvalId = randomUUID();
    const pending = { status: 'REFUND_PENDING', cancellationId: compensationCancellationIdOf(w.orderId), refundAmount: 10_000 };
    expect(await h.refunds.execute(approvalId, input)).toEqual(pending);
    expect(await h.refunds.execute(approvalId, input)).toEqual(pending);
    expect(await h.refunds.execute(randomUUID(), input)).toEqual(pending);
    // 이미 있는 보상 행에 답할 때도 같은 금액 검사(전액 취소라 항목 합계 10,000과 같아야 한다, 시험 리뷰 TR-16)
    await expectAmountMismatch(h, w.orderId);
    expect(await compensationOf(w.orderId)).toEqual([{ status: 'STARTED', reason: 'EXCEPTION' }]);

    expect(await h.compensations.fenced({ orderId: w.orderId, nowMs: NOW })).toBe(true);
    expect(await h.refunds.execute(approvalId, input)).toEqual(pending);
    expect(await h.refunds.execute(randomUUID(), input)).toEqual(pending);
    await expectAmountMismatch(h, w.orderId);
    expect(await compensationOf(w.orderId)).toEqual([{ status: 'FENCED', reason: 'EXCEPTION' }]);
    expect([h.paymentCalls, h.ticketCalls]).toEqual([[], []]);
    expect(await issueJobsOf(w.orderId)).toBe(0);
    expect(await cancellationRows(w.orderId)).toEqual([]);
  });

  test('P-T39 ② PRF-175-FIX FX-12 세부 13 겨룸 반대쪽: 주문을 읽은 뒤 보상 시작 직전에 발권이 끝나면(CONFIRMED·티켓 ID) 시작이 NOT_APPROVED라 409 approval-refund-conflict·보상 행·환급 행·호출 0이고, 같은 승인 ID로 다시 실행하면 발권된 주문의 길(티켓 취소·결제 취소·환급 행)로 REFUNDED다(TR-03, ADR-0423 결정 7)', async () => {
    const w = await seedOrder('APPROVED', [10_000], { issueJob: 'DUE' });
    const real = new DrizzleCompensation({ database, store: new DrizzleOrderStore({ clock }), clock });
    const issue = new DrizzleTicketIssue({ database, store: new DrizzleOrderStore({ clock }), clock: fakeClock({ now: NOW }) });
    const ticketId = randomUUID();
    let raced = false;
    // 어댑터 경계 주입: 보상 저장소의 start를 감싸, 처음 한 번은 부르기 직전에 발권 실행기가 성공을 반영하게 한다(실제 발권 큐·주문 전이)
    const racing: CompensationPort = {
      async start(i) {
        if (!raced) {
          raced = true;
          const job = await issue.claim(w.orderId, 30_000);
          expect(await issue.complete({ orderId: w.orderId, tickets: [{ seatId: w.lines[0]!.seatId, ticketId }], actor: 'system:ticket-issue', leaseUntilMs: job?.leaseUntilMs ?? 0 })).toMatchObject({ status: 'CONFIRMED' });
        }
        return real.start(i);
      },
      get: (orderId) => real.get(orderId),
    };
    const h = harness({ compensations: racing });
    const approvalId = randomUUID();
    const input = { kind: 'SYSTEM_FAULT_REFUND' as const, orderId: w.orderId, amount: 10_000 };
    await expect(h.refunds.execute(approvalId, input)).rejects.toMatchObject({ status: 409, type: expect.stringContaining('approval-refund-conflict') });
    expect(raced).toBe(true);
    expect(await orderStatusOf(w.orderId)).toBe('CONFIRMED');
    expect(await compensationOf(w.orderId)).toEqual([]);
    expect(await cancellationRows(w.orderId)).toEqual([]);
    expect([h.paymentCalls, h.ticketCalls]).toEqual([[], []]);

    expect(await h.refunds.execute(approvalId, input)).toEqual({ status: 'REFUNDED', cancellationId: approvalId, refundAmount: 10_000 });
    expect(h.ticketCalls).toEqual([expect.objectContaining({ orderId: w.orderId, ticketIds: [ticketId] })]);
    expect(h.paymentCalls).toEqual([{ amount: 10_000, cancellationId: approvalId, orderId: w.orderId, reason: 'EXCEPTION' }]);
    expect(await cancellationRows(w.orderId)).toEqual([{ ticket_id: ticketId, refund_amount: 10_000, status: 'REFUNDED', approval_id: approvalId }]);
  });
});

/** 고객 취소 한 건(티켓 하나, 공제 있음)을 넣고 주문을 T22(CONFIRMED → PARTIALLY_REFUNDED)로 옮긴다. 상태 이력 지연 제약 때문에 한 트랜잭션에 쓴다 */
async function customerCancel(orderId: string, ticketId: string, o: { refundAmount: number; deductionAmount: number; status: 'REFUNDED' | 'REFUND_PENDING' }): Promise<void> {
  const client = await admin.pool.connect();
  try {
    await client.query('begin');
    await client.query(
      `insert into order_cancellation (id, order_id, ticket_id, reason, days_before, within_24h, deduction_bp, deduction_amount, refund_amount, status, created_at, status_changed_at)
       values ($1, $2, $3, 'USER', 3, false, 1000, $4, $5, $6, $7, $7)`,
      [randomUUID(), orderId, ticketId, o.deductionAmount, o.refundAmount, o.status, new Date(NOW - DAY)],
    );
    await client.query(`update purchase_order set status = 'PARTIALLY_REFUNDED', event_seq = 2 where id = $1`, [orderId]);
    await client.query(`insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at) values ($1, 2, 'CONFIRMED', 'PARTIALLY_REFUNDED', 'T22', 'test', $2)`, [orderId, new Date(NOW - DAY)]);
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
const ticketIdsOf = (calls: unknown[]): unknown[] => calls.map((c) => (c as { ticketIds?: unknown }).ticketIds);

// 시험 리뷰 TR-06(계획 §9-10, ADR-0423 결정 8): 면제 몫은 이미 취소된 항목의 남은 공제부터, 그다음 취소되지 않은 항목을 줄 번호 차례로 0원까지 깎는다.
// 면제는 이미 환급된 티켓 기록이 있어도 실행되고, 시스템 잘못 환불은 남은 공제가 있으면 409, 끝나지 않은 고객 취소가 있으면 면제도 409다
describe('PRF-175-FIX FX-13 공제·면제 겹침', () => {
  test('R-T26 ② PRF-175-FIX FX-13 세부 4 취소 없는 두 줄(100,000·100,000)에 면제 150,000이면 남은 환급액 50,000(1번 0·2번 50,000)이고, 이어 시스템 잘못 환불 50,000은 2번 티켓 하나만 취소하고 결제 취소 50,000·환급 행은 2번 티켓 50,000이다', async () => {
    const { orderId, seats } = await ticketedOrder([100_000, 100_000]);
    const h = harness();
    await h.refunds.execute(randomUUID(), { kind: 'DISCRETIONARY_WAIVER', orderId, amount: 150_000 });
    expect((await new ApprovalBasisOrders(h.orders).basis(orderId))?.refundableAmount).toBe(50_000);
    const approvalId = randomUUID();
    expect(await h.refunds.execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId, amount: 50_000 })).toEqual({ status: 'REFUNDED', cancellationId: approvalId, refundAmount: 50_000 });
    expect(ticketIdsOf(h.ticketCalls)).toEqual([[seats[1]!.ticketId]]);
    expect(h.paymentCalls.map((c) => c.amount)).toEqual([150_000, 50_000]);
    expect((await admin.pool.query('select ticket_id::text, refund_amount from order_cancellation where approval_id = $1', [approvalId])).rows).toEqual([{ ticket_id: seats[1]!.ticketId, refund_amount: 50_000 }]);
  });

  test('R-T26 ② PRF-175-FIX FX-13 세부 5 2번 줄을 공제 10,000으로 고객 취소(환급 90,000)한 주문: 남은 환급액 110,000, 시스템 잘못 환불 110,000은 409·호출 0, 면제 10,000은 막히지 않고 공제부터 깎아 남은 환급액 100,000(2번 0·1번 100,000)이며 주문은 PARTIALLY_REFUNDED 그대로, 이어 시스템 잘못 환불 100,000은 1번 티켓만 취소·결제 취소 100,000이다', async () => {
    const { orderId, seats } = await ticketedOrder([100_000, 100_000]);
    await customerCancel(orderId, seats[1]!.ticketId, { refundAmount: 90_000, deductionAmount: 10_000, status: 'REFUNDED' });
    const h = harness();
    const basis = new ApprovalBasisOrders(h.orders);
    expect((await basis.basis(orderId))?.refundableAmount).toBe(110_000);
    await expect(h.refunds.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId, amount: 110_000 })).rejects.toMatchObject({ status: 409, type: expect.stringContaining('approval-refund-conflict') });
    expect([h.paymentCalls, h.ticketCalls]).toEqual([[], []]);

    const eventsBefore = await orderEventsOf(orderId);
    expect(eventsBefore.map((e) => e.to_status)).toEqual(['CONFIRMED', 'PARTIALLY_REFUNDED']);
    const waiverId = randomUUID();
    expect(await h.refunds.execute(waiverId, { kind: 'DISCRETIONARY_WAIVER', orderId, amount: 10_000 })).toEqual({ status: 'REFUNDED', cancellationId: waiverId, refundAmount: 10_000 });
    expect((await basis.basis(orderId))?.refundableAmount).toBe(100_000);
    // 면제는 티켓을 취소하지 않으므로 주문을 환급 끝(REFUNDED)으로 옮기지 않고 주문 사건도 내지 않는다
    // (transfer-refund §3.2 '티켓을 취소하지 않고 면제분만', 시험 이의 10·ADR-0423 결정 8)
    expect(await orderStatusOf(orderId)).toBe('PARTIALLY_REFUNDED');
    expect(await orderEventsOf(orderId)).toEqual(eventsBefore);

    const approvalId = randomUUID();
    expect(await h.refunds.execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId, amount: 100_000 })).toEqual({ status: 'REFUNDED', cancellationId: approvalId, refundAmount: 100_000 });
    expect(ticketIdsOf(h.ticketCalls)).toEqual([[seats[0]!.ticketId]]);
    expect(h.paymentCalls.map((c) => c.amount)).toEqual([10_000, 100_000]);
    expect((await admin.pool.query('select ticket_id::text, refund_amount from order_cancellation where approval_id = $1', [approvalId])).rows).toEqual([{ ticket_id: seats[0]!.ticketId, refund_amount: 100_000 }]);
  });

  test('R-T26 ② PRF-175-FIX FX-13 세부 6 같은 부분 취소 주문(2번 줄 공제 10,000)에 면제 15,000이면 공제 10,000을 먼저 깎고 남은 5,000을 1번 줄에서 깎아 남은 환급액 95,000이다', async () => {
    const { orderId, seats } = await ticketedOrder([100_000, 100_000]);
    await customerCancel(orderId, seats[1]!.ticketId, { refundAmount: 90_000, deductionAmount: 10_000, status: 'REFUNDED' });
    const h = harness();
    const waiverId = randomUUID();
    expect(await h.refunds.execute(waiverId, { kind: 'DISCRETIONARY_WAIVER', orderId, amount: 15_000 })).toEqual({ status: 'REFUNDED', cancellationId: waiverId, refundAmount: 15_000 });
    expect((await new ApprovalBasisOrders(h.orders).basis(orderId))?.refundableAmount).toBe(95_000);
    expect(h.ticketCalls).toEqual([]);
  });

  test('R-T26 ② PRF-175-FIX FX-13 세부 7 끝나지 않은 고객 취소(REFUND_PENDING)가 있으면 면제는 409 approval-refund-conflict이고 결제·티켓 호출 0·새 행 0이다', async () => {
    const { orderId, seats } = await ticketedOrder([100_000, 100_000]);
    await customerCancel(orderId, seats[1]!.ticketId, { refundAmount: 90_000, deductionAmount: 10_000, status: 'REFUND_PENDING' });
    const h = harness();
    await expect(h.refunds.execute(randomUUID(), { kind: 'DISCRETIONARY_WAIVER', orderId, amount: 5_000 })).rejects.toMatchObject({ status: 409, type: expect.stringContaining('approval-refund-conflict') });
    expect([h.paymentCalls, h.ticketCalls]).toEqual([[], []]);
    expect(await cancellationRows(orderId)).toHaveLength(1);
  });
});

// 시험 리뷰 TR-08: 단위 시험의 메모리 짝과 같은 보상 실패 후보 계약 시험표를 운영 짝(DrizzleCompensation)에 돌린다(표는 시험마다 beforeEach가 비운다)
compensationFailureContract('운영 짝 DrizzleCompensation', {
  store: () => new DrizzleCompensation({ database, store: new DrizzleOrderStore({ clock }), clock }),
  seed: async (status, atMs) => {
    const w = await seedOrder('APPROVED', [10_000], { issueJob: 'DUE' });
    const store = new DrizzleCompensation({ database, store: new DrizzleOrderStore({ clock }), clock });
    expect(await store.start({ orderId: w.orderId, reason: 'EXCEPTION', nowMs: atMs - 60_000 })).toEqual({ status: 'CREATED' });
    if (status === 'FAILED') expect(await store.failed({ orderId: w.orderId, code: 'REJECTED', nowMs: atMs })).toBe(true);
    if (status === 'FENCED' || status === 'COMPENSATED') expect(await store.fenced({ orderId: w.orderId, nowMs: atMs })).toBe(true);
    if (status === 'COMPENSATED') expect(await store.compensated({ orderId: w.orderId, nowMs: atMs })).toEqual({ status: 'COMPENSATED' });
    return w.orderId;
  },
});
