// R-T54: 승인 환불은 중간에 멈추거나 겹쳐도 한 번만 나간다(FIX-refund-retry-2026-12-16, 시험 담당 refund-1216-test).
// 정본: docs/features/transfer-refund.md §7.2 '실행의 돈 차례'·§11 R-T54, docs/data.md §4 8, ADR-0473. 값(100,000·150,000·70,000원, 1분, 409·422)은 그 문서에서 가져온다.
//
// 약속:
// - 돈의 정답은 purchase DB의 행이 아니라 결제사(pg-simulator)가 실제로 처리한 취소의 목록이다(pgCancels). 요청 수(pgRequests)도 결제사로 나간 HTTP로 센다.
// - purchase-svc의 ApprovalRefunds·저장소·gRPC 어댑터·환급 실행기, payment-svc의 gRPC 처리기·CancelConfirmedPayment·저장소, 시뮬레이터 HTTP가 모두 실제 코드다.
//   대역은 ticket-svc 답(같은 포트), 시계, 그리고 실제 부품을 감싸 넣는 실패·멈춤 자리(tap)뿐이다.
// - '프로세스가 죽었다'는 그 자리에서 영영 돌아오지 않게 하고(던지지 않는다), 새로 조립한 실행으로 이어 가는 것이다. 던지면 실행 코드가 잡아 뒷일을 할 수 있어 죽은 것과 다르다.
// - 시험마다 끝에 주문마다 결제 원장의 누적 취소액 = REFUNDED 취소 행 합 = 결제사 취소 합을 본다(agree, R-T54 마지막 문장).
import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { createDatabase, ensureOutboxPartitions, fakeClock, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { StaticPaymentGateways } from '../../payment-svc/src/modules/payment/adapters/pg/payment-gateways.js';
import { SimulatorPaymentGateway } from '../../payment-svc/src/modules/payment/adapters/pg/simulator-gateway.js';
import { PgCallGuards } from '../../payment-svc/src/modules/payment/domain/pg-call-guard.js';
import {
  CancelConfirmedPayment,
  CancelPayment,
  DrizzleConfirmJobs,
  DrizzlePaymentStore,
  GetPaymentDetail,
  NoKeyVirtualAccountCipher,
  paymentPackage,
  paymentServiceHandlers,
} from '../../payment-svc/src/modules/payment/server.js';
import { migratePayment } from '../../payment-svc/scripts/migrate.mjs';
import { buildSimulatorApp, type SimulatorApp } from '../../pg-simulator/src/index.js';
import { startGrpcServer } from '../../ticket-svc/src/grpc-server.js';
import { DrizzleOrderStore } from '../src/modules/booking/index.js';
import { MemorySeatMap } from '../src/modules/inventory/index.js';
import {
  ApprovalRefunds,
  DrizzleCancellationOrders,
  DrizzleCancellationWrites,
  DrizzlePendingCancellationConversions,
  type EntryRecords,
  GrpcPaymentCancellations,
  RefundAfterEntry,
  type TicketCancellations,
} from '../src/modules/refund/index.js';
import { migratePurchase } from '../scripts/migrate.mjs';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-16T10:00:00+09:00');
const DAY = 86_400_000;
const MINUTE = 60_000;
const SIM_KEY = 'sim_sk_refund_e2e';
/** 겨룸 시험의 되풀이 수(계획 §8.1) */
const ROUNDS = 20;

let clock: ReturnType<typeof fakeClock>;
/** 실제 부품은 파일에 하나라 시계도 하나를 본다(시험마다 beforeEach가 NOW로 되돌린다) */
const wall = { now: () => clock.now(), monotonicMs: () => clock.monotonicMs() };

let pgc: PostgresContainer | undefined;
let purchaseDb: Database;
let paymentDb: Database;
let admin: Database;
let paymentAdmin: Database;
let sim: SimulatorApp | undefined;
let paymentServer: { port: number; close(): Promise<void> } | undefined;
let paymentCancels: GrpcPaymentCancellations;
let seatMap: MemorySeatMap;
let orders: DrizzleCancellationOrders;
let writes: DrizzleCancellationWrites;
/** 결제사로 나간 취소 요청의 결제 키(HTTP로 나간 차례) */
const cancelPosts: string[] = [];
/** 승인 실행이 payment-svc에 부른 결제 취소(요청 안의 것만. 환급 실행기 몫은 없다) */
const requestCancels: { orderId: string; cancellationId: string; amount: number }[] = [];

const SIM_HEADERS = { authorization: `Basic ${Buffer.from(`${SIM_KEY}:`).toString('base64')}` };

beforeAll(async () => {
  clock = fakeClock({ now: NOW });
  pgc = await startPostgres();
  const client = new pg.Client({ connectionString: pgc.url });
  await client.connect();
  await client.query('create database payment');
  await client.end();
  const paymentUrl = pgc.url.replace(/\/peaket$/, '/payment');
  await migratePurchase(pgc.url);
  await migratePayment(paymentUrl);
  purchaseDb = createDatabase({ url: pgc.url, profile: 'general', max: 8, applicationName: 'r-t54-purchase' });
  paymentDb = createDatabase({ url: paymentUrl, profile: 'general', max: 8, applicationName: 'r-t54-payment' });
  admin = createDatabase({ url: pgc.url, profile: 'general', max: 4, applicationName: 'r-t54-purchase-admin' });
  paymentAdmin = createDatabase({ url: paymentUrl, profile: 'general', max: 4, applicationName: 'r-t54-payment-admin' });
  // Outbox 행 ID는 주입한 시계로 만든다. 고정 시계 날짜의 일 파티션을 두 DB에 따로 만든다
  await ensureOutboxPartitions(admin, wall);
  await ensureOutboxPartitions(paymentAdmin, wall);

  sim = buildSimulatorApp({ secretKey: SIM_KEY, clock: { now: () => clock.now() }, confirmLatency: { kind: 'none' } });
  const simUrl = await sim.listen({ host: '127.0.0.1', port: 0 });
  const counting: typeof fetch = (input, init) => {
    const at = /^\/v1\/payments\/([^/]+)\/cancel$/.exec(new URL(String(input)).pathname);
    if (at !== null) cancelPosts.push(decodeURIComponent(at[1]!));
    return fetch(input, init);
  };
  const gateways = new StaticPaymentGateways([
    new SimulatorPaymentGateway({ baseUrl: simUrl, secretKey: SIM_KEY, clientKey: 'sim_ck_r_t54', callsPerSecond: 10_000, fetch: counting }),
  ]);
  const jobs = new DrizzleConfirmJobs({ database: paymentDb, clock: wall });
  const confirmed = new CancelConfirmedPayment({
    store: jobs,
    gateways,
    guards: new PgCallGuards({
      gateways,
      podCount: 1,
      clock: wall,
      signals: { throttled: () => undefined, limit: () => undefined, inflight: () => undefined, saturated: () => undefined },
      log: { throttledFirst: () => undefined },
    }),
    clock: wall,
  });
  const notHere = (what: string) => ({ execute: async () => Promise.reject(new Error(`이 시험은 ${what}을 부르지 않는다`)) });
  const getPayment = new GetPaymentDetail({
    reader: new DrizzlePaymentStore({ database: paymentDb, batchDatabase: paymentDb }),
    signals: { getPayment: () => undefined },
    cipher: new NoKeyVirtualAccountCipher(),
    depositLog: { infoMissing: () => undefined, accountUnsaved: () => undefined, accountUnopened: () => undefined },
    depositSignals: { fieldFailure: () => undefined },
    clock: wall,
  });
  paymentServer = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    services: [
      {
        definition: paymentPackage().PaymentService.service,
        handlers: paymentServiceHandlers(
          { accept: notHere('승인 명령') as never, batchGet: notHere('결과 당기기') as never, getPayment, cancelPayment: new CancelPayment(notHere('입금 전 취소'), confirmed, jobs) },
          () => undefined,
        ),
      },
    ],
  });
  paymentCancels = new GrpcPaymentCancellations({ address: `127.0.0.1:${paymentServer.port}` });
  seatMap = new MemorySeatMap();
  orders = new DrizzleCancellationOrders(purchaseDb, seatMap);
  writes = new DrizzleCancellationWrites(purchaseDb, new DrizzleOrderStore({ clock: wall }));
}, 180_000);

afterAll(async () => {
  paymentCancels?.close();
  await paymentServer?.close();
  await sim?.close();
  await Promise.allSettled([purchaseDb?.close(), paymentDb?.close(), admin?.close(), paymentAdmin?.close()]);
  pgc?.stop();
});

beforeEach(async () => {
  clock = fakeClock({ now: NOW });
  cancelPosts.length = 0;
  requestCancels.length = 0;
  await sim!.inject({ method: 'DELETE', url: '/sim/faults', headers: SIM_HEADERS });
  // 환급 실행기는 DB 전체의 행을 집으므로 앞 시험의 행을 지운다(결제 쪽은 주문 ID가 새것이라 남겨도 닿지 않는다)
  for (const table of ['approval_refund', 'order_cancellation', 'order_item', 'order_event', 'purchase_order', 'outbox']) await admin.pool.query(`delete from ${table}`);
});

// ---- 씨앗 ----

interface Seeded {
  readonly eventId: string;
  readonly orderId: string;
  readonly accountId: string;
  readonly tickets: readonly string[];
  readonly paymentKey: string;
  readonly paid: number;
}

/** 발권이 끝난 주문(closed면 티켓 없이 닫힌 주문에 과금된 것), 시뮬레이터에서 실제로 승인된 결제, 그 결제의 원장을 한 벌 만든다 */
async function paidOrder(prices: readonly number[], o: { accountId?: string; entryOpensAtMs?: number; closed?: 'FAILED' | 'EXPIRED' } = {}): Promise<Seeded> {
  const eventId = randomUUID();
  const orderId = randomUUID();
  const accountId = o.accountId ?? randomUUID();
  const seats = prices.map((price) => ({ seatId: randomUUID(), ticketId: randomUUID(), price }));
  const paid = prices.reduce((sum, p) => sum + p, 0);
  const status = o.closed ?? 'CONFIRMED';
  seatMap.put(
    { eventId, layoutVersion: 'v1', seatCount: 10, perAccountLimit: 4, saleEndsAtMs: NOW + 6 * DAY, tierPrices: { R: Math.max(...prices) }, ...(o.entryOpensAtMs === undefined ? {} : { entryOpensAtMs: o.entryOpensAtMs }) },
    seats.map((s, index) => ({ seatId: s.seatId, index, sectionId: 'A', sectionIndex: 0, seatOffset: index, tierId: 'R' })),
  );
  const bookedAt = new Date(NOW - 12 * DAY);
  // 주문과 첫 이력은 한 트랜잭션에 쓴다(지연 제약 order_status_has_event)
  const client = await admin.pool.connect();
  try {
    await client.query('begin');
    await client.query(
      `insert into purchase_order (id, account_id, event_id, status, amount, event_seq, idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
       values ($1, $2, $3, $8, $4, 1, $5, 'v1', 'PICK', $6, $7, 'ps-r-t54')`,
      [orderId, accountId, eventId, paid, randomUUID(), bookedAt, randomUUID(), status],
    );
    await client.query(`insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at) values ($1, 1, null, $3, $4, 'test', $2)`, [orderId, bookedAt, status, o.closed === undefined ? 'T18' : 'T8']);
    for (const [i, seat] of seats.entries()) {
      await client.query(`insert into order_item (order_id, line_no, seat_id, tier, section_id, unit_price, ticket_id) values ($1, $2, $3, 'R', 'A', $4, $5)`, [orderId, i + 1, seat.seatId, seat.price, o.closed === undefined ? seat.ticketId : null]);
    }
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  const { paymentKey } = await simCall<{ paymentKey: string }>('POST', '/sim/authenticate', { orderId, amount: paid });
  expect(await simCall<{ status: string }>('POST', '/v1/payments/confirm', { paymentKey, orderId, amount: paid })).toMatchObject({ status: 'DONE' });
  await paymentAdmin.pool.query(
    `insert into payment (id, order_id, event_id, attempt_id, attempt_no, pg, pg_payment_ref, amount, status, idempotency_key, authenticated_at, created_at, approved_at, status_changed_at)
     values ($1, $2, $3, $4, 1, 'SIMULATOR', $5, $6, 'APPROVED', $7, $8, $8, $8, $8)`,
    [randomUUID(), orderId, eventId, randomUUID(), paymentKey, paid, `confirm-${orderId}`, bookedAt],
  );
  return { eventId, orderId, accountId, tickets: o.closed === undefined ? seats.map((s) => s.ticketId) : [], paymentKey, paid };
}

/** 같은 결제자의 주문 둘(각 100,000원)과 그 둘을 묶은 재량 면제 150,000원의 승인 본문(R-T54 ①) */
async function waiverOfTwo() {
  const first = await paidOrder([100_000]);
  const second = await paidOrder([100_000], { accountId: first.accountId });
  return { first, second, input: { kind: 'DISCRETIONARY_WAIVER' as const, orderId: first.orderId, orderIds: [second.orderId], amount: 150_000 } };
}

/** 입장 시작 뒤 취소로 마감 뒤 환급을 기다리는 보류 취소(권면 100,000원, 공제 30,000원, 환급 70,000원, R-T54 ⑤) */
async function heldCancellation(): Promise<{ w: Seeded; cancellationId: string }> {
  const w = await paidOrder([100_000]);
  const cancellationId = randomUUID();
  await admin.pool.query(
    `insert into order_cancellation (id, order_id, ticket_id, reason, days_before, within_24h, deduction_bp, deduction_amount, refund_amount, status, refund_due_at, created_at, status_changed_at)
     values ($1, $2, $3, 'USER', 0, false, 3000, 30000, 70000, 'REQUESTED', $4, $5, $5)`,
    [cancellationId, w.orderId, w.tickets[0], new Date(NOW + 9 * DAY), new Date(NOW - MINUTE)],
  );
  return { w, cancellationId };
}

// ---- 결제사(정답) ----

async function simCall<T>(method: 'GET' | 'POST', url: string, payload?: object): Promise<T> {
  const r = await sim!.inject({ method, url, headers: SIM_HEADERS, ...(payload === undefined ? {} : { payload }) });
  if (r.statusCode >= 300) throw new Error(`시뮬레이터 ${method} ${url}: ${r.statusCode} ${r.payload}`);
  return (r.payload === '' ? {} : JSON.parse(r.payload)) as T;
}

/** 결제사가 실제로 처리한 취소의 금액(처리한 차례) */
const pgCancels = async (w: Seeded): Promise<number[]> => {
  const p = await simCall<{ cancels?: { cancelAmount: number }[] | null }>('GET', `/v1/payments/${w.paymentKey}`);
  return (p.cancels ?? []).map((c) => c.cancelAmount);
};
/** 결제사로 나간 취소 요청 수(처리되지 않은 것도 센다) */
const pgRequests = (...ws: Seeded[]): number => cancelPosts.filter((key) => ws.some((w) => w.paymentKey === key)).length;
/** 그 주문의 다음 결제사 취소 한 번을 끊는다. applied면 결제사는 처리했고 답만 잃는다 */
const dropNextCancel = (w: Seeded, applied: boolean) => simCall('POST', '/sim/faults', { op: 'cancel', kind: 'drop', applied, times: 1, orderId: w.orderId });

// ---- 기록 ----

interface Row {
  id: string;
  refund_amount: number;
  status: string;
  approval_id: string | null;
  refund_failed_at: Date | null;
}
const rowsOf = async (w: Seeded): Promise<Row[]> =>
  (await admin.pool.query<Row>('select id::text, refund_amount, status, approval_id::text, refund_failed_at from order_cancellation where order_id = $1 order by created_at, refund_amount desc, id', [w.orderId])).rows;
const statusesOf = async (w: Seeded): Promise<string[]> => (await rowsOf(w)).map((r) => `${r.status} ${r.refund_amount}`);
const approvalRowOf = async (approvalId: string) =>
  (await admin.pool.query<{ status: string; amount: number; refund_amount: number }>('select status, amount::int as amount, refund_amount::int as refund_amount from approval_refund where approval_id = $1', [approvalId])).rows;
const orderStatusOf = async (w: Seeded) => (await admin.pool.query<{ status: string }>('select status from purchase_order where id = $1', [w.orderId])).rows[0]?.status;
/** 첫 이력(씨앗) 뒤의 주문 사건 */
const orderEventsOf = async (w: Seeded) =>
  (await admin.pool.query<{ to_status: string; cause: string; actor: string }>('select to_status, cause, actor from order_event where order_id = $1 and seq > 1 order by seq', [w.orderId])).rows;
/** 그 회차로 나간 주문 사건(Outbox)의 종류와 환급액 */
const outboxOf = async (w: Seeded): Promise<{ type: string; refundAmount?: number }[]> =>
  (await admin.pool.query<{ payload: Buffer }>('select payload from outbox where msg_key = $1 order by id', [w.eventId])).rows.map((r) => {
    const e = JSON.parse(Buffer.from(r.payload).toString('utf8')) as { type: string; refundAmount?: number | null };
    return { type: e.type, ...(typeof e.refundAmount === 'number' ? { refundAmount: e.refundAmount } : {}) };
  });
const ledgerOf = async (w: Seeded) =>
  (await paymentAdmin.pool.query<{ status: string; cancelled: number }>('select status, cancelled_amount::int as cancelled from payment where order_id = $1', [w.orderId])).rows[0];
/** 결제 취소 건(payment_cancel): 멱등키와 금액 */
const paymentCancelsOf = async (w: Seeded) =>
  (await paymentAdmin.pool.query<{ key: string; amount: number }>('select c.idempotency_key as key, c.amount::int as amount from payment_cancel c join payment p on p.id = c.payment_id where p.order_id = $1 order by c.amount desc', [w.orderId])).rows;

/** R-T54 마지막 문장: 주문마다 결제 원장의 누적 취소액 = REFUNDED 취소 행 합 = 결제사 취소 합 */
async function agree(...ws: Seeded[]): Promise<void> {
  for (const w of ws) {
    const pgSum = (await pgCancels(w)).reduce((sum, a) => sum + a, 0);
    const refunded = (await rowsOf(w)).filter((r) => r.status === 'REFUNDED').reduce((sum, r) => sum + r.refund_amount, 0);
    expect({ 원장: (await ledgerOf(w))?.cancelled, 환급행: refunded }).toEqual({ 원장: pgSum, 환급행: pgSum });
  }
}

// ---- 실행 조립과 끼어들 자리 ----

/** 실제 메서드 하나를 감싼다. call을 부르면 실제 코드가 돈다 */
type Hook = (call: () => Promise<unknown>, args: readonly unknown[]) => Promise<unknown>;
type Hooks = Readonly<Record<string, Hook>>;

/** 실제 부품을 그대로 쓰되 hooks에 있는 메서드만 감싼다. 부품에 없는 메서드는 없는 그대로다 */
function tap<T extends object>(target: T, hooks: Hooks): T {
  return new Proxy(target, {
    get(t, p) {
      const value: unknown = Reflect.get(t, p, t);
      if (typeof value !== 'function') return value;
      const real = (...args: unknown[]): Promise<unknown> => Reflect.apply(value, t, args) as Promise<unknown>;
      const hook = typeof p === 'string' ? hooks[p] : undefined;
      return hook === undefined ? real : (...args: unknown[]) => hook(() => real(...args), args);
    },
  });
}

/** ticket-svc CancelTickets와 같은 답을 주는 대역: 첫 취소는 REFUND_NOW, 같은 취소 ID의 다시 부름도 같은 답, 다른 취소 ID면 ALREADY_CANCELLED(ticket.proto) */
function ticketSvc(): TicketCancellations & { readonly calls: { orderId: string; cancellationId: string }[] } {
  const cancelled = new Map<string, string>();
  const calls: { orderId: string; cancellationId: string }[] = [];
  return {
    calls,
    async cancel(q) {
      calls.push({ orderId: q.orderId, cancellationId: q.cancellationId });
      const before = q.ticketIds.map((t) => cancelled.get(t)).find((id) => id !== undefined && id !== q.cancellationId);
      if (before !== undefined) return { result: 'ALREADY_CANCELLED', firstCancellationId: before, firstResult: 'REFUND_NOW', firstCancelledAtMs: clock.now() };
      for (const t of q.ticketIds) cancelled.set(t, q.cancellationId);
      return 'REFUND_NOW';
    },
  };
}

/** 승인 실행 하나(파드 하나)를 조립한다. 부를 때마다 새것이라 '프로세스가 다시 떴다'도 이것이다 */
function approvals(o: { writes?: Hooks; orders?: Hooks; cancel?: Hook; tickets?: TicketCancellations } = {}): ApprovalRefunds {
  const tapped = tap(writes, o.writes ?? {});
  const deps = {
    orders: tap(orders, o.orders ?? {}),
    writes: tapped,
    approvalWrites: tapped,
    tickets: o.tickets ?? ticketSvc(),
    payments: tap(paymentCancels, {
      cancel: (call, args) => {
        const q = args[0] as { orderId: string; cancellationId: string; amount: number };
        requestCancels.push({ orderId: q.orderId, cancellationId: q.cancellationId, amount: q.amount });
        return o.cancel === undefined ? call() : o.cancel(call, args);
      },
    }),
    clock: wall,
  };
  return new ApprovalRefunds(deps);
}

/** 환급 실행기 한 틱(운영 RefundAfterEntry). 표는 모두 입장 기록이 없다 */
function tick() {
  const entries: EntryRecords = { lookup: async (ids) => new Map(ids.map((id) => [id, { found: true, entered: false }])) };
  return new RefundAfterEntry({ writes, claims: writes, payments: paymentCancels, entries, orders, nowMs: () => clock.now() }).run();
}

/**
 * 취소 행을 넣는 쓰기를 처음 한 번 실패시킨다(DB 연결이 끊긴 것처럼 실제 쓰기 앞에서 던진다).
 * create는 옛 차례의 이름이다. 둘 다 걸어 두어 구현 전 트리도 '메서드가 없다'가 아니라 돈으로 실패한다
 */
function rowWriteFailsOnce(): Hooks {
  let left = 1;
  const hook: Hook = async (call) => {
    if (left > 0) {
      left -= 1;
      throw new Error('purchase DB 연결이 끊겼다');
    }
    return call();
  };
  return { beginApproval: hook, create: hook };
}

/** 결제 취소 뒤의 상태 쓰기를 모두 실패시킨다. 옛 차례에서는 결제 취소 뒤의 첫 쓰기가 create다 */
function stateWriteFails(): Hooks {
  const broken: Hook = async () => Promise.reject(new Error('purchase DB 연결이 끊겼다'));
  return { updateStatus: broken, create: broken };
}

/** 멈춤 자리. stop()은 돌아오지 않고, at은 거기 닿은 때다 */
function halt() {
  let reached: () => void = () => undefined;
  const at = new Promise<void>((r) => {
    reached = r;
  });
  return {
    at,
    stop: (): Promise<never> => {
      reached();
      return new Promise<never>(() => undefined);
    },
  };
}

/** 실행이 멈춤 자리에 닿을 때까지 기다린다. 닿지 않고 끝나면 실패다 */
async function runUntil(at: Promise<void>, run: Promise<unknown>): Promise<void> {
  await Promise.race([
    at,
    run.then((v) => {
      throw new Error(`멈출 자리에 닿지 않고 끝났다: ${JSON.stringify(v)}`);
    }),
  ]);
}

/** n개가 모두 올 때까지 기다리는 문 */
function meeting(n: number): () => Promise<void> {
  let arrived = 0;
  let open: () => void = () => undefined;
  const gate = new Promise<void>((r) => {
    open = r;
  });
  return async () => {
    arrived += 1;
    if (arrived >= n) open();
    await gate;
  };
}

/** 금액을 계산할 값(byOrder·cancellationsOf)을 둘 다 읽은 바로 뒤에 한 번 끼어든다. 어느 쪽을 먼저 읽든 같다 */
function afterReads(intrude: () => Promise<unknown>): Hooks {
  const read = new Set<string>();
  const hookOf =
    (name: string): Hook =>
    async (call) => {
      const value = await call();
      const before = read.size;
      read.add(name);
      if (before === 1 && read.size === 2) await intrude();
      return value;
    };
  return { byOrder: hookOf('byOrder'), cancellationsOf: hookOf('cancellationsOf') };
}

/** 끝난 값이나 오류를 한 모양으로(답의 상태, 문제 응답의 HTTP 상태, 그 밖은 오류 글) */
const outcomeOf = (run: Promise<{ status: string }>): Promise<string | number> =>
  run.then(
    (v) => v.status,
    (e: unknown) => (e as { status?: number }).status ?? (e as Error).message,
  );

/** ADR-0473 결정 5: UUID 버전 8(SHA-256('approval-refund:' + 승인 ID + ':' + 주문 ID)의 앞 16바이트). 시험이 따로 계산한다 */
function approvalCancellationIdOf(approvalId: string, orderId: string): string {
  const b = Buffer.from(createHash('sha256').update(`approval-refund:${approvalId}:${orderId}`).digest().subarray(0, 16));
  b[6] = (b[6]! & 0x0f) | 0x80;
  b[8] = (b[8]! & 0x3f) | 0x80;
  return b.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

describe('R-T54 ① 취소 행 쓰기 실패', () => {
  test('R-T54 ① 세부 1 [ASVS v5.0.0-2.3.3] 주문 둘 면제 150,000원의 행 쓰기가 실패하면 결제사 취소와 행이 0건이고, 같은 승인을 다시 실행하면 첫 주문 100,000원·둘째 주문 50,000원이 한 번씩만 나간다', async () => {
    const { first, second, input } = await waiverOfTwo();
    const approvalId = randomUUID();
    const pod = approvals({ writes: rowWriteFailsOnce() });

    const failed = await outcomeOf(pod.execute(approvalId, input));
    const afterFailure = { 첫주문: await pgCancels(first), 둘째주문: await pgCancels(second), 행: [await statusesOf(first), await statusesOf(second)], 승인기록: await approvalRowOf(approvalId) };
    const retried = await pod.execute(approvalId, input);

    expect({ 첫주문: await pgCancels(first), 둘째주문: await pgCancels(second) }).toEqual({ 첫주문: [100_000], 둘째주문: [50_000] });
    expect(failed).toBe('purchase DB 연결이 끊겼다');
    expect(afterFailure).toEqual({ 첫주문: [], 둘째주문: [], 행: [[], []], 승인기록: [] });
    expect(retried).toEqual({ status: 'REFUNDED', cancellationId: approvalId, refundAmount: 150_000 });
    expect([await statusesOf(first), await statusesOf(second)]).toEqual([['REFUNDED 100000'], ['REFUNDED 50000']]);
    expect(await approvalRowOf(approvalId)).toEqual([{ status: 'REFUNDED', amount: 150_000, refund_amount: 150_000 }]);
    await agree(first, second);
  });

  test('R-T54 ① 세부 2 [ASVS v5.0.0-2.3.3] 시스템 잘못 환불에서 둘째 주문의 행이 실제로 기본 키에 걸리면 첫 주문의 행·주문 상태·주문 사건·Outbox도 남지 않고 결제사 취소가 0건이며, 막힌 까닭이 풀린 뒤 같은 승인이 끝까지 간다', async () => {
    const first = await paidOrder([100_000]);
    const second = await paidOrder([100_000], { accountId: first.accountId });
    const other = await paidOrder([100_000]);
    const approvalId = randomUUID();
    const blocked = approvalCancellationIdOf(approvalId, second.orderId);
    await admin.pool.query(
      `insert into order_cancellation (id, order_id, ticket_id, reason, days_before, within_24h, deduction_bp, deduction_amount, refund_amount, status, created_at, status_changed_at)
       values ($1, $2, $3, 'USER', 3, false, 0, 0, 1, 'VOIDED', $4, $4)`,
      [blocked, other.orderId, other.tickets[0], new Date(NOW - DAY)],
    );
    const input = { kind: 'SYSTEM_FAULT_REFUND' as const, orderId: first.orderId, orderIds: [second.orderId], amount: 200_000 };
    // ticket-svc는 앞 시도의 티켓 취소를 기억한다: 다시 실행이 다른 취소 ID를 쓰면 ALREADY_CANCELLED다
    const tickets = ticketSvc();

    await approvals({ tickets }).execute(approvalId, input).catch(() => undefined);
    expect({
      결제사: [await pgCancels(first), await pgCancels(second)],
      행: [await rowsOf(first), await rowsOf(second)],
      승인기록: await approvalRowOf(approvalId),
      주문: [await orderStatusOf(first), await orderStatusOf(second)],
      사건: [await orderEventsOf(first), await orderEventsOf(second)],
      outbox: [await outboxOf(first), await outboxOf(second)],
    }).toEqual({ 결제사: [[], []], 행: [[], []], 승인기록: [], 주문: ['CONFIRMED', 'CONFIRMED'], 사건: [[], []], outbox: [[], []] });

    await admin.pool.query('delete from order_cancellation where id = $1', [blocked]);
    expect(await approvals({ tickets }).execute(approvalId, input)).toEqual({ status: 'REFUNDED', cancellationId: approvalId, refundAmount: 200_000 });
    expect([await pgCancels(first), await pgCancels(second)]).toEqual([[100_000], [100_000]]);
    expect((await rowsOf(second)).map((r) => r.id)).toEqual([blocked]);
    await agree(first, second);
  });

  test('R-T54 ① 세부 3 주문 하나 면제 50,000원의 행 쓰기가 실패한 뒤 다른 승인 ID로 다시 올려도 결제사 취소는 50,000원 한 번이다', async () => {
    const w = await paidOrder([100_000]);
    const input = { kind: 'DISCRETIONARY_WAIVER' as const, orderId: w.orderId, amount: 50_000 };
    await approvals({ writes: rowWriteFailsOnce() })
      .execute(randomUUID(), input)
      .catch(() => undefined);
    const again = randomUUID();
    const answer = await approvals().execute(again, input);

    expect(await pgCancels(w)).toEqual([50_000]);
    expect(answer).toEqual({ status: 'REFUNDED', cancellationId: again, refundAmount: 50_000 });
    expect(await statusesOf(w)).toEqual(['REFUNDED 50000']);
    await agree(w);
  });
});

describe('R-T54 ② 결제 취소 전후에 멈춤', () => {
  test('R-T54 ② 세부 1 [ASVS v5.0.0-2.3.4] 결제 취소 뒤 상태 쓰기가 모두 실패해도 던지지 않고 REFUND_PENDING이며, 같은 승인을 다시 실행해도 결제사를 부르지 않고 1분 뒤 실행기가 모두 REFUNDED로 끝낸다(취소 합 150,000원)', async () => {
    const { first, second, input } = await waiverOfTwo();
    const approvalId = randomUUID();
    const answered = await outcomeOf(approvals({ writes: stateWriteFails() }).execute(approvalId, input));
    const before = pgRequests(first, second);
    const again = await approvals().execute(approvalId, input);
    const requestsOfRetry = pgRequests(first, second) - before;
    clock.advance(MINUTE);
    await tick();

    expect({ 첫주문: await pgCancels(first), 둘째주문: await pgCancels(second) }).toEqual({ 첫주문: [100_000], 둘째주문: [50_000] });
    expect(answered).toBe('REFUND_PENDING');
    expect(again).toEqual({ status: 'REFUND_PENDING', cancellationId: approvalId, refundAmount: 150_000 });
    expect(requestsOfRetry).toBe(0);
    expect([await statusesOf(first), await statusesOf(second)]).toEqual([['REFUNDED 100000'], ['REFUNDED 50000']]);
    expect(await approvalRowOf(approvalId)).toEqual([{ status: 'REFUNDED', amount: 150_000, refund_amount: 150_000 }]);
    await agree(first, second);
  });

  // 멈춤 자리 넷: 몇 번째 결제 취소의 앞인가 뒤인가. '뒤'는 결제사가 답한 다음, 그 답을 적기 전이다
  test.each([
    { where: '커밋한 뒤 첫 결제 취소 전에', nth: 1, after: false, sent: [0, 0] },
    { where: '첫 결제 취소의 답을 받고 적기 전에', nth: 1, after: true, sent: [100_000, 0] },
    { where: '두 결제 취소 사이에', nth: 2, after: false, sent: [100_000, 0] },
    { where: '마지막 결제 취소의 답을 받고 적기 전에', nth: 2, after: true, sent: [100_000, 50_000] },
  ])('R-T54 ② 세부 2 프로세스가 $where 죽으면 같은 승인 다시 실행은 결제사를 부르지 않고, 실행기는 59.999초에는 집지 않다가 1분에 남은 몫만 보내 주문마다 한 번씩 나간다', async ({ nth, after, sent }) => {
    const { first, second, input } = await waiverOfTwo();
    const approvalId = randomUUID();
    const dead = halt();
    let calls = 0;
    const cancel: Hook = async (call) => {
      calls += 1;
      if (calls !== nth) return call();
      if (after) await call();
      return dead.stop();
    };
    await runUntil(dead.at, approvals({ cancel }).execute(approvalId, input));
    const total = async (w: Seeded) => (await pgCancels(w)).reduce((sum, a) => sum + a, 0);
    const atDeath = [await total(first), await total(second)];
    const requestsAtDeath = pgRequests(first, second);

    const again = await outcomeOf(approvals().execute(approvalId, input));
    clock.advance(MINUTE - 1);
    const early = await tick();
    const requestsBeforeMinute = pgRequests(first, second) - requestsAtDeath;
    clock.advance(1);
    await tick();

    expect({ 첫주문: await pgCancels(first), 둘째주문: await pgCancels(second) }).toEqual({ 첫주문: [100_000], 둘째주문: [50_000] });
    expect(atDeath).toEqual(sent);
    expect(again).toBe('REFUND_PENDING');
    expect({ 실행기: early.refunded + early.pending + early.failed, 결제사요청: requestsBeforeMinute }).toEqual({ 실행기: 0, 결제사요청: 0 });
    expect([await statusesOf(first), await statusesOf(second)]).toEqual([['REFUNDED 100000'], ['REFUNDED 50000']]);
    expect(await approvals().execute(approvalId, input)).toEqual({ status: 'REFUNDED', cancellationId: approvalId, refundAmount: 150_000 });
    await agree(first, second);
  });
});

describe('R-T54 ③ 같은 승인의 동시 실행', () => {
  test(
    `R-T54 ③ 같은 승인을 동시에 두 번 실행하고 실행기를 돌려도 주문마다 행 하나·결제사 취소 한 번이고 두 답의 취소 ID·금액이 같다(${ROUNDS}회)`,
    async () => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const { first, second, input } = await waiverOfTwo();
        const approvalId = randomUUID();
        // 두 실행이 모두 마지막 주문까지 읽은 뒤에 함께 놓아준다(한쪽이 먼저 끝나 다시 실행이 되는 길을 막는다)
        const meet = meeting(2);
        const together: Hooks = {
          byOrder: async (call, args) => {
            const value = await call();
            if (args[0] === second.orderId) await meet();
            return value;
          },
        };
        const answers = await Promise.all([1, 2].map(() => approvals({ orders: together }).execute(approvalId, input)));
        clock.advance(MINUTE);
        await tick();

        expect({ 첫주문: await pgCancels(first), 둘째주문: await pgCancels(second) }, `${round + 1}회`).toEqual({ 첫주문: [100_000], 둘째주문: [50_000] });
        expect([await statusesOf(first), await statusesOf(second)], `${round + 1}회`).toEqual([['REFUNDED 100000'], ['REFUNDED 50000']]);
        expect(answers.map((a) => ({ id: a.cancellationId, amount: a.refundAmount }))).toEqual([1, 2].map(() => ({ id: approvalId, amount: 150_000 })));
        expect(await approvalRowOf(approvalId)).toEqual([{ status: 'REFUNDED', amount: 150_000, refund_amount: 150_000 }]);
        await agree(first, second);
      }
    },
    120_000,
  );
});

describe('R-T54 ③ 같은 승인이 읽는 도중 먼저 적힘', () => {
  type Kind = '재량 면제' | '시스템 잘못 환불' | '보류 취소 이어 받기';
  /** 종류마다의 주문, 승인 본문, 답의 취소 ID, 결제사 취소 목록 */
  async function scene(kind: Kind, approvalId: string) {
    if (kind === '재량 면제') {
      const { first, second, input } = await waiverOfTwo();
      return { ws: [first, second], input, receipt: approvalId, sent: [[100_000], [50_000]] };
    }
    if (kind === '시스템 잘못 환불') {
      const w = await paidOrder([100_000, 80_000]);
      return { ws: [w], input: { kind: 'SYSTEM_FAULT_REFUND' as const, orderId: w.orderId, amount: 180_000 }, receipt: approvalId, sent: [[100_000, 80_000]] };
    }
    const { w, cancellationId } = await heldCancellation();
    return { ws: [w], input: { kind: 'SYSTEM_FAULT_REFUND' as const, orderId: cancellationId, amount: 70_000 }, receipt: cancellationId, sent: [[70_000]] };
  }
  const cases = (['재량 면제', '시스템 잘못 환불', '보류 취소 이어 받기'] as const).flatMap((kind) =>
    [
      { read: 'approvalRefundOf', at: '승인의 행이 없다고 읽은 직후' },
      { read: 'cancellationsOf', at: '취소 행을 읽은 직후' },
    ].flatMap((where) => [
      { kind, ...where, winner: '행만 적고 멈추면', finished: false, status: 'REFUND_PENDING' },
      { kind, ...where, winner: '끝까지 가면', finished: true, status: 'REFUNDED' },
    ]),
  );

  test.each(cases)('R-T54 ③ 세부 2 $kind: 진 쪽이 $at 같은 승인이 먼저 $winner 진 쪽은 409·422가 아니라 저장된 상태($status)로 답하고 결제사를 부르지 않는다', async ({ kind, read, finished, status }) => {
    const approvalId = randomUUID();
    const { ws, input, receipt, sent } = await scene(kind, approvalId);
    // ticket-svc는 하나다: 같은 취소 ID의 티켓 취소는 두 실행이 나눠 본다
    const tickets = ticketSvc();
    let winner: string | number | undefined;
    let requestsOfWinner = 0;
    const between: Hook = async (call) => {
      const value = await call();
      if (winner !== undefined) return value;
      winner = '실행 중';
      if (finished) {
        winner = await outcomeOf(approvals({ tickets }).execute(approvalId, input));
      } else {
        const dead = halt();
        await runUntil(dead.at, approvals({ tickets, cancel: () => dead.stop() }).execute(approvalId, input));
        winner = '멈춤';
      }
      requestsOfWinner = pgRequests(...ws);
      return value;
    };
    const loser = await approvals({ tickets, orders: { [read]: between } })
      .execute(approvalId, input)
      .catch((e: unknown) => ({ 오류: (e as { status?: number }).status ?? (e as Error).message }));
    const requestsOfLoser = pgRequests(...ws) - requestsOfWinner;

    expect(winner).toBe(finished ? 'REFUNDED' : '멈춤');
    expect({ 답: loser, 결제사요청: requestsOfLoser }).toEqual({ 답: { status, cancellationId: receipt, refundAmount: input.amount }, 결제사요청: 0 });
    clock.advance(MINUTE);
    await tick();
    for (const [i, w] of ws.entries()) {
      expect(await pgCancels(w)).toEqual(sent[i]);
      expect(await statusesOf(w)).toEqual(sent[i]!.map((amount) => `REFUNDED ${amount}`));
    }
    expect(await approvalRowOf(approvalId)).toEqual([{ status: 'REFUNDED', amount: input.amount, refund_amount: input.amount }]);
    await agree(...ws);
  });

  test(
    `R-T54 ③ 세부 3 같은 승인의 보류 취소 이어 받기 둘이 읽기를 마친 뒤 겨루면 둘 다 그 취소 ID·70,000원의 저장된 상태로 답하고 승인 기록 하나·결제사 취소 70,000원 한 번이다(${ROUNDS}회)`,
    async () => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const { w, cancellationId } = await heldCancellation();
        const approvalId = randomUUID();
        // 두 실행이 모두 이어 받기 쓰기 앞에 온 뒤 놓아준다: 그때는 어느 쪽도 상대의 행을 보지 못했다
        const meet = meeting(2);
        const together: Hooks = {
          resumeForApproval: async (call) => {
            await meet();
            return call();
          },
        };
        const answers = await Promise.all(
          [1, 2].map(() =>
            approvals({ writes: together })
              .execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId: cancellationId, amount: 70_000 })
              .then(
                (a) => ({ id: a.cancellationId, amount: a.refundAmount, settled: a.status === 'REFUNDED' || a.status === 'REFUND_PENDING' }),
                (e: unknown) => ({ 오류: (e as { status?: number }).status ?? (e as Error).message }),
              ),
          ),
        );
        const requests = pgRequests(w);
        clock.advance(MINUTE);
        await tick();

        expect(answers, `${round + 1}회`).toEqual([1, 2].map(() => ({ id: cancellationId, amount: 70_000, settled: true })));
        expect({ 요청: requests, 결제사: await pgCancels(w), 행: await statusesOf(w), 승인기록: await approvalRowOf(approvalId) }, `${round + 1}회`).toEqual({
          요청: 1,
          결제사: [70_000],
          행: ['REFUNDED 70000'],
          승인기록: [{ status: 'REFUNDED', amount: 70_000, refund_amount: 70_000 }],
        });
        await agree(w);
      }
    },
    120_000,
  );
});

describe('R-T54 ④ 티켓이 여럿인 주문에서 결제사 결과를 모름', () => {
  test.each([
    { name: '세부 1 결제사가 처리하지 않고', applied: false, atOnce: [] },
    { name: '세부 2 결제사가 처리한 뒤', applied: true, atOnce: [100_000] },
  ])('R-T54 ④ $name 끊으면 답은 REFUND_PENDING이고, 1분 뒤 실행기 첫 틱이 두 행을 모두 REFUNDED로 끝낸다(결제사 취소 100,000원 둘, 실패 표시 없음)', async ({ applied, atOnce }) => {
    const w = await paidOrder([100_000, 100_000]);
    const approvalId = randomUUID();
    await dropNextCancel(w, applied);
    const answer = await approvals().execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 200_000 });
    const afterRequest = await pgCancels(w);
    clock.advance(MINUTE);
    await tick();

    expect(await pgCancels(w)).toEqual([100_000, 100_000]);
    expect((await rowsOf(w)).map((r) => [r.status, r.refund_amount, r.refund_failed_at])).toEqual([
      ['REFUNDED', 100_000, null],
      ['REFUNDED', 100_000, null],
    ]);
    expect(answer).toEqual({ status: 'REFUND_PENDING', cancellationId: approvalId, refundAmount: 200_000 });
    expect(afterRequest).toEqual(atOnce);
    expect(await ledgerOf(w)).toEqual({ status: 'CANCELED', cancelled: 200_000 });
    expect(await orderStatusOf(w)).toBe('REFUNDED');
    await agree(w);
  });

  test('R-T54 ④ 세부 3 앞 행의 결과를 모르면 같은 주문의 뒤 행은 그 요청에서 부르지 않고 다른 주문은 부르며, 남은 행은 실행기가 같은 취소 ID·금액으로 끝낸다', async () => {
    const pair = await paidOrder([100_000, 80_000]);
    const single = await paidOrder([70_000], { accountId: pair.accountId });
    const approvalId = randomUUID();
    await dropNextCancel(pair, false);
    const answer = await approvals().execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId: pair.orderId, orderIds: [single.orderId], amount: 250_000 });
    expect(requestCancels).toEqual([
      { orderId: pair.orderId, cancellationId: approvalId, amount: 100_000 },
      { orderId: single.orderId, cancellationId: approvalCancellationIdOf(approvalId, single.orderId), amount: 70_000 },
    ]);
    expect(answer).toEqual({ status: 'REFUND_PENDING', cancellationId: approvalId, refundAmount: 250_000 });
    expect([await pgCancels(pair), await pgCancels(single)]).toEqual([[], [70_000]]);

    clock.advance(MINUTE);
    await tick();
    expect([await pgCancels(pair), await pgCancels(single)]).toEqual([[100_000, 80_000], [70_000]]);
    // 취소 행 하나가 결제 취소 건 하나다(docs/data.md §4 8). 멱등키는 cancel-{취소 행 ID}다
    expect(await paymentCancelsOf(pair)).toEqual((await rowsOf(pair)).map((r) => ({ key: `cancel-${r.id}`, amount: r.refund_amount })));
    await agree(pair, single);
  });

  test('R-T54 ④ 세부 4 이미 한 장을 환급해 잔액이 남은 주문의 나머지 두 장도 결과를 모른 뒤 자동 환불이 100,000원·100,000원으로 끝내고, 앞서 나간 100,000원을 다시 보내지 않는다', async () => {
    const w = await paidOrder([100_000, 100_000, 100_000]);
    const fan = randomUUID();
    const base = { cancellationId: fan, orderId: w.orderId, reason: 'USER' as const };
    expect(await writes.create({ ...base, ticketId: w.tickets[0]!, daysBefore: 11, within24h: false, deductionBp: 0, deductionAmount: 0, refundAmount: 100_000, status: 'REFUND_PENDING', nowMs: NOW, actor: `account:${w.accountId}` })).toEqual({ status: 'CREATED' });
    expect(await paymentCancels.cancel({ ...base, amount: 100_000, deadlineMs: 5_000 })).toBe('CANCELLED');
    expect(await writes.updateStatus({ cancellationId: fan, status: 'REFUNDED', nowMs: NOW })).toBe(true);

    await dropNextCancel(w, true);
    await approvals().execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 200_000 });
    clock.advance(MINUTE);
    await tick();
    expect(await pgCancels(w)).toEqual([100_000, 100_000, 100_000]);
    expect((await rowsOf(w)).map((r) => [r.status, r.refund_amount, r.refund_failed_at])).toEqual(Array.from({ length: 3 }, () => ['REFUNDED', 100_000, null]));
    expect(await ledgerOf(w)).toEqual({ status: 'CANCELED', cancelled: 300_000 });
    expect(await orderStatusOf(w)).toBe('REFUNDED');
    await agree(w);
  });

  test('R-T54 ④ 세부 5 결제사가 앞 행을 거절하면 답은 REFUND_PENDING이고 뒤 행은 그 요청에서 부르지 않으며, 1분 뒤 실행기가 거절된 행만 환급 실패로 표시하고 뒤 행은 환급한다', async () => {
    const w = await paidOrder([100_000, 80_000]);
    await simCall('POST', '/sim/faults', { op: 'cancel', kind: 'decline', code: 'NOT_CANCELABLE_PAYMENT', times: 1, orderId: w.orderId });
    const answer = await approvals().execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 180_000 });
    expect(requestCancels.map((c) => c.amount)).toEqual([100_000]);
    expect(answer.status).toBe('REFUND_PENDING');
    expect((await rowsOf(w)).map((r) => [r.status, r.refund_failed_at])).toEqual([
      ['REFUND_PENDING', null],
      ['REFUND_PENDING', null],
    ]);
    clock.advance(MINUTE);
    await tick();
    expect(await pgCancels(w)).toEqual([80_000]);
    expect((await rowsOf(w)).map((r) => [r.status, r.refund_amount, r.refund_failed_at !== null])).toEqual([
      ['REFUND_PENDING', 100_000, true],
      ['REFUNDED', 80_000, false],
    ]);
    await agree(w);
  });
});

describe('R-T54 ⑤ 보류 취소 이어 받기와 회차 취소', () => {
  test.each([
    { name: '상태 쓰기가 실패하면', died: false },
    { name: '프로세스가 결제 취소 전에 죽으면', died: true },
  ])('R-T54 ⑤ 세부 1 보류 취소 70,000원을 이어 받다 $name 회차 취소는 100,000원으로 전환하지 못하고(NOT_REQUESTED), 실행기 뒤 행과 결제사 취소가 70,000원으로 같다', async ({ died }) => {
    const { w, cancellationId } = await heldCancellation();
    const approvalId = randomUUID();
    const input = { kind: 'SYSTEM_FAULT_REFUND' as const, orderId: cancellationId, amount: 70_000 };
    if (died) {
      const dead = halt();
      await runUntil(dead.at, approvals({ cancel: () => dead.stop() }).execute(approvalId, input));
    } else {
      await approvals({ writes: stateWriteFails() })
        .execute(approvalId, input)
        .catch(() => undefined);
    }
    const converted = await new DrizzlePendingCancellationConversions(purchaseDb).convert({ cancellationId, eventCancellationRequestId: randomUUID(), refundAmount: 100_000, nowMs: clock.now() });
    clock.advance(MINUTE);
    await tick();

    expect({ 전환: converted, 행: await statusesOf(w), 결제사: await pgCancels(w) }).toEqual({ 전환: 'NOT_REQUESTED', 행: ['REFUNDED 70000'], 결제사: [70_000] });
    expect((await rowsOf(w))[0]).toMatchObject({ id: cancellationId, approval_id: approvalId });
    expect(await approvals().execute(approvalId, input)).toEqual({ status: 'REFUNDED', cancellationId, refundAmount: 70_000 });
    await agree(w);
  });

  test.each([
    { name: 'CS가 그 취소를 무효로 끝내면', by: 'CS', status: 'VOIDED 70000' },
    { name: '회차 취소가 100,000원으로 전환하면', by: '회차 취소', status: 'REFUND_PENDING 100000' },
  ])('R-T54 ⑤ 세부 2 보류 취소를 읽은 뒤 이어 받기 전에 $name 409 approval-refund-conflict이고 결제 취소는 0건이며 그 행은 그대로다', async ({ by, status }) => {
    const { w, cancellationId } = await heldCancellation();
    const intrude = (): Promise<unknown> =>
      by === 'CS'
        ? writes.updateStatus({ cancellationId, status: 'VOIDED', nowMs: clock.now() })
        : new DrizzlePendingCancellationConversions(purchaseDb).convert({ cancellationId, eventCancellationRequestId: randomUUID(), refundAmount: 100_000, nowMs: clock.now() });
    const approvalId = randomUUID();
    const outcome = await outcomeOf(approvals({ orders: afterReads(intrude) }).execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId: cancellationId, amount: 70_000 }));

    expect({ 결제사: await pgCancels(w), 요청: pgRequests(w), 답: outcome, 행: await statusesOf(w), 승인기록: await approvalRowOf(approvalId) }).toEqual({ 결제사: [], 요청: 0, 답: 409, 행: [status], 승인기록: [] });
    await agree(w);
  });

  test('R-T54 ⑤ 세부 3 다른 승인이 만들고 이상 표시가 없는 보류 취소를 새 승인이 이어 받으려 하면 409이고 결제 취소와 새 승인의 기록은 0건이며 처음 승인 ID가 남는다', async () => {
    const w = await paidOrder([100_000], { entryOpensAtMs: NOW - 1 });
    const owner = randomUUID();
    expect(await approvals().execute(owner, { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 100_000 })).toEqual({ status: 'REQUESTED', cancellationId: owner, refundAmount: 100_000 });
    const late = randomUUID();
    const outcome = await outcomeOf(approvals().execute(late, { kind: 'SYSTEM_FAULT_REFUND', orderId: owner, amount: 100_000 }));

    expect({ 결제사: await pgCancels(w), 답: outcome, 행: (await rowsOf(w)).map((r) => [r.status, r.approval_id]), 승인기록: await approvalRowOf(late) }).toEqual({ 결제사: [], 답: 409, 행: [['REQUESTED', owner]], 승인기록: [] });
    await agree(w);
  });

  test('R-T54 ⑤ 세부 4 입장 기록이 나와 이상 표시된 보류 취소(entry_recorded_at 있음, refund_due_at 빔)도 이어 받는다: 상태 쓰기가 실패하면 REFUND_PENDING이고 1분 뒤 실행기가 REFUNDED로 끝내며 결제사 취소는 70,000원 한 번이다', async () => {
    const { w, cancellationId } = await heldCancellation();
    // 환급 실행기가 이상 표시를 남기는 실제 쓰기다(입장 시각을 적고 환급 시각을 비운다)
    expect(await writes.markEntryRecorded(cancellationId, NOW - MINUTE, NOW)).toBe(true);
    const seeded = async () => (await admin.pool.query('select entry_recorded_at is not null as entered, refund_due_at is null as no_due, status from order_cancellation where id = $1', [cancellationId])).rows;
    expect(await seeded()).toEqual([{ entered: true, no_due: true, status: 'REQUESTED' }]);

    const approvalId = randomUUID();
    const outcome = await outcomeOf(approvals({ writes: stateWriteFails() }).execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId: cancellationId, amount: 70_000 }));
    const afterRequest = await statusesOf(w);
    clock.advance(MINUTE);
    await tick();
    expect({ 답: outcome, 요청뒤: afterRequest, 행: await statusesOf(w), 결제사: await pgCancels(w) }).toEqual({ 답: 'REFUND_PENDING', 요청뒤: ['REFUND_PENDING 70000'], 행: ['REFUNDED 70000'], 결제사: [70_000] });
    expect(await approvalRowOf(approvalId)).toEqual([{ status: 'REFUNDED', amount: 70_000, refund_amount: 70_000 }]);
    await agree(w);
  });
});

describe('R-T54 ⑥ 앞 승인이 멈춘 주문의 다른 승인', () => {
  test('R-T54 ⑥ 결제 취소 뒤 멈춘 면제 50,000원이 끝나기 전에는 다른 승인이 409이고 새 결제 취소가 0건이며, 끝난 뒤에는 60,000원이 422, 남은 50,000원이 200이다', async () => {
    const w = await paidOrder([100_000]);
    const dead = halt();
    const waiver = (amount: number) => ({ kind: 'DISCRETIONARY_WAIVER' as const, orderId: w.orderId, amount });
    const diesAfterAnswer: Hook = async (call) => {
      await call();
      return dead.stop();
    };
    await runUntil(dead.at, approvals({ cancel: diesAfterAnswer }).execute(randomUUID(), waiver(50_000)));
    const requests = pgRequests(w);
    const other = await outcomeOf(approvals().execute(randomUUID(), waiver(50_000)));
    expect({ 결제사: await pgCancels(w), 답: other, 새요청: pgRequests(w) - requests, 행: await statusesOf(w) }).toEqual({ 결제사: [50_000], 답: 409, 새요청: 0, 행: ['REFUND_PENDING 50000'] });

    clock.advance(MINUTE);
    await tick();
    expect(await statusesOf(w)).toEqual(['REFUNDED 50000']);
    expect(await outcomeOf(approvals().execute(randomUUID(), waiver(60_000)))).toBe(422);
    const last = randomUUID();
    expect(await approvals().execute(last, waiver(50_000))).toEqual({ status: 'REFUNDED', cancellationId: last, refundAmount: 50_000 });
    expect(await pgCancels(w)).toEqual([50_000, 50_000]);
    await agree(w);
  });
});

describe('R-T54 ⑦ 같은 주문의 다른 승인·취소와 겹침', () => {
  const waiver = (w: Seeded) => ({ kind: 'DISCRETIONARY_WAIVER' as const, orderId: w.orderId, amount: 80_000 });

  test(
    `R-T54 ⑦ 세부 1 같은 주문(100,000원)의 80,000원 면제 승인 둘을 동시에 실행하면 하나만 실행되고 다른 하나는 409다(행 하나·결제사 취소 80,000원 한 번, ${ROUNDS}회)`,
    async () => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const w = await paidOrder([100_000]);
        const meet = meeting(2);
        const together: Hooks = {
          byOrder: async (call) => {
            const value = await call();
            await meet();
            return value;
          },
        };
        const answers = await Promise.all([1, 2].map(() => outcomeOf(approvals({ orders: together }).execute(randomUUID(), waiver(w)))));
        clock.advance(MINUTE);
        await tick();

        expect({ 결제사: await pgCancels(w), 행: await statusesOf(w), 답: answers.map(String).sort() }, `${round + 1}회`).toEqual({ 결제사: [80_000], 행: ['REFUNDED 80000'], 답: ['409', 'REFUNDED'] });
        await agree(w);
      }
    },
    120_000,
  );

  test(
    `R-T54 ⑦ 세부 4 주문 둘을 서로 반대 차례로 묶은 두 승인(각 150,000원)을 동시에 실행해도 서로 기다리다 깨지지 않고 하나만 실행되며 다른 하나는 409다(결제사 취소 합 150,000원, ${ROUNDS}회)`,
    async () => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const { first, second, input } = await waiverOfTwo();
        const reversed = { ...input, orderId: second.orderId, orderIds: [first.orderId] };
        const meet = meeting(2);
        const run = (body: typeof input) => {
          const last = body.orderIds[0];
          const together: Hooks = {
            byOrder: async (call, args) => {
              const value = await call();
              if (args[0] === last) await meet();
              return value;
            },
          };
          return outcomeOf(approvals({ orders: together }).execute(randomUUID(), body));
        };
        const answers = await Promise.all([run(input), run(reversed)]);
        clock.advance(MINUTE);
        await tick();

        const sent = [...(await pgCancels(first)), ...(await pgCancels(second))];
        // 잠금 차례가 엇갈리면 PostgreSQL이 한쪽을 교착(40P01)으로 끊어 409가 아닌 오류가 나온다(docs/data.md §4 8 '주문 ID 차례')
        expect({ 결제사: sent.sort((a, b) => a - b), 답: answers.map(String).sort() }, `${round + 1}회`).toEqual({ 결제사: [50_000, 100_000], 답: ['409', 'REFUNDED'] });
        await agree(first, second);
      }
    },
    120_000,
  );

  test('R-T54 ⑦ 세부 2 금액을 읽는 두 조회(byOrder·cancellationsOf) 사이에 다른 승인이 끝까지 실행돼도 낡은 남은 금액으로 쓰지 않는다(409 또는 422, 행 하나·결제사 취소 80,000원 한 번)', async () => {
    const w = await paidOrder([100_000]);
    let inner: string | number | undefined;
    let intruded = false;
    const between: Hook = async (call) => {
      const value = await call();
      if (!intruded) {
        intruded = true;
        inner = await outcomeOf(approvals().execute(randomUUID(), waiver(w)));
      }
      return value;
    };
    const late = await outcomeOf(approvals({ orders: { byOrder: between, cancellationsOf: between } }).execute(randomUUID(), waiver(w)));
    expect(inner).toBe('REFUNDED');
    expect({ 결제사: await pgCancels(w), 행: await statusesOf(w), 요청: pgRequests(w) }).toEqual({ 결제사: [80_000], 행: ['REFUNDED 80000'], 요청: 1 });
    expect([409, 422]).toContain(late);
    await agree(w);
  });

  test.each([
    { name: '회차 취소 일괄 환불이 같은 표의 취소 행(100,000원)을', prices: [100_000], refund: 100_000, deduction: 0, reason: 'EVENT_CANCELLED' as const },
    { name: '팬이 둘째 표의 취소 행(공제 10,000원, 환급 90,000원)을', prices: [100_000, 100_000], refund: 90_000, deduction: 10_000, reason: 'USER' as const },
  ])('R-T54 ⑦ 세부 3 금액을 계산한 뒤 $name 먼저 만들면 승인 환불은 409이고 결제 취소 0건·새 행 0건이며, 그 취소만 한 번 나간다', async ({ prices, refund, deduction, reason }) => {
    const w = await paidOrder(prices);
    const cancellationId = randomUUID();
    const intrude = () =>
      writes.create({
        cancellationId,
        orderId: w.orderId,
        ticketId: w.tickets.at(-1)!,
        reason,
        daysBefore: 7,
        within24h: false,
        deductionBp: deduction === 0 ? 0 : 1_000,
        deductionAmount: deduction,
        refundAmount: refund,
        status: 'REFUND_PENDING',
        nowMs: clock.now(),
        actor: reason === 'USER' ? `account:${w.accountId}` : 'system:event-refund',
        ...(reason === 'EVENT_CANCELLED' ? { eventCancellationRequestId: randomUUID() } : {}),
      });
    const approvalId = randomUUID();
    const outcome = await outcomeOf(approvals({ orders: afterReads(intrude) }).execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: w.paid }));
    expect({ 결제사: await pgCancels(w), 요청: pgRequests(w), 답: outcome, 행: await statusesOf(w), 승인기록: await approvalRowOf(approvalId) }).toEqual({ 결제사: [], 요청: 0, 답: 409, 행: [`REFUND_PENDING ${refund}`], 승인기록: [] });

    // 먼저 온 취소는 자기 길(결제 취소 뒤 REFUNDED)로 끝난다
    expect(await paymentCancels.cancel({ cancellationId, orderId: w.orderId, amount: refund, reason, deadlineMs: 5_000 })).toBe('CANCELLED');
    expect(await writes.updateStatus({ cancellationId, status: 'REFUNDED', nowMs: clock.now() })).toBe(true);
    expect(await pgCancels(w)).toEqual([refund]);
    await agree(w);
  });
});

describe('R-T54 ⑧ 승인이 만든 보류 취소가 이상 표시된 뒤 다른 승인이 환급', () => {
  /**
   * 승인 A가 입장 시작 뒤 만든 보류 행(실제 실행)을 환급 실행기가 이상 표시한 모양(실제 markEntryRecorded)으로 만든다.
   * flagged는 이상 표시할 행의 차례다. 행은 환급액이 큰 차례로 돌려준다
   */
  async function flagged(prices: readonly number[], marks: readonly number[]) {
    const w = await paidOrder(prices, { entryOpensAtMs: NOW - 1 });
    const owner = randomUUID();
    const ownerInput = { kind: 'SYSTEM_FAULT_REFUND' as 'SYSTEM_FAULT_REFUND' | 'MINOR_CONTRACT_CANCEL', orderId: w.orderId, amount: w.paid };
    expect(await approvals().execute(owner, ownerInput)).toEqual({ status: 'REQUESTED', cancellationId: owner, refundAmount: w.paid });
    const rows = await rowsOf(w);
    for (const i of marks) expect(await writes.markEntryRecorded(rows[i]!.id, NOW - MINUTE, NOW)).toBe(true);
    const take = (i: number) => ({ kind: 'SYSTEM_FAULT_REFUND' as const, orderId: rows[i]!.id, amount: rows[i]!.refund_amount });
    return { w, owner, ownerInput, rows, take };
  }
  const recordOf = async (approvalId: string) => (await approvalRowOf(approvalId)).map((r) => `${r.status} ${r.refund_amount}`);

  test('R-T54 ⑧ 세부 1 이상 표시된 남의 보류 취소(100,000원)를 새 승인이 취소 ID로 환급하면 REFUNDED이고 결제사 취소는 한 번이며, 행의 승인 ID는 처음 승인 그대로이고 두 승인의 기록이 모두 REFUNDED다', async () => {
    const { w, owner, take } = await flagged([100_000], [0]);
    const cs = randomUUID();
    const answer = await approvals()
      .execute(cs, take(0))
      .catch((e: unknown) => ({ 오류: (e as { status?: number }).status ?? (e as Error).message }));
    expect({ 답: answer, 결제사: await pgCancels(w), 행: (await rowsOf(w)).map((r) => [r.id, r.status, r.approval_id]), 처음승인: await recordOf(owner), 새승인: await recordOf(cs) }).toEqual({
      답: { status: 'REFUNDED', cancellationId: owner, refundAmount: 100_000 },
      결제사: [100_000],
      행: [[owner, 'REFUNDED', owner]],
      처음승인: ['REFUNDED 100000'],
      새승인: ['REFUNDED 100000'],
    });
    expect(await orderStatusOf(w)).toBe('REFUNDED');
    await agree(w);
  });

  test.each(['SYSTEM_FAULT_REFUND', 'MINOR_CONTRACT_CANCEL'] as const)(
    'R-T54 ⑧ 세부 2 (처음 승인의 종류 %s) 상태 쓰기가 실패해 REFUND_PENDING일 때와 1분 뒤 실행기가 끝낸 때에 두 승인을 각각 다시 실행하면 둘 다 그때의 저장된 상태·같은 취소 ID·100,000원이고 결제사를 더 부르지 않는다',
    async (kind) => {
      const { w, owner, ownerInput, take } = await flagged([100_000], [0]);
      // 행의 종류는 처음 승인의 것이다. 새 승인(시스템 잘못 환불)의 다시 실행을 그 종류와 견주면 '종류 다름' 409가 된다
      await admin.pool.query('update order_cancellation set approval_kind = $2 where id = $1', [owner, kind]);
      await admin.pool.query('update approval_refund set kind = $2 where approval_id = $1', [owner, kind]);
      const cs = randomUUID();
      const first = await outcomeOf(approvals({ writes: stateWriteFails() }).execute(cs, take(0)));

      /** 두 승인을 새로 뜬 파드에서 다시 실행한 답과, 그 사이 결제사로 나간 요청 수 */
      const rerun = async () => {
        const before = pgRequests(w);
        const settled = (p: Promise<object>) => p.catch((e: unknown) => ({ 오류: (e as { status?: number }).status ?? (e as Error).message }));
        const 처음승인 = await settled(approvals().execute(owner, { ...ownerInput, kind }));
        const 새승인 = await settled(approvals().execute(cs, take(0)));
        return { 처음승인, 새승인, 요청: pgRequests(w) - before, 기록: [await recordOf(owner), await recordOf(cs)] };
      };
      const pending = await rerun();
      clock.advance(MINUTE);
      await tick();
      const done = await rerun();

      const stored = (status: string) => ({ status, cancellationId: owner, refundAmount: 100_000 });
      expect({ 첫답: first, 결제사: await pgCancels(w) }).toEqual({ 첫답: 'REFUND_PENDING', 결제사: [100_000] });
      expect(pending).toEqual({ 처음승인: stored('REFUND_PENDING'), 새승인: stored('REFUND_PENDING'), 요청: 0, 기록: [['REFUND_PENDING 100000'], ['REFUND_PENDING 100000']] });
      expect(done).toEqual({ 처음승인: stored('REFUNDED'), 새승인: stored('REFUNDED'), 요청: 0, 기록: [['REFUNDED 100000'], ['REFUNDED 100000']] });
      await agree(w);
    },
  );

  test.each([
    { name: '㉮ 같은 새 승인 둘이면 둘 다 저장된 상태로 답하고', same: true },
    { name: '㉯ 서로 다른 승인 둘이면 하나만 환급하고 다른 하나는 기록 없이 409이고', same: false },
  ])(
    `R-T54 ⑧ 세부 3 읽기를 마친 뒤 겨루는 이상 표시 환불은 $name, 결제사 취소는 100,000원 한 번이다(${ROUNDS}회)`,
    async ({ same }) => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const { w, owner, take } = await flagged([100_000], [0]);
        const one = randomUUID();
        const ids = [one, same ? one : randomUUID()];
        const meet = meeting(2);
        const together: Hooks = {
          resumeForApproval: async (call) => {
            await meet();
            return call();
          },
        };
        const answers = await Promise.all(
          ids.map((id) =>
            approvals({ writes: together })
              .execute(id, take(0))
              .then(
                (a) => `${a.cancellationId === owner ? '처음 행' : a.cancellationId} ${a.refundAmount}`,
                (e: unknown) => String((e as { status?: number }).status ?? (e as Error).message),
              ),
          ),
        );
        const requests = pgRequests(w);
        clock.advance(MINUTE);
        await tick();

        const won = '처음 행 100000';
        expect({ 답: [...answers].sort(), 결제사: await pgCancels(w), 요청: requests }, `${round + 1}회`).toEqual({ 답: (same ? [won, won] : ['409', won]).sort(), 결제사: [100_000], 요청: 1 });
        const records = await Promise.all(ids.map(recordOf));
        expect(records, `${round + 1}회`).toEqual(answers.map((a) => (a === won ? ['REFUNDED 100000'] : [])));
        expect((await rowsOf(w)).map((r) => [r.status, r.approval_id])).toEqual([['REFUNDED', owner]]);
        await agree(w);
      }
    },
    120_000,
  );

  test('R-T54 ⑧ 세부 3 ㉰ 읽은 뒤 회차 취소가 먼저 전환하면 새 승인은 409이고 결제 취소와 새 승인의 기록은 0건이며 행은 처음 승인 ID 그대로다', async () => {
    const { w, owner, take } = await flagged([100_000], [0]);
    const convert = () => new DrizzlePendingCancellationConversions(purchaseDb).convert({ cancellationId: owner, eventCancellationRequestId: randomUUID(), refundAmount: 100_000, nowMs: clock.now() });
    const cs = randomUUID();
    let reached = false;
    const intrude = async () => {
      reached = true;
      expect(await convert()).toBe('CONVERTED');
    };
    const outcome = await outcomeOf(approvals({ orders: afterReads(intrude) }).execute(cs, take(0)));
    expect(reached).toBe(true);
    expect({ 답: outcome, 결제사: await pgCancels(w), 요청: pgRequests(w), 새승인: await recordOf(cs), 행: (await rowsOf(w)).map((r) => [r.status, r.approval_id]) }).toEqual({ 답: 409, 결제사: [], 요청: 0, 새승인: [], 행: [['REFUND_PENDING', owner]] });
    await agree(w);
  });

  test('R-T54 ⑧ 세부 4 두 행 가운데 하나만 이상 표시되면 새 승인은 그 행(100,000원)만 환급해 처음 승인은 REQUESTED로 남고, 마감 뒤 실행기가 나머지 80,000원을 보내면 처음 승인도 REFUNDED다', async () => {
    const { w, owner, ownerInput, rows, take } = await flagged([100_000, 80_000], [0]);
    const cs = randomUUID();
    const outcome = await outcomeOf(approvals().execute(cs, take(0)));
    expect({ 답: outcome, 결제사: await pgCancels(w), 행: await statusesOf(w), 처음승인: await recordOf(owner), 새승인: await recordOf(cs) }).toEqual({
      답: 'REFUNDED',
      결제사: [100_000],
      행: ['REFUNDED 100000', 'REQUESTED 80000'],
      처음승인: ['REQUESTED 180000'],
      새승인: ['REFUNDED 100000'],
    });
    expect(await approvals().execute(owner, ownerInput)).toEqual({ status: 'REQUESTED', cancellationId: owner, refundAmount: 180_000 });

    const due = (await admin.pool.query<{ refund_due_at: Date }>('select refund_due_at from order_cancellation where id = $1', [rows[1]!.id])).rows[0]!.refund_due_at;
    clock.advance(due.getTime() - clock.now());
    // 시계를 마감까지 옮기므로 그날의 Outbox 파티션도 만든다
    await ensureOutboxPartitions(admin, wall);
    await ensureOutboxPartitions(paymentAdmin, wall);
    await tick();
    expect({ 결제사: await pgCancels(w), 행: await statusesOf(w), 처음승인: await recordOf(owner), 새승인: await recordOf(cs) }).toEqual({ 결제사: [100_000, 80_000], 행: ['REFUNDED 100000', 'REFUNDED 80000'], 처음승인: ['REFUNDED 180000'], 새승인: ['REFUNDED 100000'] });
    expect(await approvals().execute(cs, take(0))).toEqual({ status: 'REFUNDED', cancellationId: owner, refundAmount: 100_000 });
    await agree(w);
  });

  test('R-T54 ⑧ 세부 4 두 행이 모두 이상 표시돼도 주문 ID로 둘을 함께 이어 받으려는 승인은 409이고 결제 취소와 그 승인의 기록은 0건이다', async () => {
    const { w, owner } = await flagged([100_000, 80_000], [0, 1]);
    const cs = randomUUID();
    const outcome = await outcomeOf(approvals().execute(cs, { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 180_000 }));
    expect({ 답: outcome, 결제사: await pgCancels(w), 새승인: await recordOf(cs), 행: (await rowsOf(w)).map((r) => [r.status, r.approval_id]) }).toEqual({
      답: 409,
      결제사: [],
      새승인: [],
      행: [
        ['REQUESTED', owner],
        ['REQUESTED', owner],
      ],
    });
    await agree(w);
  });
});

describe('R-T54 ⑨ 티켓 없이 닫힌 주문의 입장 시작 뒤 환불', () => {
  test.each(['FAILED', 'EXPIRED'] as const)('R-T54 ⑨ 세부 1 %s 주문(10,000원, 티켓 없음)은 입장 시작 뒤에도 마감을 기다리지 않고 바로 REFUNDED이며 티켓 호출은 0건이고, 결제사가 끊으면 REFUND_PENDING이었다가 1분 뒤 실행기가 끝낸다', async (closed) => {
    const input = (w: Seeded) => ({ kind: 'SYSTEM_FAULT_REFUND' as const, orderId: w.orderId, amount: 10_000 });
    const tickets = ticketSvc();
    const plain = await paidOrder([10_000], { closed, entryOpensAtMs: NOW - 1 });
    const now = await outcomeOf(approvals({ tickets }).execute(randomUUID(), input(plain)));
    expect({ 답: now, 결제사: await pgCancels(plain), 행: await statusesOf(plain), 주문: await orderStatusOf(plain) }).toEqual({ 답: 'REFUNDED', 결제사: [10_000], 행: ['REFUNDED 10000'], 주문: closed });

    for (const applied of [false, true]) {
      const cut = await paidOrder([10_000], { closed, entryOpensAtMs: NOW - 1 });
      await dropNextCancel(cut, applied);
      expect(await outcomeOf(approvals({ tickets }).execute(randomUUID(), input(cut)))).toBe('REFUND_PENDING');
      clock.advance(MINUTE);
      await tick();
      expect({ 결제사: await pgCancels(cut), 행: await statusesOf(cut) }).toEqual({ 결제사: [10_000], 행: ['REFUNDED 10000'] });
      await agree(cut);
    }
    expect(tickets.calls).toEqual([]);
    await agree(plain);
  });
});

describe('R-T54·R-T26 정상 경로의 금액·사건·응답', () => {
  test('R-T54 정상 세부 1 (R-T26 ①) 티켓 하나의 시스템 잘못 환불은 결제사 취소 100,000원 한 번이고 주문은 T22를 거쳐 환급 완료 때 T23으로 REFUNDED이며, REFUNDED 사건은 하나이고 환급액 100,000원을 싣는다', async () => {
    const w = await paidOrder([100_000]);
    const approvalId = randomUUID();
    expect(await approvals().execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 100_000 })).toEqual({ status: 'REFUNDED', cancellationId: approvalId, refundAmount: 100_000 });
    expect(await pgCancels(w)).toEqual([100_000]);
    expect(await orderStatusOf(w)).toBe('REFUNDED');
    expect(await orderEventsOf(w)).toEqual([
      { to_status: 'PARTIALLY_REFUNDED', cause: 'T22', actor: 'system:approval-refund' },
      { to_status: 'REFUNDED', cause: 'T23', actor: 'system:cancellation-refund' },
    ]);
    expect((await outboxOf(w)).filter((e) => e.type === 'REFUNDED')).toEqual([{ type: 'REFUNDED', refundAmount: 100_000 }]);
    clock.advance(MINUTE);
    expect(await tick()).toMatchObject({ refunded: 0, pending: 0, failed: 0 });
    expect(pgRequests(w)).toBe(1);
    await agree(w);
  });

  test('R-T54 정상 세부 2 (R-T26 ①) 티켓 둘(100,000·80,000원)의 시스템 잘못 환불은 답이 합계 180,000원 그대로이고, 결제사 취소는 표마다 하나(100,000·80,000)이며 REFUNDED 주문 사건은 마지막 하나다', async () => {
    const w = await paidOrder([100_000, 80_000]);
    const approvalId = randomUUID();
    expect(await approvals().execute(approvalId, { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 180_000 })).toEqual({ status: 'REFUNDED', cancellationId: approvalId, refundAmount: 180_000 });
    expect(await pgCancels(w)).toEqual([100_000, 80_000]);
    expect(await ledgerOf(w)).toEqual({ status: 'CANCELED', cancelled: 180_000 });
    expect(await orderStatusOf(w)).toBe('REFUNDED');
    const events = await orderEventsOf(w);
    expect(events[0]).toEqual({ to_status: 'PARTIALLY_REFUNDED', cause: 'T22', actor: 'system:approval-refund' });
    expect(events.filter((e) => e.to_status === 'REFUNDED')).toEqual([{ to_status: 'REFUNDED', cause: 'T23', actor: 'system:cancellation-refund' }]);
    expect(events.at(-1)?.to_status).toBe('REFUNDED');
    expect(await approvalRowOf(approvalId)).toEqual([{ status: 'REFUNDED', amount: 180_000, refund_amount: 180_000 }]);
    await agree(w);
  });

  test('R-T54 정상 세부 3 (R-T26 ②) 주문 둘의 재량 면제 150,000원은 첫 주문부터 채워 100,000·50,000원이고 티켓 취소·주문 상태·주문 사건이 그대로이며 환급 완료만 알린다', async () => {
    const { first, second, input } = await waiverOfTwo();
    const tickets = ticketSvc();
    const approvalId = randomUUID();
    const answer = await approvals({ tickets }).execute(approvalId, input);
    expect(answer).toEqual({ status: 'REFUNDED', cancellationId: approvalId, refundAmount: 150_000 });
    expect([await pgCancels(first), await pgCancels(second)]).toEqual([[100_000], [50_000]]);
    expect(tickets.calls).toEqual([]);
    const written = (await admin.pool.query<{ reason: string; deduction: number; kind: string }>("select reason, deduction_amount::int as deduction, approval_kind as kind from order_cancellation where approval_id = $1", [approvalId])).rows;
    expect(written).toEqual([first, second].map(() => ({ reason: 'EXCEPTION', deduction: 0, kind: 'DISCRETIONARY_WAIVER' })));
    // 주문은 그대로지만 돈은 돌려줬으므로 환급 완료만 알린다(ADR-0670)
    for (const [w, refundAmount] of [[first, 100_000], [second, 50_000]] as const) expect([await orderStatusOf(w), await orderEventsOf(w), await outboxOf(w)]).toEqual(['CONFIRMED', [], [{ type: 'REFUND_COMPLETED', refundAmount }]]);
    expect(await approvals().execute(approvalId, input)).toEqual(answer);
    expect(pgRequests(first, second)).toBe(2);
    await agree(first, second);
  });

  test('R-T54 정상 세부 4 (R-T26 ③) 미성년자 계약 취소는 사유 MINOR_CONTRACT_CANCEL·공제 0원으로 표마다 전액을 적고 결제사 취소도 표마다 하나다', async () => {
    const w = await paidOrder([100_000, 80_000]);
    const approvalId = randomUUID();
    expect(await approvals().execute(approvalId, { kind: 'MINOR_CONTRACT_CANCEL', orderId: w.orderId, amount: 180_000 })).toEqual({ status: 'REFUNDED', cancellationId: approvalId, refundAmount: 180_000 });
    const written = (await admin.pool.query('select ticket_id::text, reason, deduction_bp, deduction_amount, refund_amount, approval_kind from order_cancellation where approval_id = $1 order by refund_amount desc', [approvalId])).rows;
    expect(written).toEqual([100_000, 80_000].map((refund_amount, i) => ({ ticket_id: w.tickets[i], reason: 'MINOR_CONTRACT_CANCEL', deduction_bp: 0, deduction_amount: 0, refund_amount, approval_kind: 'MINOR_CONTRACT_CANCEL' })));
    expect(await pgCancels(w)).toEqual([100_000, 80_000]);
    await agree(w);
  });
});
