// P-T79: 가상계좌 주문의 다른 환급을 앞 취소의 반영으로 끝내지 않는다(FIX-va-refund-settle-2026-12-17, 시험 담당 va-refund-1217-test).
// P-T79 ① 세부 5·8~12: 회차 취소 항목이 ACCOUNT_PENDING일 때 계좌 다시 받기·환급 실행기의 집기·실패 끝내기·CS 건(FIX-ticket-cancel-refund-2026-12-17).
// 정본: docs/features/payment.md §4.1 '앞 행이 다른 환급일 때'·§6·§11 P-T79, docs/features/transfer-refund.md §3.1·§5·§11, ADR-0474.
// 값(표마다 한 번, 10분 = 600,000ms, 계좌 시도 3회, 공제 10%)은 그 문서에서 가져온다.
//
// 약속:
// - 돈의 정답은 우리 DB가 아니라 결제사 흉내 서버(pg-simulator)가 실제로 처리한 취소의 목록이다(pgCancels). 시험마다 끝에 결제사 취소 합 = 결제 원장 누적 취소액 = REFUNDED 취소 행 합을 본다(agree).
// - purchase-svc의 팬 취소·승인 환불·회차 취소·계좌 다시 받기·환급 실행기와 저장소, payment-svc의 gRPC 처리기·CancelConfirmedPayment·저장소·두 결제사 어댑터, 시뮬레이터 HTTP가 모두 실제 코드다.
//   대역은 ticket-svc 답(같은 포트), 시계, 늘 열린 호출 보호기, 그리고 실제 부품을 감싸 넣는 멈춤 자리뿐이다.
// - 겹침은 시간에 맡기지 않는다. payment-svc의 저장소 호출이나 결제사 요청 앞뒤에서 한쪽을 세워 두고 다른 쪽을 원하는 데까지 보낸다. 그래서 매번 같은 차례로 난다.
// - '프로세스가 죽었다'는 그 자리에서 돌아오지 않게 하는 것이다(던지지 않는다). 부른 쪽은 gRPC 기한이 지나 결과를 모른다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, ensureOutboxPartitions, fakeClock, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { StaticPaymentGateways } from '../../payment-svc/src/modules/payment/adapters/pg/payment-gateways.js';
import { SimulatorPaymentGateway } from '../../payment-svc/src/modules/payment/adapters/pg/simulator-gateway.js';
import {
  CancelConfirmedPayment,
  CancelPayment,
  DrizzleConfirmJobs,
  DrizzlePaymentStore,
  GetPaymentDetail,
  NoKeyVirtualAccountCipher,
  paymentPackage,
  paymentServiceHandlers,
  PaymentReconciliation,
  DrizzleReconciliation,
  PortoneGateway,
} from '../../payment-svc/src/modules/payment/server.js';
import { migratePayment } from '../../payment-svc/scripts/migrate.mjs';
import { buildSimulatorApp, type SimulatorApp } from '../../pg-simulator/src/index.js';
import { startGrpcServer } from '../../ticket-svc/src/grpc-server.js';
import { DrizzleOrderStore } from '../src/modules/booking/index.js';
import { MemorySeatMap } from '../src/modules/inventory/index.js';
import {
  ApprovalRefunds,
  CancelTicket,
  DrizzleCancellationOrders,
  DrizzleCancellationWrites,
  DrizzleCsCaseOutbox,
  DrizzleEventRefundStore,
  DrizzlePendingCancellationConversions,
  type EntryRecords,
  EventRefundService,
  EventTicketCanceller,
  GrpcPaymentCancellations,
  type PaymentCancellations,
  type RefundAccount,
  RefundAfterEntry,
  RequestRefundAccount,
  type TicketCancellations,
  WeekendBusinessCalendar,
} from '../src/modules/refund/index.js';
import { migratePurchase } from '../scripts/migrate.mjs';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-17T10:00:00+09:00');
const DAY = 86_400_000;
const MINUTE = 60_000;
/** 앞 행을 닫을 수 있는 나이(payment §4.1 '10분 [가정]') */
const TEN_MINUTES = 600_000;
const SIM_KEY = 'sim_sk_va_e2e';
const WEBHOOK_SECRET = `whsec_${Buffer.alloc(32, 'va-e2e').toString('base64')}`;
/** 이 지연 값으로 걸린 결제사 취소는 시험이 놓아줄 때 처리된다(늦은 처리, P-T79 ④) */
const HELD_MS = 4_000;
/** 죽음·늦은 처리 시험에서 부른 쪽이 기다리는 시간. 짧게 두어 결과 모름이 되게 한다 */
const SHORT_MS = 2_000;
// 공연 7~9일 전의 팬 취소는 공제 10%다(POL-032): 100,000원 표는 90,000원, 50,000원 표는 45,000원이 나간다
const GOOD_ACCOUNT: RefundAccount = { bankCode: '88', accountNumber: '110-222-333333', holderName: '김환불' };
/** 시뮬레이터가 계좌 거절로 답하는 번호(000으로 시작) */
const BAD_ACCOUNT: RefundAccount = { ...GOOD_ACCOUNT, accountNumber: '000-222-333333' };

type Shape = '토스 모양' | '포트원 모양';
const SHAPES: readonly Shape[] = ['토스 모양', '포트원 모양'];
type Method = '가상계좌' | '카드' | '계좌이체';

/** 실제 메서드 하나를 감싼다. call을 부르면 실제 코드가 돈다 */
type Hook = (call: () => Promise<unknown>, args: readonly unknown[]) => Promise<unknown>;

let clock: ReturnType<typeof fakeClock>;
const wall = { now: () => clock.now(), monotonicMs: () => clock.monotonicMs() };

let pgc: PostgresContainer | undefined;
let purchaseDb: Database;
let paymentDb: Database;
let admin: Database;
let paymentAdmin: Database;
let sim: SimulatorApp | undefined;
let paymentServer: { port: number; close(): Promise<void> } | undefined;
let payments: GrpcPaymentCancellations;
let seatMap: MemorySeatMap;
let orders: DrizzleCancellationOrders;
let writes: DrizzleCancellationWrites;

/** payment-svc 저장소(DrizzleConfirmJobs)의 메서드에 거는 멈춤 자리. 시험마다 비운다 */
const storeHooks = new Map<string, Hook>();
/** 결제사로 나가는 취소 요청 직전에 거는 자리(멱등키를 받는다). 답을 주면 보내지 않고 그 답을 결제사의 답으로 쓴다 */
let beforePgCancel: ((idemKey: string) => Promise<Response | void>) | undefined;
/** 결제사로 나간 요청. 취소는 멱등키, 조회는 결제 키를 적는다 */
const pgPosts: string[] = [];
const pgGets: string[] = [];
/** 결제사 잔액이 원장과 어긋난 SEV1(CancelConfirmedPayment의 새 의존 log.balanceMismatch. 이름은 시험이 정했다, 계획 '실패 확인') */
const mismatches: Record<string, unknown>[] = [];
const balanceLog = { log: { balanceMismatch: (e: Record<string, unknown>) => void mismatches.push(e) } };
/** 다음 날 00:30(KST)에 그 결제사 하나의 일일 대사를 돌리고 SEV1 줄을 준다(대사는 00:00~04:00에만 시작한다. 흉내 서버는 두 모양이 결제를 나눠 가져 함께 돌리면 서로의 결제를 남의 것으로 본다) */
let reconcile: (shape: Shape) => Promise<Record<string, unknown>[]>;
/** 이 시험에서 payment-svc가 아직 처리하고 있는 CancelPayment 수(앞 시험에서 죽은 채 남은 호출은 세지 않게 시험마다 새로 둔다) */
let serving = { count: 0 };
/** 늦게 처리할 취소를 세워 두는 문 */
let late: { readonly gate: Promise<void>; readonly open: () => void };

const SIM_HEADERS = { authorization: `Basic ${Buffer.from(`${SIM_KEY}:`).toString('base64')}` };

/** 한 번 열면 계속 열린 문 */
function door(): { readonly gate: Promise<void>; readonly open: () => void } {
  let open: () => void = () => undefined;
  const gate = new Promise<void>((r) => {
    open = r;
  });
  return { gate, open };
}

/** 실제 부품을 그대로 쓰되 hooks에 있는 메서드만 감싼다. 부품에 없는 메서드는 없는 그대로다 */
function tap<T extends object>(target: T, hooks: ReadonlyMap<string, Hook>): T {
  return new Proxy(target, {
    get(t, p) {
      const value: unknown = Reflect.get(t, p, t);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]): Promise<unknown> => {
        const real = (): Promise<unknown> => Reflect.apply(value, t, args) as Promise<unknown>;
        const hook = typeof p === 'string' ? hooks.get(p) : undefined;
        return hook === undefined ? real() : hook(real, args);
      };
    },
  });
}

beforeAll(async () => {
  clock = fakeClock({ now: NOW });
  late = door();
  pgc = await startPostgres();
  const client = new pg.Client({ connectionString: pgc.url });
  await client.connect();
  await client.query('create database payment');
  await client.end();
  const paymentUrl = pgc.url.replace(/\/peaket$/, '/payment');
  await migratePurchase(pgc.url);
  await migratePayment(paymentUrl);
  purchaseDb = createDatabase({ url: pgc.url, profile: 'general', max: 8, applicationName: 'p-t79-purchase' });
  paymentDb = createDatabase({ url: paymentUrl, profile: 'general', max: 8, applicationName: 'p-t79-payment' });
  admin = createDatabase({ url: pgc.url, profile: 'general', max: 4, applicationName: 'p-t79-purchase-admin' });
  paymentAdmin = createDatabase({ url: paymentUrl, profile: 'general', max: 4, applicationName: 'p-t79-payment-admin' });
  await ensureOutboxPartitions(admin, wall);
  await ensureOutboxPartitions(paymentAdmin, wall);

  sim = buildSimulatorApp({
    secretKey: SIM_KEY,
    clock: { now: () => clock.now() },
    confirmLatency: { kind: 'none' },
    portoneWebhookSecret: WEBHOOK_SECRET,
    sleep: (ms) => (ms === HELD_MS ? late.gate : Promise.resolve()),
  });
  const simUrl = await sim.listen({ host: '127.0.0.1', port: 0 });
  const recording: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/cancel')) {
      const key = (new Headers(init?.headers).get('idempotency-key') ?? '').replaceAll('"', '');
      const made = await beforePgCancel?.(key);
      pgPosts.push(key);
      if (made instanceof Response) return made;
    } else if ((init?.method ?? 'GET') === 'GET') {
      pgGets.push(decodeURIComponent(path.split('/').at(-1)!));
    }
    return fetch(input, init);
  };
  const gateways = new StaticPaymentGateways([
    new SimulatorPaymentGateway({ baseUrl: simUrl, secretKey: SIM_KEY, clientKey: 'sim_ck_va_e2e', callsPerSecond: 10_000, fetch: recording }),
    new PortoneGateway({ baseUrl: simUrl, secret: SIM_KEY, storeId: 'store-sim', channelKey: 'channel-sim', webhookSecrets: [WEBHOOK_SECRET], isTest: true, fetch: recording }),
  ]);
  const jobs = new DrizzleConfirmJobs({ database: paymentDb, clock: wall });
  // 늘 열린 보호기: 멈춘 시계에서는 실제 차단기가 열린 채 남아 뒤 시험이 결제사에 닿지 않는다(계획 §2)
  const guards = { of: () => ({ circuitClosed: () => true, tryTakeToken: () => true }) as never };
  const confirmed = new CancelConfirmedPayment({ store: tap(jobs, storeHooks), gateways, guards, clock: wall, ...balanceLog });
  reconcile = async (shape) => {
    clock.advance(DAY - ((clock.now() + 9 * 3_600_000) % DAY) + 30 * MINUTE);
    const lines: Record<string, unknown>[] = [];
    const quiet = new Proxy({}, { get: (_t, k) => (k === 'mismatch' ? (e: Record<string, unknown>) => void lines.push(e) : () => undefined) });
    const report = await new PaymentReconciliation({
      store: new DrizzleReconciliation({ database: paymentDb, clock: wall }),
      closer: jobs,
      gateways: new StaticPaymentGateways([gateways.of(shape === '토스 모양' ? 'SIMULATOR' : 'PORTONE')!]),
      calendar: { active: async () => false },
      log: quiet as never,
      signals: new Proxy({}, { get: () => () => undefined }) as never,
      clock: wall,
      // 대사의 호출 몫은 시계로 찬다. 멈춘 시계에서 기다리면 끝나지 않으므로 쉬는 만큼 시계를 보낸다
      sleep: async (ms) => clock.advance(ms),
    }).runDaily();
    // 되돌아보는 7일이 모두 끝나야 한다. 실패한 날이 있으면 '어긋남이 없다'가 헛것이 된다
    if (report.deferred === true) throw new Error('대사를 시작할 시각이 아니다');
    expect(report.runs.map((r) => r.status)).toEqual(report.runs.map(() => 'DONE'));
    expect(report.runs.length).toBeGreaterThan(0);
    return lines;
  };
  const served = {
    execute: async (...args: Parameters<typeof confirmed.execute>) => {
      const mine = serving;
      mine.count += 1;
      try {
        return await confirmed.execute(...args);
      } finally {
        mine.count -= 1;
      }
    },
  };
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
          { accept: notHere('승인 명령') as never, batchGet: notHere('결과 당기기') as never, getPayment, cancelPayment: new CancelPayment(notHere('입금 전 취소'), served, jobs) },
          () => undefined,
        ),
      },
    ],
  });
  payments = new GrpcPaymentCancellations({ address: `127.0.0.1:${paymentServer.port}` });
  seatMap = new MemorySeatMap();
  orders = new DrizzleCancellationOrders(purchaseDb, seatMap);
  writes = new DrizzleCancellationWrites(purchaseDb, new DrizzleOrderStore({ clock: wall }));
}, 180_000);

afterAll(async () => {
  late?.open();
  payments?.close();
  await paymentServer?.close();
  await sim?.close();
  await Promise.allSettled([purchaseDb?.close(), paymentDb?.close(), admin?.close(), paymentAdmin?.close()]);
  pgc?.stop();
}, 60_000);

beforeEach(async () => {
  clock = fakeClock({ now: NOW });
  storeHooks.clear();
  serving = { count: 0 };
  beforePgCancel = undefined;
  late.open();
  late = door();
  await sim!.inject({ method: 'DELETE', url: '/sim/faults', headers: SIM_HEADERS });
  expect((await sim!.inject({ method: 'POST', url: '/sim/reset', headers: SIM_HEADERS })).statusCode).toBeLessThan(300);
  // 환급 실행기·일괄 환불 실행기·일일 대사는 DB 전체의 행을 보므로 앞 시험의 행과 결제사 거래를 지운다
  // event_refund_item이 event_cancellation_request를 참조하므로 먼저 지운다
  for (const table of [
    'event_refund_item',
    'event_refund_attempt',
    'event_refund_hold',
    'compensation',
    'approval_refund',
    'order_idempotency',
    'order_cancellation',
    'order_item',
    'order_event',
    'purchase_order',
    'outbox',
    'event_cancellation_request',
  ])
    await admin.pool.query(`delete from ${table}`);
  await paymentAdmin.pool.query('truncate payment, payment_cancel, payment_event, payment_confirm_job, reconciliation_diff, reconciliation_seen, reconciliation_run cascade');
  pgPosts.length = 0;
  pgGets.length = 0;
  mismatches.length = 0;
});

// ---- 씨앗 ----

interface Seeded {
  readonly eventId: string;
  readonly orderId: string;
  readonly accountId: string;
  readonly tickets: readonly { readonly ticketId: string; readonly seatId: string; readonly price: number }[];
  /** 결제사의 결제 키(포트원 모양이면 pay-{주문 ID}) */
  readonly paymentKey: string;
  readonly ticketSvc: TicketCancellations;
}

async function simCall<T>(method: 'GET' | 'POST', url: string, payload?: object, headers: Record<string, string> = SIM_HEADERS): Promise<T> {
  const r = await sim!.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });
  if (r.statusCode >= 300) throw new Error(`시뮬레이터 ${method} ${url}: ${r.statusCode} ${r.payload}`);
  return (r.payload === '' ? {} : JSON.parse(r.payload)) as T;
}

/** 결제사에서 실제로 승인된(가상계좌는 입금까지 끝난) 결제 하나 */
async function pay(shape: Shape, method: Method, orderId: string, amount: number): Promise<{ pg: 'SIMULATOR' | 'PORTONE'; paymentKey: string; txId: string | null }> {
  if (shape === '토스 모양') {
    const { paymentKey } = await simCall<{ paymentKey: string }>('POST', '/sim/authenticate', { orderId, amount, method });
    expect(await simCall<{ status: string }>('POST', '/v1/payments/confirm', { paymentKey, orderId, amount })).toMatchObject({ status: method === '가상계좌' ? 'WAITING_FOR_DEPOSIT' : 'DONE' });
    if (method === '가상계좌') expect(await simCall<{ status: string }>('POST', `/sim/deposits/${paymentKey}`)).toMatchObject({ status: 'DONE' });
    return { pg: 'SIMULATOR', paymentKey, txId: null };
  }
  const a = await simCall<{ paymentId: string; paymentToken: string; txId: string }>('POST', '/sim/portone/authenticate', { orderId, amount, method });
  await simCall(
    'POST',
    `/payments/${a.paymentId}/confirm`,
    { paymentToken: a.paymentToken, totalAmount: amount, currency: 'KRW', isTest: true },
    { authorization: `PortOne ${SIM_KEY}`, 'idempotency-key': `"confirm-${orderId}"` },
  );
  if (method === '가상계좌') expect(await simCall<{ status: string }>('POST', `/sim/deposits/${a.paymentId}`)).toMatchObject({ status: 'DONE' });
  return { pg: 'PORTONE', paymentKey: a.paymentId, txId: a.txId };
}

/** ticket-svc CancelTickets와 같은 답을 주는 대역: 첫 취소는 REFUND_NOW, 같은 취소 ID의 다시 부름도 같은 답, 다른 취소 ID면 ALREADY_CANCELLED(ticket.proto) */
function ticketSvc(): TicketCancellations {
  const cancelled = new Map<string, string>();
  return {
    async cancel(q) {
      const before = q.ticketIds.map((t) => cancelled.get(t)).find((id) => id !== undefined && id !== q.cancellationId);
      if (before !== undefined) return { result: 'ALREADY_CANCELLED', firstCancellationId: before, firstResult: 'REFUND_NOW', firstCancelledAtMs: clock.now() };
      for (const t of q.ticketIds) cancelled.set(t, q.cancellationId);
      return 'REFUND_NOW';
    },
  };
}

/** 발권이 끝난 주문과 그 결제(결제사·원장)를 한 벌 만든다 */
async function paidOrder(prices: readonly number[], o: { shape?: Shape; method?: Method } = {}): Promise<Seeded> {
  const method = o.method ?? '가상계좌';
  const eventId = randomUUID();
  const orderId = randomUUID();
  const accountId = randomUUID();
  const tickets = prices.map((price) => ({ seatId: randomUUID(), ticketId: randomUUID(), price }));
  const paid = prices.reduce((sum, p) => sum + p, 0);
  seatMap.put(
    { eventId, layoutVersion: 'v1', seatCount: 10, perAccountLimit: 4, saleEndsAtMs: NOW + 8 * DAY, tierPrices: { R: Math.max(...prices) } },
    tickets.map((s, index) => ({ seatId: s.seatId, index, sectionId: 'A', sectionIndex: 0, seatOffset: index, tierId: 'R' })),
  );
  const bookedAt = new Date(NOW - 12 * DAY);
  // 주문과 첫 이력은 한 트랜잭션에 쓴다(지연 제약 order_status_has_event)
  const client = await admin.pool.connect();
  try {
    await client.query('begin');
    await client.query(
      `insert into purchase_order (id, account_id, event_id, status, amount, event_seq, idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
       values ($1, $2, $3, 'CONFIRMED', $4, 1, $5, 'v1', 'PICK', $6, $7, 'ps-p-t79')`,
      [orderId, accountId, eventId, paid, randomUUID(), bookedAt, randomUUID()],
    );
    await client.query(`insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at) values ($1, 1, null, 'CONFIRMED', 'T18', 'test', $2)`, [orderId, bookedAt]);
    for (const [i, t] of tickets.entries()) {
      await client.query(`insert into order_item (order_id, line_no, seat_id, tier, section_id, unit_price, ticket_id) values ($1, $2, $3, 'R', 'A', $4, $5)`, [orderId, i + 1, t.seatId, t.price, t.ticketId]);
    }
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  const { pg: provider, paymentKey, txId } = await pay(o.shape ?? '토스 모양', method, orderId, paid);
  const paymentId = randomUUID();
  await paymentAdmin.pool.query(
    `insert into payment (id, order_id, event_id, attempt_id, attempt_no, pg, pg_payment_ref, pg_tx_id, amount, status, idempotency_key, authenticated_at, created_at, approved_at, status_changed_at)
     values ($1, $2, $3, $4, 1, $5, $6, $7, $8, 'APPROVED', $9, $10, $10, $10, $10)`,
    [paymentId, orderId, eventId, randomUUID(), provider, paymentKey, txId, paid, `confirm-${orderId}`, bookedAt],
  );
  // 가상계좌로 받은 결제인지는 입금 대기 사건이 있는지로 본다(payment §6 '가상계좌였는지')
  for (const [i, type] of (method === '가상계좌' ? ['AWAITING_DEPOSIT', 'APPROVED'] : ['APPROVED']).entries()) {
    await paymentAdmin.pool.query('insert into payment_event (payment_id, seq, event_key, type, exported, occurred_at) values ($1, $2, $3, $4, true, $5)', [paymentId, i + 1, randomUUID(), type, bookedAt]);
  }
  return { eventId, orderId, accountId, tickets, paymentKey, ticketSvc: ticketSvc() };
}

// ---- 결제사(정답)와 기록 ----

/** 결제사가 실제로 처리한 취소의 금액(처리한 차례) */
const pgCancels = async (w: Seeded): Promise<number[]> =>
  ((await simCall<{ cancels?: { cancelAmount: number }[] | null }>('GET', `/v1/payments/${w.paymentKey}`)).cancels ?? []).map((c) => c.cancelAmount);

type Fault = { op: 'cancel' | 'query'; times: number } & (
  | { kind: 'drop' | 'pg-error'; applied: boolean }
  | { kind: 'delay'; ms: number }
  | { kind: 'decline'; code: string }
);
const fault = (w: Seeded, f: Fault) => simCall('POST', '/sim/faults', { ...f, orderId: w.orderId });
/** 결제사가 처리했는데 답만 잃는다 */
const loseAnswer = (w: Seeded, times = 1) => fault(w, { op: 'cancel', times, kind: 'drop', applied: true });
/** 결제사가 처리하기 전에 끊긴다 */
const loseRequest = (w: Seeded) => fault(w, { op: 'cancel', times: 1, kind: 'drop', applied: false });
const failQuery = (w: Seeded) => fault(w, { op: 'query', times: 1, kind: 'pg-error', applied: false });
/** 결제사가 업무 거절(400)로 답한다(계좌 거절이 아닌 일반 거절: REFUND_ACCOUNT_REQUIRED가 아니라 REJECTED) */
const rejectCancel = (w: Seeded) => fault(w, { op: 'cancel', times: 1, kind: 'decline', code: 'FORBIDDEN' });

interface Row {
  id: string;
  refund_amount: number;
  status: string;
  refund_attempt: number;
  waiting: boolean;
  failed: boolean;
}
const rowsOf = async (w: Seeded): Promise<Row[]> =>
  (
    await admin.pool.query<Row>(
      `select id::text, refund_amount::int as refund_amount, status, refund_attempt::int as refund_attempt, refund_account_required_at is not null as waiting, refund_failed_at is not null as failed
         from order_cancellation where order_id = $1 order by created_at, id`,
      [w.orderId],
    )
  ).rows;
const rowOf = async (w: Seeded, cancellationId: string): Promise<Omit<Row, 'id'> | undefined> => {
  const row = (await rowsOf(w)).find((r) => r.id === cancellationId);
  if (row === undefined) return undefined;
  const { id: _id, ...rest } = row;
  return rest;
};
/** 계좌를 기다리는 환급 행의 모습(환급 실패 표시 없음) */
const waiting = (refundAmount: number, refundAttempt = 0) => ({ refund_amount: refundAmount, status: 'REFUND_PENDING', refund_attempt: refundAttempt, waiting: true, failed: false });
const orderStatusOf = async (w: Seeded) => (await admin.pool.query<{ status: string }>('select status from purchase_order where id = $1', [w.orderId])).rows[0]?.status;
const ledgerOf = async (w: Seeded) => (await paymentAdmin.pool.query<{ cancelled: number }>('select cancelled_amount::int as cancelled from payment where order_id = $1', [w.orderId])).rows[0]?.cancelled;
/** 결제 취소 건: 멱등키마다 상태와 까닭 */
const paymentCancelsOf = async (w: Seeded): Promise<Record<string, string>> =>
  Object.fromEntries(
    (
      await paymentAdmin.pool.query<{ key: string; state: string }>(
        `select c.idempotency_key as key, c.status || coalesce('(' || c.fail_reason || ')', '') as state from payment_cancel c join payment p on p.id = c.payment_id where p.order_id = $1`,
        [w.orderId],
      )
    ).rows.map((r) => [r.key, r.state]),
  );

/** 결제사 취소 합 = 결제 원장 누적 취소액 = REFUNDED 취소 행 합 */
async function agree(w: Seeded): Promise<void> {
  const sum = (await pgCancels(w)).reduce((s, a) => s + a, 0);
  const refunded = (await rowsOf(w)).filter((r) => r.status === 'REFUNDED').reduce((s, r) => s + r.refund_amount, 0);
  expect({ 원장: await ledgerOf(w), 환급행: refunded }).toEqual({ 원장: sum, 환급행: sum });
}

/** 100,000원 표 둘을 모두 환급한 끝 모습 */
async function expectBothRefunded(w: Seeded): Promise<void> {
  expect(await pgCancels(w)).toEqual([90_000, 90_000]);
  expect((await rowsOf(w)).map((r) => `${r.status} ${r.refund_amount}${r.failed ? ' 환급 실패' : ''}`)).toEqual(['REFUNDED 90000', 'REFUNDED 90000']);
  expect(await orderStatusOf(w)).toBe('REFUNDED');
  await agree(w);
}

// ---- 회차 취소 계좌 대기 항목 시험 도구(FIX-ticket-cancel-refund-2026-12-17) ----

interface SeededEventRow {
  readonly requestId: string;
  readonly cancellationId: string;
  readonly ticketId: string;
  readonly orderId: string;
}

interface SeededEventBatch {
  readonly requestId: string;
  readonly rows: readonly SeededEventRow[];
}

/**
 * 회차 취소 행들에 실제 event_cancellation_request·event_refund_item(ACCOUNT_PENDING)을 붙여 심는다.
 * 행은 실제 EventTicketCanceller로 만들고(REFUND_PENDING·event_cancellation_request_id), 계좌 대기 표시는 일괄 환불이 항목을 ACCOUNT_PENDING으로 끝낼 때와 같은 쓰기다
 */
async function seedAccountPendingEvent(w: Seeded, shape: Shape, cancellationIds: readonly string[]): Promise<SeededEventBatch> {
  const requestId = randomUUID();
  await admin.pool.query(
    `insert into event_cancellation_request (id, event_id, kind, status, fault, created_at, updated_at)
     values ($1, $2, 'CANCEL', 'COMPLETED', 'ORGANIZER', $3, $3)`,
    [requestId, w.eventId, new Date(clock.now())],
  );
  const canceller = new EventTicketCanceller({
    tickets: { eventCancel: async (q) => q.targets.map((t) => ({ ticketId: t.ticketId, result: 'CANCELED' as const, orderId: w.orderId, holderAccountId: w.accountId, transferWithdrawn: false })) },
    conversions: new DrizzlePendingCancellationConversions(purchaseDb),
    orders,
    writes,
    payments,
    calendar: new WeekendBusinessCalendar(),
  });
  const rows: SeededEventRow[] = [];
  for (const [n, cancellationId] of cancellationIds.entries()) {
    const t = w.tickets[n]!;
    const target = {
      orderId: w.orderId,
      ticketId: t.ticketId,
      seatId: t.seatId,
      payerAccountId: w.accountId,
      ticketPrice: t.price,
      bookedAtMs: NOW - 12 * DAY,
      saleEndsAtMs: NOW + 8 * DAY,
      pg: shape === '토스 모양' ? ('SIMULATOR' as const) : ('PORTONE' as const),
    };
    expect(await canceller.cancel(target, { requestId, eventId: w.eventId, cancellationId, reason: 'EVENT_CANCELLED', nowMs: clock.now(), deadlineMs: 5_000 })).toEqual({ status: 'ACCOUNT_PENDING' });
    expect(await writes.markRefundAccountRequired({ cancellationId, nowMs: clock.now() })).toBe(true);
    await admin.pool.query(
      `insert into event_refund_item (request_id, ticket_id, order_id, cancellation_id, pg, status, attempts, applied_at, updated_at)
       values ($1, $2, $3, $4, $5, 'ACCOUNT_PENDING', 0, $6, $6)`,
      [requestId, t.ticketId, w.orderId, cancellationId, target.pg, new Date(clock.now())],
    );
    rows.push({ requestId, cancellationId, ticketId: t.ticketId, orderId: w.orderId });
  }
  return { requestId, rows };
}

interface DetailRow {
  status: string;
  refund_amount: number;
  refund_attempt: number;
  refund_attempts: number;
  waiting: boolean;
  failed: boolean;
  next_refund_at: Date | null;
  refund_last_error: string | null;
}

/** 취소 행의 계좌 다시 받기·재시도 열을 SQL로 직접 읽는다(실행기·유스케이스가 읽는 값과 같다) */
const fullRowOf = async (cancellationId: string): Promise<DetailRow> =>
  (
    await admin.pool.query<DetailRow>(
      `select status, refund_amount::int as refund_amount, refund_attempt::int as refund_attempt, refund_attempts::int as refund_attempts,
              refund_account_required_at is not null as waiting, refund_failed_at is not null as failed,
              next_refund_at, refund_last_error
         from order_cancellation where id = $1`,
      [cancellationId],
    )
  ).rows[0]!;

interface RawItem {
  status: string;
  attempts: number;
  last_error: string | null;
  next_attempt_at: Date | null;
  failure_case_at: Date | null;
  failure_case_opened_at: Date | null;
}

/** event_refund_item 원시 행을 SQL로 직접 읽는다(toItem의 파생 읽기와 달리 저장된 상태 그대로다) */
const rawItemOf = async (requestId: string, ticketId: string): Promise<RawItem | undefined> =>
  (
    await admin.pool.query<RawItem>(
      `select status, attempts::int as attempts, last_error, next_attempt_at, failure_case_at, failure_case_opened_at
         from event_refund_item where request_id = $1 and ticket_id = $2`,
      [requestId, ticketId],
    )
  ).rows[0];

interface EventFailureCall {
  readonly cancellationId: string;
  readonly orderId: string;
  readonly attempts: number;
  readonly lastError: string;
  readonly nowMs: number;
}

interface EventNoticeCall {
  readonly requestId: string;
  readonly orderId: string;
  readonly ticketId: string;
  readonly cancellationId: string;
  readonly attempts: number;
  readonly lastError: string;
  readonly nowMs: number;
}

/** 운영 일괄 환불 실행기(runDue)의 틱 끝 CS '일괄 환불 실패' 다시 열기만 본다. 저장소는 실제 Drizzle 저장소·CsCaseOutbox다 */
function runEventRefundDue(notices: EventNoticeCall[]): Promise<{ closedWindows: number; processed: number }> {
  return new EventRefundService({
    store: new DrizzleEventRefundStore(purchaseDb, clock),
    targets: { list: async () => [] },
    canceller: { cancel: async () => Promise.reject(new Error('이 시험은 일괄 환불 항목을 처리하지 않는다')) },
    csOutbox: new DrizzleCsCaseOutbox(purchaseDb),
    notice: { open: async (q) => void notices.push(q) },
    nowMs: () => clock.now(),
    deadlineMs: () => clock.now() + 30_000,
  }).runDue();
}

// ---- 실행 ----

/** 가상계좌로 받은 결제인지 실제 GetPayment로 읽는다. 어댑터의 300ms 상한은 느린 시험 기계에서 넘을 수 있어, 답이 올 때까지 다시 묻는다(이 시험이 보는 것이 아니다) */
const paymentMethods: Pick<GrpcPaymentCancellations, 'virtualAccountPaid'> = { virtualAccountPaid: (q) => vi.waitFor(() => payments.virtualAccountPaid(q), { timeout: 10_000 }) };

/** 그 주문의 n번째 표를 팬이 취소한다(계좌를 싣는다). 결제사 답이 없으면 'REFUND_PENDING:까닭'이다 */
function fanCancel(w: Seeded, n: number, o: { cancellationId?: string; deadlineMs?: number; account?: RefundAccount } = {}): { readonly id: string; readonly run: Promise<string> } {
  const id = o.cancellationId ?? randomUUID();
  const run = new CancelTicket({ orders, calendar: new WeekendBusinessCalendar(), tickets: w.ticketSvc, payments, writes, paymentMethods })
    .execute({ accountId: w.accountId, ticketId: w.tickets[n]!.ticketId, cancellationId: id, reason: 'USER', nowMs: clock.now(), deadlineMs: o.deadlineMs ?? 5_000, refundAccount: o.account ?? GOOD_ACCOUNT })
    .then((r) => (r.status === 'REFUND_PENDING' ? `REFUND_PENDING:${r.payment}` : r.status));
  return { id, run };
}

/** 팬이 계좌를 다시 넣는다. 422(계좌가 다시 필요함)는 오류 이름으로 답한다 */
const refill = (w: Seeded, cancellationId: string, o: { account?: RefundAccount; key?: string; payments?: PaymentCancellations } = {}): Promise<string> =>
  new RequestRefundAccount({ orders, writes, payments: o.payments ?? payments, nowMs: () => clock.now() })
    .run({ accountId: w.accountId, cancellationId, account: o.account ?? GOOD_ACCOUNT, reauthToken: undefined, idempotencyKey: o.key ?? randomUUID() })
    .then(
      (r) => r.status,
      (e: unknown) => (e as Error).name,
    );

/** 환급 실행기 한 틱(운영 RefundAfterEntry). 표는 모두 입장 기록이 없다. failureNotice를 꽂으면 일반 '환급 실패' 건 호출을 센다 */
function tick(o: { failureNotice?: { open(q: EventFailureCall): Promise<void> } } = {}) {
  const entries: EntryRecords = { lookup: async (ids) => new Map(ids.map((id) => [id, { found: true, entered: false }])) };
  return new RefundAfterEntry({ writes, claims: writes, payments, entries, orders, nowMs: () => clock.now(), ...(o.failureNotice === undefined ? {} : { failureNotice: o.failureNotice }) }).run();
}

/** 재시도 사다리(1·5·15·60·360분)를 지나며 한 틱씩 돌리고, 계좌를 기다리는 행에는 팬이 계좌를 다시 넣는다 */
async function settleAll(w: Seeded): Promise<void> {
  for (const minutes of [1, 5, 15, 60, 360]) {
    clock.advance(minutes * MINUTE);
    await tick();
    for (const row of await rowsOf(w)) if (row.waiting) await refill(w, row.id);
    if ((await rowsOf(w)).every((r) => r.status === 'REFUNDED')) return;
  }
}

/** 처음 온 호출만 그 자리에서 돌아오지 않게 한다. 돌려주는 값은 거기 닿은 때다 */
function dieAt(method: string, o: { after: boolean; of: (args: readonly unknown[]) => boolean }): Promise<void> {
  const reached = door();
  let dead = false;
  storeHooks.set(method, async (call, args) => {
    if (dead || !o.of(args)) return call();
    dead = true;
    if (o.after) await call();
    reached.open();
    return new Promise<never>(() => undefined);
  });
  return reached.gate;
}
/** 멈출 자리에 닿을 때까지 기다린다. 닿지 않고 끝나면 실패다 */
const reach = (at: Promise<void>, run: Promise<unknown>): Promise<void> =>
  Promise.race([at, run.then((v) => Promise.reject(new Error(`멈출 자리에 닿지 않고 끝났다: ${String(v)}`)))]);

/** 저장소 호출이 어느 취소의 것인가: beginConfirmedCancel(target, q)·finishConfirmedCancel(target, 취소 ID)·listInProgressCancels(결제 ID, 뺄 멱등키) */
const beginOf = (id: string) => (args: readonly unknown[]) => (args[1] as { cancellationId: string }).cancellationId === id;
const finishOf = (id: string) => (args: readonly unknown[]) => args[1] === id;
const listOf = (id: string) => (args: readonly unknown[]) => args[1] === `cancel-${id}`;

/** 첫째가 결제사 처리 뒤 원장에 적기 직전에 서게 한다 */
function holdFinish(id: string) {
  const at = door();
  const release = door();
  storeHooks.set('finishConfirmedCancel', async (call, args) => {
    if (finishOf(id)(args)) {
      at.open();
      await release.gate;
    }
    return call();
  });
  return { at: at.gate, release: release.open };
}

describe('P-T79 ① 첫 취소를 결제사가 처리하고 답을 잃은 뒤 다른 표를 환불', () => {
  test.each(SHAPES.flatMap((shape) => [{ shape, wait: 0, when: '바로' }, { shape, wait: 11 * MINUTE, when: '11분 뒤' }]))(
    'P-T79 ① 세부 1 [ASVS v5.0.0-2.3.4] $shape: 값이 같은 표 둘을 팬이 따로 취소하면, 첫 답만 끊기고 $when 둘째를 취소해도 결제사 취소는 90,000원 두 번이고 두 환급 모두 끝난다',
    async ({ shape, wait }) => {
      const w = await paidOrder([100_000, 100_000], { shape });
      await loseAnswer(w);
      const first = fanCancel(w, 0);
      expect(await first.run).toBe('REFUND_PENDING:UNKNOWN');
      expect(await pgCancels(w)).toEqual([90_000]);
      clock.advance(wait);

      const second = fanCancel(w, 1);
      const answer = await second.run;
      expect(await pgCancels(w)).toEqual([90_000, 90_000]);
      expect(answer).toBe('ACCEPTED');
      expect(await ledgerOf(w)).toBe(180_000);
      // 결제사 취소 하나가 결제 취소 건 하나다(돈 없는 표시 행이 없다)
      expect(await paymentCancelsOf(w)).toEqual({ [`cancel-${first.id}`]: 'CANCELED', [`cancel-${second.id}`]: 'CANCELED' });

      clock.advance(MINUTE);
      await tick();
      await expectBothRefunded(w);
    },
  );

  test.each(SHAPES.flatMap((shape) => [{ shape, prices: [100_000, 50_000], sent: [90_000, 45_000], what: '100,000원·50,000원' }, { shape, prices: [50_000, 100_000], sent: [45_000, 90_000], what: '50,000원·100,000원' }]))(
    'P-T79 ① 세부 2 $shape: 값이 다른 표($what)도 첫 답만 끊긴 뒤 바로 둘째를 취소하면 계좌를 다시 묻지 않고 공제 10%를 뗀 값이 한 번씩 나간다',
    async ({ shape, prices, sent }) => {
      const w = await paidOrder(prices, { shape });
      await loseAnswer(w);
      expect(await fanCancel(w, 0).run).toBe('REFUND_PENDING:UNKNOWN');
      const answer = await fanCancel(w, 1).run;
      expect(await pgCancels(w)).toEqual(sent);
      expect(answer).toBe('ACCEPTED');
      clock.advance(MINUTE);
      await tick();
      expect((await rowsOf(w)).map((r) => r.status)).toEqual(['REFUNDED', 'REFUNDED']);
      await agree(w);
    },
  );

  test.each(SHAPES.flatMap((shape) => [{ shape, lost: 1, what: '첫째의 답만' }, { shape, lost: 3, what: '세 번 모두 답이' }]))(
    'P-T79 ① 세부 3 $shape: 값이 같은 표 셋을 잇달아 취소할 때 $what 끊겨도 결제사 취소는 90,000원 세 번이고 원장은 270,000원이다',
    async ({ shape, lost }) => {
      const w = await paidOrder([100_000, 100_000, 100_000], { shape });
      await loseAnswer(w, lost);
      for (const n of [0, 1, 2]) await fanCancel(w, n).run;
      expect(await pgCancels(w)).toEqual([90_000, 90_000, 90_000]);
      clock.advance(MINUTE);
      await tick();
      expect((await rowsOf(w)).map((r) => `${r.status} ${r.refund_amount}`)).toEqual(['REFUNDED 90000', 'REFUNDED 90000', 'REFUNDED 90000']);
      expect(await ledgerOf(w)).toBe(270_000);
      await agree(w);
    },
  );

  test.each(SHAPES)('P-T79 ① 세부 4 %s: 승인 환불 200,000원의 두 행에 계좌를 차례로 다시 넣을 때 첫째의 답과 이어진 조회가 모두 끊겨도 100,000원 두 번이 나가고 두 행 모두 끝난다', async (shape) => {
    const w = await paidOrder([100_000, 100_000], { shape });
    const approval = new ApprovalRefunds({ orders, writes, approvalWrites: writes, tickets: w.ticketSvc, payments, clock: wall });
    expect(await approval.execute(randomUUID(), { kind: 'SYSTEM_FAULT_REFUND', orderId: w.orderId, amount: 200_000 })).toMatchObject({ status: 'REFUND_PENDING', refundAmount: 200_000 });
    // 일괄 승인에는 계좌가 없어 두 행 모두 계좌 대기가 된다(그 요청에서 부르지 않은 행은 1분 뒤 실행기가 둔다)
    clock.advance(MINUTE);
    await tick();
    const [a, b] = await rowsOf(w);
    expect([a, b].map((r) => ({ waiting: r!.waiting, amount: r!.refund_amount }))).toEqual([
      { waiting: true, amount: 100_000 },
      { waiting: true, amount: 100_000 },
    ]);

    await loseAnswer(w);
    await failQuery(w);
    expect(await refill(w, a!.id)).toBe('REFUND_PENDING');
    expect(await pgCancels(w)).toEqual([100_000]);
    const answer = await refill(w, b!.id);
    expect(await pgCancels(w)).toEqual([100_000, 100_000]);
    expect(answer).toBe('REFUNDED');
    expect(await paymentCancelsOf(w)).toEqual({ [`cancel-${a!.id}-a1`]: 'CANCELED', [`cancel-${b!.id}-a1`]: 'CANCELED' });
    clock.advance(MINUTE);
    await tick();
    expect((await rowsOf(w)).map((r) => r.status)).toEqual(['REFUNDED', 'REFUNDED']);
    await agree(w);
  });

  test.each(SHAPES)('P-T79 ① 세부 5 %s: 회차 취소 행 둘의 계좌 다시 받기에서 첫째의 답과 조회가 모두 끊겨도 둘째는 100,000원이 따로 나가고, 1분 뒤 실행기가 첫째를 집어 둘 다 REFUNDED·원장 200,000원이다', async (shape) => {
    const w = await paidOrder([100_000, 100_000], { shape });
    const ids = [randomUUID(), randomUUID()] as const;
    const seeded = await seedAccountPendingEvent(w, shape, ids);
    await loseAnswer(w);
    await failQuery(w);
    expect(await refill(w, ids[0])).toBe('REFUND_PENDING');
    // 첫째: 결과 모름(UNKNOWN)으로 계좌 대기 표시만 지워지고 1분 뒤 재시도로 잡혔다. 원시 항목은 아직 ACCOUNT_PENDING이다
    expect(await fullRowOf(ids[0])).toMatchObject({ status: 'REFUND_PENDING', refund_attempt: 1, refund_attempts: 0, waiting: false, failed: false });
    expect((await fullRowOf(ids[0]))!.next_refund_at?.getTime()).toBe(clock.now() + MINUTE);
    expect(await rawItemOf(seeded.requestId, seeded.rows[0]!.ticketId)).toMatchObject({ status: 'ACCOUNT_PENDING', attempts: 0 });

    const answer = await refill(w, ids[1]);
    expect(await pgCancels(w)).toEqual([100_000, 100_000]);
    expect(answer).toBe('REFUNDED');
    expect(await rowOf(w, ids[1])).toMatchObject({ status: 'REFUNDED', failed: false });
    // 둘째 원시 항목도 취소 행과 같은 트랜잭션에서 바로 REFUNDED다(toItem이 취소 행 상태로 덮어 가리던 것을 SQL로 본다)
    expect(await rawItemOf(seeded.requestId, seeded.rows[1]!.ticketId)).toMatchObject({ status: 'REFUNDED', next_attempt_at: null, failure_case_at: null });
    // 둘째의 새 계좌 시도가 앞 시도(cancel-a1)를 잔액 조회로 정산해 첫째 payment_cancel은 이미 CANCELED·원장 반영됐다
    expect(await paymentCancelsOf(w)).toEqual({ [`cancel-${ids[0]}-a1`]: 'CANCELED', [`cancel-${ids[1]}-a1`]: 'CANCELED' });
    expect(await ledgerOf(w)).toBe(200_000);

    // 1분 뒤 환급 실행기가 회차 취소 행(항목 ACCOUNT_PENDING)을 집어 같은 시도 번호의 멱등키로 다시 부른다.
    // payment-svc는 이미 CANCELED인 그 시도 행을 보고 새 결제사 취소·조회 없이 CANCELLED로 답한다
    const [posts, gets] = [pgPosts.length, pgGets.length];
    clock.advance(MINUTE);
    expect(await tick()).toMatchObject({ refunded: 1, pending: 0, failed: 0 });
    expect(await rowOf(w, ids[0])).toMatchObject({ status: 'REFUNDED', failed: false });
    expect(await rawItemOf(seeded.requestId, seeded.rows[0]!.ticketId)).toMatchObject({ status: 'REFUNDED', next_attempt_at: null, failure_case_at: null });
    expect({ 결제사: await pgCancels(w), 새요청: pgPosts.length - posts, 조회: pgGets.length - gets, 원장: await ledgerOf(w) }).toEqual({
      결제사: [100_000, 100_000],
      새요청: 0,
      조회: 0,
      원장: 200_000,
    });
    expect(await paymentCancelsOf(w)).toEqual({ [`cancel-${ids[0]}-a1`]: 'CANCELED', [`cancel-${ids[1]}-a1`]: 'CANCELED' });
    expect((await rowsOf(w)).map((r) => r.status)).toEqual(['REFUNDED', 'REFUNDED']);
    expect(await rawItemOf(seeded.requestId, seeded.rows[1]!.ticketId)).toMatchObject({ status: 'REFUNDED' });
    expect(await ledgerOf(w)).toBe(200_000);
    await agree(w);
  });

  test.each(SHAPES)('P-T79 ① 세부 6 %s: 결제사가 첫 취소를 처리한 뒤 payment-svc가 원장에 적기 전에 죽어도, 둘째는 따로 나가고 첫째는 다시 부름으로 끝난다(90,000원 두 번)', async (shape) => {
    const w = await paidOrder([100_000, 100_000], { shape });
    const id = randomUUID();
    const died = dieAt('finishConfirmedCancel', { after: false, of: finishOf(id) });
    const first = fanCancel(w, 0, { cancellationId: id, deadlineMs: SHORT_MS });
    await reach(died, first.run);
    expect(await first.run).toBe('REFUND_PENDING:UNKNOWN');
    expect(await paymentCancelsOf(w)).toEqual({ [`cancel-${id}`]: 'REQUESTED' });
    const answer = await fanCancel(w, 1).run;
    expect(await pgCancels(w)).toEqual([90_000, 90_000]);
    expect(answer).toBe('ACCEPTED');
    clock.advance(MINUTE);
    await tick();
    await expectBothRefunded(w);
  });
});

describe('P-T79 ① 회차 취소 항목의 계좌 다시 받기와 환급기 집기(FIX-ticket-cancel-refund-2026-12-17)', () => {
  test.each(SHAPES)('P-T79 ① 세부 8 %s: 회차 취소 항목이 ACCOUNT_PENDING일 때 계좌를 다시 넣어 바로 CANCELLED면 취소 행과 원시 항목이 함께 REFUNDED이고 결제사 취소는 100,000원 한 번이다', async (shape) => {
    const w = await paidOrder([100_000], { shape });
    const cancellationId = randomUUID();
    const seeded = await seedAccountPendingEvent(w, shape, [cancellationId]);
    expect(await refill(w, cancellationId)).toBe('REFUNDED');
    expect(await rowOf(w, cancellationId)).toMatchObject({ status: 'REFUNDED', refund_attempt: 1, failed: false });
    expect(await rawItemOf(seeded.requestId, seeded.rows[0]!.ticketId)).toMatchObject({ status: 'REFUNDED', next_attempt_at: null, failure_case_at: null });
    expect(await pgCancels(w)).toEqual([100_000]);
    expect(await ledgerOf(w)).toBe(100_000);
    expect((await rowsOf(w)).filter((r) => r.status === 'REFUNDED').reduce((sum, r) => sum + r.refund_amount, 0)).toBe(100_000);
    expect(pgPosts).toEqual([`cancel-${cancellationId}-a1`]);
    await agree(w);

    // 끝난 뒤 실행기가 다시 돌아도 새 결제사 취소도, 원시 항목을 되돌리는 쓰기도 없다
    const posts = pgPosts.length;
    clock.advance(MINUTE);
    expect(await tick()).toMatchObject({ refunded: 0, pending: 0, failed: 0 });
    expect({
      결제사: await pgCancels(w),
      새요청: pgPosts.length - posts,
      원시항목: (await rawItemOf(seeded.requestId, seeded.rows[0]!.ticketId))?.status,
    }).toEqual({ 결제사: [100_000], 새요청: 0, 원시항목: 'REFUNDED' });
  });

  test('P-T79 ① 세부 9 토스 모양: 회차 취소 항목 계좌 다시 받기가 계좌 거절이면 계좌 대기로 남고 15분이 지나도 실행기가 집지 않으며, 좋은 계좌·새 키로 다시 넣으면 원시 항목까지 REFUNDED다', async () => {
    const w = await paidOrder([100_000], { shape: '토스 모양' });
    const cancellationId = randomUUID();
    const seeded = await seedAccountPendingEvent(w, '토스 모양', [cancellationId]);
    expect(await refill(w, cancellationId, { account: BAD_ACCOUNT })).toBe('RefundAccountRequiredAgain');
    expect(await fullRowOf(cancellationId)).toMatchObject({ status: 'REFUND_PENDING', waiting: true, failed: false, refund_attempt: 1, refund_attempts: 0 });
    expect((await fullRowOf(cancellationId))!.next_refund_at).toBeNull();
    expect(await rawItemOf(seeded.requestId, seeded.rows[0]!.ticketId)).toMatchObject({ status: 'ACCOUNT_PENDING', attempts: 0, last_error: null, failure_case_at: null });
    expect(await pgCancels(w)).toEqual([]);

    // 계좌 대기 표시가 있는 동안은 15분이 지나도 집지 않고 결제사를 부르지 않는다
    const [posts, gets] = [pgPosts.length, pgGets.length];
    clock.advance(16 * MINUTE);
    expect(await tick()).toMatchObject({ refunded: 0, pending: 0, failed: 0 });
    expect({ 결제사: await pgCancels(w), 새요청: pgPosts.length - posts, 조회: pgGets.length - gets }).toEqual({ 결제사: [], 새요청: 0, 조회: 0 });
    expect(await fullRowOf(cancellationId)).toMatchObject({ status: 'REFUND_PENDING', waiting: true, refund_attempt: 1 });
    expect(await rawItemOf(seeded.requestId, seeded.rows[0]!.ticketId)).toMatchObject({ status: 'ACCOUNT_PENDING' });

    // 새 키는 다음 시도 번호(cancel-id-a2)로 나가고, 끝나면 같은 트랜잭션에서 원시 항목도 REFUNDED다
    expect(await refill(w, cancellationId, { account: GOOD_ACCOUNT, key: randomUUID() })).toBe('REFUNDED');
    expect(await rawItemOf(seeded.requestId, seeded.rows[0]!.ticketId)).toMatchObject({ status: 'REFUNDED', next_attempt_at: null, failure_case_at: null });
    expect(await rowOf(w, cancellationId)).toMatchObject({ status: 'REFUNDED', failed: false, refund_attempt: 2 });
    expect(await pgCancels(w)).toEqual([100_000]);
    expect(pgPosts.at(-1)).toBe(`cancel-${cancellationId}-a2`);
    expect(await ledgerOf(w)).toBe(100_000);
    await agree(w);
  });

  interface DueOrder {
    readonly orderId: string;
    readonly eventId: string;
  }
  /** dueRefunds 선택만 보는 주문(결제·좌석 없이 주문과 첫 이력만 실제 PostgreSQL에 넣는다) */
  async function seedDueOrder(): Promise<DueOrder> {
    const orderId = randomUUID();
    const eventId = randomUUID();
    const bookedAt = new Date(NOW - 12 * DAY);
    const client = await admin.pool.connect();
    try {
      await client.query('begin');
      await client.query(
        `insert into purchase_order (id, account_id, event_id, status, amount, event_seq, idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
         values ($1, $2, $3, 'CONFIRMED', 100000, 1, $4, 'v1', 'PICK', $5, $6, 'ps-p-t79')`,
        [orderId, randomUUID(), eventId, randomUUID(), bookedAt, randomUUID()],
      );
      await client.query("insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at) values ($1, 1, null, 'CONFIRMED', 'T18', 'test', $2)", [orderId, bookedAt]);
      await client.query('commit');
    } catch (err) {
      await client.query('rollback').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
    return { orderId, eventId };
  }
  async function seedDueCancellation(o: {
    readonly orderId: string;
    readonly requestId?: string;
    readonly status: 'REQUESTED' | 'REFUND_PENDING';
    readonly refundDueAt?: Date;
    readonly nextRefundAt?: Date | null;
    readonly refundAccountRequiredAt?: Date;
    readonly refundFailedAt?: Date;
  }): Promise<{ readonly cancellationId: string; readonly ticketId: string }> {
    const cancellationId = randomUUID();
    const ticketId = randomUUID();
    await admin.pool.query(
      `insert into order_cancellation (id, order_id, ticket_id, reason, days_before, within_24h, deduction_bp, deduction_amount, refund_amount, status, event_cancellation_request_id, refund_due_at, next_refund_at, refund_account_required_at, refund_failed_at, created_at, status_changed_at)
       values ($1, $2, $3, $4, 0, false, 0, 0, 100000, $5, $6, $7, $8, $9, $10, $11, $11)`,
      [
        cancellationId,
        o.orderId,
        ticketId,
        o.requestId === undefined ? 'USER' : 'EVENT_CANCELLED',
        o.status,
        o.requestId ?? null,
        o.refundDueAt ?? null,
        o.nextRefundAt ?? null,
        o.refundAccountRequiredAt ?? null,
        o.refundFailedAt ?? null,
        new Date(NOW - 10 * MINUTE),
      ],
    );
    return { cancellationId, ticketId };
  }
  async function seedDueItem(o: {
    readonly requestId: string;
    readonly orderId: string;
    readonly cancellationId: string;
    readonly ticketId: string;
    readonly status: string;
    readonly attempts?: number;
    readonly lastError?: string | null;
    readonly nextAttemptAt?: Date | null;
    readonly failureCaseAt?: Date | null;
    readonly failureCaseOpenedAt?: Date | null;
  }): Promise<void> {
    await admin.pool.query(
      `insert into event_refund_item (request_id, ticket_id, order_id, cancellation_id, pg, status, attempts, last_error, next_attempt_at, failure_case_at, failure_case_opened_at, updated_at)
       values ($1, $2, $3, $4, 'SIMULATOR', $5, $6, $7, $8, $9, $10, $11)`,
      [
        o.requestId,
        o.ticketId,
        o.orderId,
        o.cancellationId,
        o.status,
        o.attempts ?? 0,
        o.lastError ?? null,
        o.nextAttemptAt ?? null,
        o.failureCaseAt ?? null,
        o.failureCaseOpenedAt ?? null,
        new Date(NOW),
      ],
    );
  }

  test('P-T79 ① 세부 10 실제 PostgreSQL dueRefunds 선택: 회차 취소 행은 항목이 ACCOUNT_PENDING이고 계좌 대기·실패 표시가 없으며 재시도 시각이 지났을 때만 집고, 비회차 행과 held 행은 지금 그대로다', async () => {
    const now = clock.now();
    const past = new Date(now - MINUTE);
    const future = new Date(now + MINUTE);
    const atNow = new Date(now);
    const commons = await seedDueOrder();
    const requestId = randomUUID();
    await admin.pool.query(
      `insert into event_cancellation_request (id, event_id, kind, status, created_at, updated_at)
       values ($1, $2, 'CANCEL', 'COMPLETED', $3, $3)`,
      [requestId, commons.eventId, atNow],
    );

    // ⑴ 회차 행 + 항목 ACCOUNT_PENDING + 계좌 대기 빔 + 실패 빔 + next_refund_at 지남 → 포함
    const includedEvent = await seedDueCancellation({ orderId: commons.orderId, requestId, status: 'REFUND_PENDING', nextRefundAt: past });
    await seedDueItem({ requestId, orderId: commons.orderId, ...includedEvent, status: 'ACCOUNT_PENDING' });

    // ⑵ 계좌 대기 표시 있음 → 제외
    const waiting = await seedDueCancellation({ orderId: commons.orderId, requestId, status: 'REFUND_PENDING', nextRefundAt: past, refundAccountRequiredAt: atNow });
    await seedDueItem({ requestId, orderId: commons.orderId, ...waiting, status: 'ACCOUNT_PENDING' });
    // ⑶ next_refund_at 미래 → 제외
    const futureRow = await seedDueCancellation({ orderId: commons.orderId, requestId, status: 'REFUND_PENDING', nextRefundAt: future });
    await seedDueItem({ requestId, orderId: commons.orderId, ...futureRow, status: 'ACCOUNT_PENDING' });
    // ⑷ refund_failed_at 있음 → 제외
    const failed = await seedDueCancellation({ orderId: commons.orderId, requestId, status: 'REFUND_PENDING', nextRefundAt: past, refundFailedAt: atNow });
    await seedDueItem({ requestId, orderId: commons.orderId, ...failed, status: 'ACCOUNT_PENDING' });

    // ⑸ 항목이 ACCOUNT_PENDING이 아님(PENDING·UNKNOWN·REFUNDED·FAILED·NOT_APPLIED)·항목 없음 → 모두 제외
    const excludedIds = [waiting.cancellationId, futureRow.cancellationId, failed.cancellationId];
    for (const status of ['PENDING', 'UNKNOWN', 'REFUNDED', 'FAILED', 'NOT_APPLIED']) {
      const row = await seedDueCancellation({ orderId: commons.orderId, requestId, status: 'REFUND_PENDING', nextRefundAt: past });
      await seedDueItem({ requestId, orderId: commons.orderId, ...row, status });
      excludedIds.push(row.cancellationId);
    }
    const noItem = await seedDueCancellation({ orderId: commons.orderId, requestId, status: 'REFUND_PENDING', nextRefundAt: past });
    excludedIds.push(noItem.cancellationId);

    // ⑹ 비회차 행: REFUND_PENDING 기한 지남·REQUESTED 기한 지남·REFUND_PENDING next_refund_at 빔은 지금처럼 포함
    const plainPending = await seedDueCancellation({ orderId: commons.orderId, status: 'REFUND_PENDING', nextRefundAt: past });
    const plainRequested = await seedDueCancellation({ orderId: commons.orderId, status: 'REQUESTED', refundDueAt: past });
    const plainNoNext = await seedDueCancellation({ orderId: commons.orderId, status: 'REFUND_PENDING', nextRefundAt: null });

    // ⑺ 미룸이 걸린 보류 취소 행은 main이 아니라 held로 따로 실린다(다른 회차라 ⑹의 행에 걸리지 않는다)
    const heldWorld = await seedDueOrder();
    const heldRow = await seedDueCancellation({ orderId: heldWorld.orderId, status: 'REQUESTED', refundDueAt: past });
    await admin.pool.query(
      `insert into event_refund_hold (event_id, cancellation_request_id, held_at, expires_at) values ($1, $2, $3, $4)`,
      [heldWorld.eventId, randomUUID(), new Date(now - MINUTE), new Date(now + 60 * MINUTE)],
    );

    const due = await writes.dueRefunds(now, 100);
    const main = due.filter((r) => r.held !== true);
    expect(new Set(main.map((r) => r.cancellationId))).toEqual(new Set([includedEvent.cancellationId, plainPending.cancellationId, plainRequested.cancellationId, plainNoNext.cancellationId]));
    expect(main).toHaveLength(4);
    expect(main.filter((r) => excludedIds.includes(r.cancellationId))).toEqual([]);
    expect(main.find((r) => r.cancellationId === includedEvent.cancellationId)).toMatchObject({ status: 'REFUND_PENDING', amount: 100_000, refundAttempt: 0, eventOwned: true });
    for (const r of main.filter((x) => x.cancellationId !== includedEvent.cancellationId)) expect((r as { eventOwned?: true }).eventOwned).toBeUndefined();
    expect(main.map((r) => r.cancellationId)).not.toContain(heldRow.cancellationId);

    const held = due.filter((r) => r.held === true);
    expect(held).toHaveLength(1);
    expect(held[0]).toMatchObject({ cancellationId: heldRow.cancellationId, status: 'REQUESTED', amount: 100_000, held: true });
    expect(due).toHaveLength(5);
  });

  test('P-T79 ① 세부 11 실제 PostgreSQL·실제 payment-svc: 회차 취소 항목 계좌 다시 받기가 업무 거절(REJECTED)이면 행·원시 항목이 실패로 끝나고 일괄 환불 실패 안내가 한 번 열린다', async () => {
    const w = await paidOrder([100_000]);
    const cancellationId = randomUUID();
    const seeded = await seedAccountPendingEvent(w, '토스 모양', [cancellationId]);
    const row = seeded.rows[0]!;
    await rejectCancel(w);
    expect(await refill(w, cancellationId)).toBe('RefundAccountRejected');

    expect(await fullRowOf(cancellationId)).toMatchObject({
      status: 'REFUND_PENDING',
      waiting: false,
      failed: true,
      refund_attempt: 1,
      refund_attempts: 1,
      refund_last_error: 'REJECTED',
    });
    expect((await fullRowOf(cancellationId))!.next_refund_at).toBeNull();
    expect(await rawItemOf(seeded.requestId, row.ticketId)).toMatchObject({ status: 'FAILED', attempts: 1, last_error: 'REJECTED', next_attempt_at: null, failure_case_opened_at: null });
    expect((await rawItemOf(seeded.requestId, row.ticketId))!.failure_case_at).not.toBeNull();
    expect(await pgCancels(w)).toEqual([]);
    expect(await paymentCancelsOf(w)).toEqual({ [`cancel-${cancellationId}-a1`]: 'FAILED' });

    // 환급 실행기는 실패 표시가 붙은 이 행을 집지 않는다
    const [posts, gets] = [pgPosts.length, pgGets.length];
    clock.advance(MINUTE);
    expect(await tick()).toMatchObject({ refunded: 0, pending: 0, failed: 0 });
    expect({ 새요청: pgPosts.length - posts, 조회: pgGets.length - gets }).toEqual({ 새요청: 0, 조회: 0 });
    expect(await rawItemOf(seeded.requestId, row.ticketId)).toMatchObject({ status: 'FAILED', attempts: 1, failure_case_opened_at: null });

    // 일괄 환불 실행기의 틱 끝 다시 열기가 '일괄 환불 실패' 건을 한 번 열고, 2xx 뒤 failure_case_opened_at을 쓴다
    const notices: EventNoticeCall[] = [];
    expect(await runEventRefundDue(notices)).toEqual({ closedWindows: 0, processed: 0 });
    expect(notices).toEqual([{ requestId: seeded.requestId, orderId: w.orderId, ticketId: row.ticketId, cancellationId, attempts: 1, lastError: 'REJECTED', nowMs: clock.now() }]);
    expect((await rawItemOf(seeded.requestId, row.ticketId))!.failure_case_opened_at?.getTime()).toBe(clock.now());
    const outbox = new DrizzleCsCaseOutbox(purchaseDb);
    expect(await outbox.pendingItemFailures(100)).toEqual([]);
    // 회차 취소 행의 실패는 일반 '환급 실패'(REFUND_FAILED) 건으로 열지 않는다
    expect(await outbox.pendingRefundFailures(100)).toEqual([]);

    await runEventRefundDue(notices);
    expect(notices).toHaveLength(1);
    await agree(w);
  });

  test.each(SHAPES)('P-T79 ① 세부 12 %s: 계좌 다시 받기 결과 모름 뒤 실행기가 15분 간격으로 다섯 번 조회에 실패하면 행·원시 항목이 실패로 끝나고 일괄 환불 실패 안내가 한 번 열린다', async (shape) => {
    const w = await paidOrder([100_000], { shape });
    const cancellationId = randomUUID();
    const seeded = await seedAccountPendingEvent(w, shape, [cancellationId]);
    const row = seeded.rows[0]!;
    await loseAnswer(w);
    await failQuery(w);
    expect(await refill(w, cancellationId)).toBe('REFUND_PENDING');
    expect(await fullRowOf(cancellationId)).toMatchObject({ status: 'REFUND_PENDING', refund_attempt: 1, refund_attempts: 0, waiting: false, failed: false });
    expect((await fullRowOf(cancellationId))!.next_refund_at?.getTime()).toBe(clock.now() + MINUTE);
    expect(await rawItemOf(seeded.requestId, row.ticketId)).toMatchObject({ status: 'ACCOUNT_PENDING', attempts: 0 });
    expect(await pgCancels(w)).toEqual([100_000]);
    expect(await paymentCancelsOf(w)).toEqual({ [`cancel-${cancellationId}-a1`]: 'REQUESTED' });
    expect(pgPosts).toEqual([`cancel-${cancellationId}-a1`]);

    const failureNotices: EventFailureCall[] = [];
    const failureNotice = { open: async (q: EventFailureCall) => void failureNotices.push(q) };
    // 첫 재시도는 1분 뒤, refundAttempt > 0이므로 그 뒤 재시도 간격은 15분 [가정]이다
    const delays = [MINUTE, 15 * MINUTE, 15 * MINUTE, 15 * MINUTE, 15 * MINUTE] as const;
    for (const [i, delay] of delays.entries()) {
      clock.advance(delay);
      await failQuery(w);
      const result = await tick({ failureNotice });
      if (i < delays.length - 1) {
        expect(result).toMatchObject({ refunded: 0, pending: 1, failed: 0 });
        expect(await fullRowOf(cancellationId)).toMatchObject({
          status: 'REFUND_PENDING',
          waiting: false,
          failed: false,
          refund_attempt: 1,
          refund_attempts: i + 1,
          refund_last_error: 'UNKNOWN',
        });
        expect((await fullRowOf(cancellationId))!.next_refund_at?.getTime()).toBe(clock.now() + 15 * MINUTE);
        expect(await rawItemOf(seeded.requestId, row.ticketId)).toMatchObject({ status: 'ACCOUNT_PENDING' });
      } else {
        expect(result).toMatchObject({ refunded: 0, pending: 0, failed: 1 });
      }
    }

    // 5회째: 행은 실패 표시, 원시 항목은 FAILED·attempts=5·failure_case_at, failure_case_opened_at은 틱 끝 다시 열기가 쓴다
    expect(await fullRowOf(cancellationId)).toMatchObject({
      status: 'REFUND_PENDING',
      waiting: false,
      failed: true,
      refund_attempt: 1,
      refund_attempts: 5,
      refund_last_error: 'UNKNOWN',
    });
    expect((await fullRowOf(cancellationId))!.next_refund_at).toBeNull();
    const failedItem = await rawItemOf(seeded.requestId, row.ticketId);
    expect(failedItem).toMatchObject({ status: 'FAILED', attempts: 5, last_error: 'UNKNOWN', next_attempt_at: null, failure_case_opened_at: null });
    expect(failedItem!.failure_case_at).not.toBeNull();
    // 결제사 취소는 최초 시도 한 번뿐이고 추가 취소·추가 취소 건이 없다. 조회가 다섯 번 실패해 원장은 아직 적지 못했다
    expect(pgPosts).toEqual([`cancel-${cancellationId}-a1`]);
    expect(pgGets).toHaveLength(6);
    expect(await paymentCancelsOf(w)).toEqual({ [`cancel-${cancellationId}-a1`]: 'REQUESTED' });
    expect({
      결제사: await pgCancels(w),
      원장: await ledgerOf(w),
      환급행: (await rowsOf(w)).filter((r) => r.status === 'REFUNDED').reduce((s, r) => s + r.refund_amount, 0),
    }).toEqual({ 결제사: [100_000], 원장: 0, 환급행: 0 });
    // 회차 취소 행에는 일반 '환급 실패' 안내(failureNotice)를 부르지 않는다
    expect(failureNotices).toEqual([]);

    const notices: EventNoticeCall[] = [];
    expect(await runEventRefundDue(notices)).toEqual({ closedWindows: 0, processed: 0 });
    expect(notices).toEqual([{ requestId: seeded.requestId, orderId: w.orderId, ticketId: row.ticketId, cancellationId, attempts: 5, lastError: 'UNKNOWN', nowMs: clock.now() }]);
    expect((await rawItemOf(seeded.requestId, row.ticketId))!.failure_case_opened_at?.getTime()).toBe(clock.now());
    expect(await new DrizzleCsCaseOutbox(purchaseDb).pendingRefundFailures(100)).toEqual([]);

    await runEventRefundDue(notices);
    expect(notices).toHaveLength(1);
  });

  test('P-T79 ① 세부 13 실제 PostgreSQL: markRefundFailed·updateStatus는 항목이 ACCOUNT_PENDING일 때만 원시 event_refund_item을 바꾸고 PENDING·UNKNOWN·REFUNDED·FAILED·NOT_APPLIED 항목은 건드리지 않는다', async () => {
    const now = clock.now();
    const commons = await seedDueOrder();
    const requestId = randomUUID();
    await admin.pool.query(
      `insert into event_cancellation_request (id, event_id, kind, status, created_at, updated_at)
       values ($1, $2, 'CANCEL', 'COMPLETED', $3, $3)`,
      [requestId, commons.eventId, new Date(now)],
    );
    const future = new Date(now + 5 * MINUTE);
    const oldFailure = new Date(now - 5 * MINUTE);

    // ACCOUNT_PENDING이 아닌 항목: markRefundFailed와 updateStatus('REFUNDED') 둘 다 조건에서 빠져 원시 항목이 그대로다
    for (const status of ['PENDING', 'UNKNOWN', 'REFUNDED', 'FAILED', 'NOT_APPLIED']) {
      const row = await seedDueCancellation({ orderId: commons.orderId, requestId, status: 'REFUND_PENDING' });
      await seedDueItem({
        requestId,
        orderId: commons.orderId,
        ...row,
        status,
        attempts: 3,
        lastError: `keep-${status.toLowerCase()}`,
        nextAttemptAt: future,
        failureCaseAt: status === 'FAILED' ? oldFailure : null,
      });
      const before = await rawItemOf(requestId, row.ticketId);
      expect(before).toMatchObject({ status, attempts: 3, last_error: `keep-${status.toLowerCase()}`, next_attempt_at: future });
      expect(before!.failure_case_at?.getTime() ?? null).toBe(status === 'FAILED' ? oldFailure.getTime() : null);
      expect(await writes.markRefundFailed({ cancellationId: row.cancellationId, attempts: 5, lastError: 'should-not-write', nowMs: now })).toBe(true);
      expect(await rawItemOf(requestId, row.ticketId)).toEqual(before);
      expect(await writes.updateStatus({ cancellationId: row.cancellationId, status: 'REFUNDED', nowMs: now })).toBe(true);
      expect(await rawItemOf(requestId, row.ticketId)).toEqual(before);
    }

    // ACCOUNT_PENDING 항목: markRefundFailed가 같은 트랜잭션에서 FAILED·시도 수·마지막 오류·failure_case_at으로 끝낸다
    const failRow = await seedDueCancellation({ orderId: commons.orderId, requestId, status: 'REFUND_PENDING' });
    await seedDueItem({ requestId, orderId: commons.orderId, ...failRow, status: 'ACCOUNT_PENDING', attempts: 1, lastError: 'refund-account-required', nextAttemptAt: future });
    expect(await writes.markRefundFailed({ cancellationId: failRow.cancellationId, attempts: 5, lastError: 'REJECTED', nowMs: now })).toBe(true);
    const failedItem = await rawItemOf(requestId, failRow.ticketId);
    expect(failedItem).toMatchObject({ status: 'FAILED', attempts: 5, last_error: 'REJECTED', next_attempt_at: null, failure_case_opened_at: null });
    expect(failedItem!.failure_case_at).not.toBeNull();
    expect(await fullRowOf(failRow.cancellationId)).toMatchObject({ status: 'REFUND_PENDING', failed: true, refund_attempts: 5, refund_last_error: 'REJECTED' });

    // ACCOUNT_PENDING 항목: updateStatus('REFUNDED')가 같은 트랜잭션에서 REFUNDED·next_attempt_at 빔으로 바꾸고 시도 수·오류는 그대로 둔다
    const refundRow = await seedDueCancellation({ orderId: commons.orderId, requestId, status: 'REFUND_PENDING' });
    await seedDueItem({ requestId, orderId: commons.orderId, ...refundRow, status: 'ACCOUNT_PENDING', attempts: 2, lastError: 'refund-account-required', nextAttemptAt: future });
    expect(await writes.updateStatus({ cancellationId: refundRow.cancellationId, status: 'REFUNDED', nowMs: now })).toBe(true);
    expect(await rawItemOf(requestId, refundRow.ticketId)).toMatchObject({
      status: 'REFUNDED',
      attempts: 2,
      last_error: 'refund-account-required',
      next_attempt_at: null,
      failure_case_at: null,
    });
    expect(await fullRowOf(refundRow.cancellationId)).toMatchObject({ status: 'REFUNDED' });
  });
});

describe('P-T79 ② 두 취소가 겹침', () => {
  test.each(SHAPES)('P-T79 ② 세부 1 %s: 둘째가 첫째의 진행 중 행을 읽은 바로 뒤 첫째가 스스로 끝나도, 둘째는 그 반영을 자기 끝으로 보지 않고 따로 나간다(90,000원 두 번)', async (shape) => {
    const w = await paidOrder([100_000, 100_000], { shape });
    const [a, b] = [randomUUID(), randomUUID()];
    const hold = holdFinish(a);
    const first = fanCancel(w, 0, { cancellationId: a });
    await reach(hold.at, first.run);
    let seen: unknown;
    storeHooks.set('listInProgressCancels', async (call, args) => {
      const value = await call();
      if (listOf(b)(args) && seen === undefined) {
        seen = value;
        hold.release();
        await first.run;
      }
      return value;
    });
    const answer = await fanCancel(w, 1, { cancellationId: b }).run;
    // 끼어든 자리 확인: 둘째는 첫째의 진행 중 행을 보았고, 첫째는 그 뒤 스스로 끝났다
    expect(seen).toMatchObject([{ idemKey: `cancel-${a}`, status: 'REQUESTED' }]);
    expect(await first.run).toBe('ACCEPTED');
    expect(await pgCancels(w)).toEqual([90_000, 90_000]);
    expect(answer).toBe('ACCEPTED');
    await expectBothRefunded(w);
  });

  test.each(SHAPES)('P-T79 ② 세부 2 %s: 첫째를 결제사가 처리하고 원장에 적기 전에 둘째가 끝까지 가도 90,000원 두 번이 나가고 첫째의 금액은 원장에 한 번만 더해진다', async (shape) => {
    const w = await paidOrder([100_000, 100_000], { shape });
    const a = randomUUID();
    const hold = holdFinish(a);
    const first = fanCancel(w, 0, { cancellationId: a });
    await reach(hold.at, first.run);
    const answer = await fanCancel(w, 1).run;
    const beforeRelease = { 결제사: await pgCancels(w), 원장: await ledgerOf(w) };
    hold.release();
    expect(await first.run).toBe('ACCEPTED');
    expect(beforeRelease).toEqual({ 결제사: [90_000, 90_000], 원장: 180_000 });
    expect(answer).toBe('ACCEPTED');
    await expectBothRefunded(w);
  });

  test.each(SHAPES)('P-T79 ② 세부 3 %s: 둘 다 앞 취소가 없다고 읽은 뒤 첫째가 먼저 행을 만들면 둘째는 보내지 않고 계좌 대기이며, 계좌를 다시 넣으면 90,000원 두 번이 된다', async (shape) => {
    const w = await paidOrder([100_000, 100_000], { shape });
    const [a, b] = [randomUUID(), randomUUID()];
    const reads: unknown[] = [];
    const bothRead = door();
    storeHooks.set('listInProgressCancels', async (call) => {
      const value = await call();
      reads.push(value);
      if (reads.length === 2) bothRead.open();
      await bothRead.gate;
      return value;
    });
    const hold = holdFinish(a);
    storeHooks.set('beginConfirmedCancel', async (call, args) => {
      if (beginOf(b)(args)) await hold.at;
      return call();
    });
    const first = fanCancel(w, 0, { cancellationId: a });
    const second = fanCancel(w, 1, { cancellationId: b });
    const answer = await second.run;
    hold.release();
    expect(await first.run).toBe('ACCEPTED');
    expect(reads).toEqual([[], []]);
    expect(answer).toBe('REFUND_PENDING:REFUND_ACCOUNT_REQUIRED');
    expect({ 결제사: await pgCancels(w), 둘째: await rowOf(w, b), 결제건: await paymentCancelsOf(w) }).toEqual({ 결제사: [90_000], 둘째: waiting(90_000), 결제건: { [`cancel-${a}`]: 'CANCELED' } });
    storeHooks.clear();
    expect(await refill(w, b)).toBe('REFUNDED');
    await expectBothRefunded(w);
  });

  test.each(SHAPES)('P-T79 ② 세부 4 %s: 첫째가 행을 만들고 결제사에 보내기 직전에 둘째가 끝까지 가면 첫째를 닫지 않고 둘째는 보내지 않으며, 끝에는 90,000원 두 번이다', async (shape) => {
    const w = await paidOrder([100_000, 100_000], { shape });
    const [a, b] = [randomUUID(), randomUUID()];
    const aAtPg = door();
    const release = door();
    beforePgCancel = async (key) => {
      if (key !== `cancel-${a}`) return;
      aAtPg.open();
      await release.gate;
    };
    const first = fanCancel(w, 0, { cancellationId: a });
    await reach(aAtPg.gate, first.run);
    const answer = await fanCancel(w, 1, { cancellationId: b }).run;
    const during = { 결제사: await pgCancels(w), 결제건: await paymentCancelsOf(w) };
    release.open();
    const firstAnswer = await first.run;
    expect(during).toEqual({ 결제사: [], 결제건: { [`cancel-${a}`]: 'REQUESTED' } });
    expect([firstAnswer, answer]).toEqual(['ACCEPTED', 'REFUND_PENDING:REFUND_ACCOUNT_REQUIRED']);
    await settleAll(w);
    await expectBothRefunded(w);
  });

  test.each(SHAPES)('P-T79 ② 세부 5 %s: 첫째가 앞 취소가 없다고 읽은 뒤 행을 만들기 전에 둘째가 끝까지 가도 90,000원 두 번이다', async (shape) => {
    const w = await paidOrder([100_000, 100_000], { shape });
    const a = randomUUID();
    let second: string | undefined;
    storeHooks.set('listInProgressCancels', async (call, args) => {
      const value = await call();
      if (listOf(a)(args)) second = await fanCancel(w, 1).run;
      return value;
    });
    expect(await fanCancel(w, 0, { cancellationId: a }).run).toBe('ACCEPTED');
    expect(second).toBe('ACCEPTED');
    await expectBothRefunded(w);
  });
});

describe('P-T79 ③ 첫 취소가 결제사에서 처리되지 않았거나 모를 때', () => {
  test.each(SHAPES.flatMap((shape) => [{ shape, wait: 0 }, { shape, wait: TEN_MINUTES - 1 }]))(
    'P-T79 ③ 세부 1 $shape: 첫 취소가 처리 전에 끊기고 $wait ms 뒤 둘째를 취소하면 결제사 취소 0건·둘째의 결제 취소 건 0행·계좌 대기이고 첫 건은 그대로이며, 계좌를 다시 넣으면 90,000원 두 번이 된다',
    async ({ shape, wait }) => {
      const w = await paidOrder([100_000, 100_000], { shape });
      await loseRequest(w);
      const first = fanCancel(w, 0);
      expect(await first.run).toBe('REFUND_PENDING:UNKNOWN');
      clock.advance(wait);
      const second = fanCancel(w, 1);
      const answer = await second.run;
      expect({ 결제사: await pgCancels(w), 결제건: await paymentCancelsOf(w) }).toEqual({ 결제사: [], 결제건: { [`cancel-${first.id}`]: 'REQUESTED' } });
      expect(answer).toBe('REFUND_PENDING:REFUND_ACCOUNT_REQUIRED');
      expect(await rowOf(w, second.id)).toEqual(waiting(90_000));
      await settleAll(w);
      await expectBothRefunded(w);
    },
  );

  test.each(SHAPES)('P-T79 ③ 세부 2 %s: 600,000ms 뒤에는 첫 건을 닫고 둘째 90,000원을 보내며, 첫 환급은 실패가 아니라 계좌 대기가 되고 계좌를 다시 넣으면 나간다', async (shape) => {
    const w = await paidOrder([100_000, 100_000], { shape });
    await loseRequest(w);
    const first = fanCancel(w, 0);
    expect(await first.run).toBe('REFUND_PENDING:UNKNOWN');
    clock.advance(TEN_MINUTES);
    const second = fanCancel(w, 1);
    expect(await second.run).toBe('ACCEPTED');
    expect(await pgCancels(w)).toEqual([90_000]);
    expect(await paymentCancelsOf(w)).toEqual({ [`cancel-${first.id}`]: 'FAILED(SUPERSEDED)', [`cancel-${second.id}`]: 'CANCELED' });

    await tick();
    expect(await rowOf(w, first.id)).toEqual(waiting(90_000));
    expect(await refill(w, first.id)).toBe('REFUNDED');
    expect(await paymentCancelsOf(w)).toMatchObject({ [`cancel-${first.id}-a1`]: 'CANCELED' });
    await expectBothRefunded(w);
  });

  // 11분 뒤에는 앞 행을 닫을 수 있는 나이다. 조회 실패를 '반영 아님'으로 읽으면 이미 나간 첫 환급을 닫아 나중에 한 번 더 보낸다
  test.each(SHAPES.flatMap((shape) => [{ shape, wait: 0, when: '바로' }, { shape, wait: 11 * MINUTE, when: '11분 뒤' }]))(
    'P-T79 ③ 세부 3 $shape: 첫째의 답을 잃고 $when 둘째의 조회도 실패하면 첫 건을 닫지 않고 둘째는 보내지 않아 계좌 대기이며, 계좌를 다시 넣으면 90,000원 두 번이 된다',
    async ({ shape, wait }) => {
      const w = await paidOrder([100_000, 100_000], { shape });
      await loseAnswer(w);
      const first = fanCancel(w, 0);
      expect(await first.run).toBe('REFUND_PENDING:UNKNOWN');
      clock.advance(wait);
      await failQuery(w);
      const second = fanCancel(w, 1);
      const answer = await second.run;
      expect({ 결제사: await pgCancels(w), 결제건: await paymentCancelsOf(w) }).toEqual({ 결제사: [90_000], 결제건: { [`cancel-${first.id}`]: 'REQUESTED' } });
      expect(answer).toBe('REFUND_PENDING:REFUND_ACCOUNT_REQUIRED');
      expect(await refill(w, second.id)).toBe('REFUNDED');
      clock.advance(MINUTE);
      await tick();
      await expectBothRefunded(w);
    },
  );

  // 둘째를 처리하던 payment-svc가 사이에서 죽는 자리 셋(계획 §5.4)
  test.each([
    { where: '첫째의 반영을 원장에 적은 뒤 둘째의 행을 만들기 전에', lose: loseAnswer, wait: 0, after: false, sent: [90_000] },
    { where: '첫째를 닫은 뒤 둘째의 행을 만들기 전에', lose: loseRequest, wait: TEN_MINUTES, after: false, sent: [] },
    { where: '둘째의 행을 만든 뒤 결제사에 보내기 전에', lose: loseAnswer, wait: 0, after: true, sent: [90_000] },
  ])('P-T79 ③ 세부 4 payment-svc가 $where 죽어도 두 환급 모두 실패로 끝나지 않고, 계좌를 다시 넣으면 90,000원 두 번이 된다', async ({ lose, wait, after, sent }) => {
    const w = await paidOrder([100_000, 100_000]);
    await lose(w);
    expect(await fanCancel(w, 0).run).toBe('REFUND_PENDING:UNKNOWN');
    clock.advance(wait);
    const id = randomUUID();
    const died = dieAt('beginConfirmedCancel', { after, of: beginOf(id) });
    const second = fanCancel(w, 1, { cancellationId: id, deadlineMs: SHORT_MS });
    await reach(died, second.run);
    expect(await second.run).toBe('REFUND_PENDING:UNKNOWN');
    expect(await pgCancels(w)).toEqual(sent);
    await settleAll(w);
    await expectBothRefunded(w);
  });
});

describe('P-T79 ④ 결제사가 첫 취소를 늦게 처리', () => {
  test.each(SHAPES)('P-T79 ④ 세부 1 %s: 우리 상한보다 늦게 처리하는 동안 둘째를 취소하면 첫 건을 닫지 않고 둘째는 계좌 대기이며, 처리된 뒤 첫 환급이 끝나고 둘째는 계좌를 다시 넣어 나간다(합 180,000원)', async (shape) => {
    const w = await paidOrder([100_000, 100_000], { shape });
    await fault(w, { op: 'cancel', times: 1, kind: 'delay', ms: HELD_MS });
    const first = fanCancel(w, 0, { deadlineMs: SHORT_MS });
    expect(await first.run).toBe('REFUND_PENDING:UNKNOWN');
    const second = fanCancel(w, 1);
    const answer = await second.run;
    expect({ 결제사: await pgCancels(w), 결제건: await paymentCancelsOf(w) }).toEqual({ 결제사: [], 결제건: { [`cancel-${first.id}`]: 'REQUESTED' } });
    expect(answer).toBe('REFUND_PENDING:REFUND_ACCOUNT_REQUIRED');

    late.open();
    await vi.waitFor(async () => expect(await pgCancels(w)).toEqual([90_000]), { timeout: 10_000 });
    clock.advance(MINUTE);
    await tick();
    expect(await rowOf(w, first.id)).toMatchObject({ status: 'REFUNDED', failed: false });
    expect(await refill(w, second.id)).toBe('REFUNDED');
    await expectBothRefunded(w);
  });

  test.each(SHAPES)('P-T79 ④ 세부 2 %s: 같은 환급의 계좌를 다시 넣기 전에 늦은 첫 시도가 처리되면 새로 보내지 않고 90,000원 한 번으로 끝난다(P-T76 ① 끝에서 끝까지)', async (shape) => {
    const w = await paidOrder([100_000, 100_000], { shape });
    await fault(w, { op: 'cancel', times: 1, kind: 'delay', ms: HELD_MS });
    const first = fanCancel(w, 0, { deadlineMs: SHORT_MS });
    expect(await first.run).toBe('REFUND_PENDING:UNKNOWN');
    clock.advance(MINUTE);
    await tick();
    expect(await rowOf(w, first.id)).toEqual(waiting(90_000));
    late.open();
    await vi.waitFor(async () => expect(await pgCancels(w)).toEqual([90_000]), { timeout: 10_000 });
    const posts = pgPosts.length;
    expect(await refill(w, first.id)).toBe('REFUNDED');
    expect({ 결제사: await pgCancels(w), 새요청: pgPosts.length - posts }).toEqual({ 결제사: [90_000], 새요청: 0 });
    await agree(w);
  });
});

// 결제사가 첫 취소를 10분 넘게 붙든 사이 둘째가 첫 건을 닫고 나간 뒤, 결제사가 첫째를 처리한다(시험 리뷰 RV-02, ADR-0474 결정 10)
describe('P-T79 ⑨ 닫은 첫 취소를 결제사가 늦게 처리', () => {
  /** 첫째는 결제사가 붙들고 있고(계좌 대기), 둘째는 그것을 닫고 나갔다 */
  async function closedFirst(shape: Shape, prices: readonly number[] = [100_000, 100_000, 100_000]): Promise<{ w: Seeded; first: string; second: string }> {
    const w = await paidOrder(prices, { shape });
    await fault(w, { op: 'cancel', times: 1, kind: 'delay', ms: HELD_MS });
    const first = fanCancel(w, 0, { deadlineMs: SHORT_MS });
    expect(await first.run).toBe('REFUND_PENDING:UNKNOWN');
    clock.advance(TEN_MINUTES);
    const second = fanCancel(w, 1);
    expect(await second.run).toBe('ACCEPTED');
    expect(await paymentCancelsOf(w)).toEqual({ [`cancel-${first.id}`]: 'FAILED(SUPERSEDED)', [`cancel-${second.id}`]: 'CANCELED' });
    await tick();
    expect(await rowOf(w, first.id)).toMatchObject({ waiting: true, failed: false });
    return { w, first: first.id, second: second.id };
  }
  /**
   * 결제사가 붙들던 취소를 처리하고, 처리한 취소가 count건이 될 때까지 기다린다.
   * 먼저 payment-svc의 첫 호출이 상한을 넘겨 끝났는지 본다: 아직 기다리고 있으면 늦은 답을 받아 스스로 원장에 적는다(운영의 호출 상한 10초로는 10분 뒤의 답을 받을 수 없다)
   */
  async function processLate(w: Seeded, count: number, stillServing = 0): Promise<void> {
    await vi.waitFor(() => expect(serving.count).toBe(stillServing), { timeout: 10_000 });
    late.open();
    await vi.waitFor(async () => expect(await pgCancels(w)).toHaveLength(count), { timeout: 10_000 });
  }

  test.each(SHAPES)('P-T79 ⑨ 세부 1 [ASVS v5.0.0-2.3.4] %s: 늦은 처리 뒤 첫째의 계좌를 다시 넣으면 새로 보내지 않고 첫 시도를 원장에 한 번 더해 끝내며, 90,000원 두 번이고 SEV1은 없다', async (shape) => {
    const { w, first, second } = await closedFirst(shape);
    await processLate(w, 2);
    const [posts, gets] = [pgPosts.length, pgGets.length];
    expect(await refill(w, first)).toBe('REFUNDED');
    expect({ 결제사: await pgCancels(w), 새요청: pgPosts.length - posts, 조회: pgGets.length - gets, 원장: await ledgerOf(w) }).toEqual({ 결제사: [90_000, 90_000], 새요청: 0, 조회: 1, 원장: 180_000 });
    expect(await paymentCancelsOf(w)).toEqual({ [`cancel-${first}`]: 'CANCELED', [`cancel-${second}`]: 'CANCELED' });
    expect(await rowOf(w, first)).toMatchObject({ status: 'REFUNDED', failed: false });
    expect(mismatches).toEqual([]);
    await agree(w);
  });

  test.each(SHAPES.flatMap((shape) => [{ shape, prices: [100_000, 100_000, 100_000], sent: [90_000, 90_000, 90_000] }, { shape, prices: [80_000, 90_000, 100_000], sent: [72_000, 81_000, 90_000] }]))(
    'P-T79 ⑨ 세부 2 [ASVS v5.0.0-2.3.4] $shape $prices 원 표 셋: 늦은 처리 뒤 셋째를 먼저 취소하면 셋째가 나가며 첫째가 원장에 더해지고, 첫째의 계좌를 다시 넣으면 새로 보내지 않고 끝난다',
    async ({ shape, prices, sent }) => {
      const { w, first } = await closedFirst(shape, prices);
      await processLate(w, 2);
      expect(await fanCancel(w, 2).run).toBe('ACCEPTED');
      const total = sent.reduce((s, a) => s + a, 0);
      expect({ 결제사: [...(await pgCancels(w))].sort((a, b) => a - b), 원장: await ledgerOf(w) }).toEqual({ 결제사: sent, 원장: total });
      const posts = pgPosts.length;
      expect(await refill(w, first)).toBe('REFUNDED');
      expect({ 새요청: pgPosts.length - posts, 원장: await ledgerOf(w), 경보: mismatches }).toEqual({ 새요청: 0, 원장: total, 경보: [] });
      expect((await rowsOf(w)).map((r) => r.status)).toEqual(['REFUNDED', 'REFUNDED', 'REFUNDED']);
      await agree(w);
    },
  );

  // 새 시도까지 나간 뒤에 닫은 시도가 처리되면 막지 못한다(계획 §9). 설계가 약속한 것, 곧 더 보내지 않고 SEV1과 대사로 알리는 것만 본다
  test.each(SHAPES)('P-T79 ⑨ 세부 3·5 %s: 첫째의 새 시도가 나간 뒤 닫은 시도가 처리되면, 셋째는 보내지 않고 계좌 대기이며 SEV1이 한 줄이고, 다음 날 대사가 AMOUNT_MISMATCH 한 건을 남기며 원장은 그대로다', async (shape) => {
    const { w, first } = await closedFirst(shape);
    expect(await refill(w, first)).toBe('REFUNDED');
    expect(await ledgerOf(w)).toBe(180_000);
    await processLate(w, 3);
    const posts = pgPosts.length;
    const third = fanCancel(w, 2);
    expect(await third.run).toBe('REFUND_PENDING:REFUND_ACCOUNT_REQUIRED');
    const pgName = shape === '토스 모양' ? 'SIMULATOR' : 'PORTONE';
    expect({ 새요청: pgPosts.length - posts, 원장: await ledgerOf(w), 셋째: await rowOf(w, third.id), 경보: mismatches }).toEqual({ 새요청: 0, 원장: 180_000, 셋째: waiting(90_000), 경보: [{ orderId: w.orderId, pg: pgName, place: 'before-send' }] });

    const ours = async () => (await reconcile(shape)).filter((l) => l.orderId === w.orderId);
    expect(await ours()).toEqual([{ pg: pgName, diffKind: 'AMOUNT_MISMATCH', orderId: w.orderId }]);
    expect(await ledgerOf(w)).toBe(180_000);
    expect(await ours()).toEqual([]);
  });

  test('P-T79 ⑨ 세부 3 토스 모양: 첫째의 새 시도를 보내는 사이 닫은 시도가 처리돼 답의 잔액에 보이면, 답은 환급 완료이고 자리 after-send의 SEV1이 한 줄이다', async () => {
    const { w, first } = await closedFirst('토스 모양');
    beforePgCancel = async (key) => {
      if (key === `cancel-${first}-a1`) await processLate(w, 2, 1);
    };
    expect(await refill(w, first)).toBe('REFUNDED');
    expect(await ledgerOf(w)).toBe(180_000);
    expect(mismatches).toEqual([{ orderId: w.orderId, pg: 'SIMULATOR', place: 'after-send' }]);
  });

  // 첫째를 닫고 나간 둘째의 답까지 잃은 뒤 첫째가 처리된다: 진행 중인 둘째 하나로는 잔액이 설명되지 않는다(계획 §5.1의 6 '진행 중인 취소와 섞였을 때')
  test.each(
    SHAPES.flatMap((shape) =>
      [
        { prices: [100_000, 100_000, 100_000], sent: [90_000, 90_000, 90_000] },
        { prices: [80_000, 90_000, 100_000], sent: [72_000, 81_000, 90_000] },
      ].flatMap((x) => [{ shape, ...x, next: '둘째의 재시도' as const }, { shape, ...x, next: '셋째 취소' as const }]),
    ),
  )('P-T79 ⑨ 세부 6 [ASVS v5.0.0-2.3.4] $shape $prices 원: 닫은 첫째와 답을 잃은 둘째가 모두 나간 뒤 $next 가 먼저 와도, 표마다 한 번 나가고 원장이 맞으며 SEV1 없이 셋 다 끝난다', async ({ shape, prices, sent, next }) => {
    const w = await paidOrder(prices, { shape });
    await fault(w, { op: 'cancel', times: 1, kind: 'delay', ms: HELD_MS });
    const first = fanCancel(w, 0, { deadlineMs: SHORT_MS });
    expect(await first.run).toBe('REFUND_PENDING:UNKNOWN');
    clock.advance(TEN_MINUTES);
    await loseAnswer(w);
    const second = fanCancel(w, 1);
    expect(await second.run).toBe('REFUND_PENDING:UNKNOWN');
    await processLate(w, 2);
    expect(await paymentCancelsOf(w)).toEqual({ [`cancel-${first.id}`]: 'FAILED(SUPERSEDED)', [`cancel-${second.id}`]: 'REQUESTED' });

    if (next === '셋째 취소') expect(await fanCancel(w, 2).run).toBe('ACCEPTED');
    clock.advance(MINUTE);
    await tick();
    expect(await rowOf(w, second.id)).toMatchObject({ status: 'REFUNDED', failed: false });
    expect(await ledgerOf(w)).toBe((await pgCancels(w)).reduce((x, y) => x + y, 0));
    // 첫째는 맞춘 뒤에 불렸으면 이미 끝났고, 아니면 계좌 대기다. 계좌를 다시 넣어도 새로 보내지 않는다
    const posts = pgPosts.length;
    if ((await rowOf(w, first.id))!.waiting && (await rowOf(w, first.id))!.status !== 'REFUNDED') expect(await refill(w, first.id)).toBe('REFUNDED');
    expect(pgPosts.length - posts).toBe(0);
    if (next === '둘째의 재시도') expect(await fanCancel(w, 2).run).toBe('ACCEPTED');
    expect([...(await pgCancels(w))].sort((x, y) => x - y)).toEqual(sent);
    expect((await rowsOf(w)).map((r) => [r.status, r.failed])).toEqual(Array(3).fill(['REFUNDED', false]));
    expect(mismatches).toEqual([]);
    await agree(w);
  });

  test.each(SHAPES)('P-T79 ⑨ 세부 8 ㉰ [ASVS v5.0.0-2.3.4] %s: 10분 넘게 멈췄던 첫 호출이 늦게 업무 거절을 받아도 환급 실패로 끝내지 않고 계좌 대기가 되며, 계좌를 다시 넣으면 한 번 나가 둘 다 끝난다', async (shape) => {
    const w = await paidOrder([100_000, 90_000], { shape });
    const arrived = door();
    const reply = door();
    const id = randomUUID();
    beforePgCancel = async (key) => {
      if (key !== `cancel-${id}`) return undefined;
      arrived.open();
      await reply.gate;
      return shape === '토스 모양'
        ? new Response(JSON.stringify({ code: 'NOT_CANCELABLE_PAYMENT', message: '취소할 수 없습니다' }), { status: 400, headers: { 'content-type': 'application/json' } })
        : new Response(JSON.stringify({ type: 'FORBIDDEN', message: '거절' }), { status: 403, headers: { 'content-type': 'application/json' } });
    };
    const first = fanCancel(w, 0, { cancellationId: id });
    await arrived.gate;
    clock.advance(TEN_MINUTES);
    expect(await fanCancel(w, 1).run).toBe('ACCEPTED');
    reply.open();
    expect(await first.run).toBe('REFUND_PENDING:UNKNOWN');
    await vi.waitFor(() => expect(serving.count).toBe(0));
    expect((await paymentCancelsOf(w))[`cancel-${id}`]).toBe('FAILED(SUPERSEDED)');
    clock.advance(MINUTE);
    await tick();
    expect(await rowOf(w, id)).toMatchObject({ status: 'REFUND_PENDING', waiting: true, failed: false });
    expect(await pgCancels(w)).toEqual([81_000]);
    expect(await refill(w, id)).toBe('REFUNDED');
    expect(await pgCancels(w)).toEqual([81_000, 90_000]);
    expect((await rowsOf(w)).map((x) => [x.status, x.failed])).toEqual(Array(2).fill(['REFUNDED', false]));
    expect(mismatches).toEqual([]);
    await agree(w);
  });

  test.each(SHAPES)('P-T79 ⑨ 세부 5 %s: 셋째의 답을 잃어 원장에 아직 못 적은 동안의 대사는 넘기고, 하루가 지나도 진행 중이면 AMOUNT_MISMATCH를 한 번만 알린다', async (shape) => {
    const { w } = await closedFirst(shape);
    await loseAnswer(w);
    expect(await fanCancel(w, 2).run).toBe('REFUND_PENDING:UNKNOWN');
    expect([await pgCancels(w), await ledgerOf(w)]).toEqual([[90_000, 90_000], 90_000]);
    const ours = async () => (await reconcile(shape)).filter((l) => l.orderId === w.orderId).map((l) => l.diffKind);
    // 다음 날 00:30(약 14시간 뒤), 그다음 날(약 38시간 뒤), 또 그다음 날
    expect([await ours(), await ours(), await ours()]).toEqual([[], ['AMOUNT_MISMATCH'], []]);
    expect(await ledgerOf(w)).toBe(90_000);
  });

  test.each(SHAPES)('P-T79 ⑨ 세부 5 %s: 늦은 처리를 원장에 맞춘 주문은 다음 날 대사에서 어긋남이 없다', async (shape) => {
    const { w, first } = await closedFirst(shape);
    await processLate(w, 2);
    expect(await refill(w, first)).toBe('REFUNDED');
    expect((await reconcile(shape)).filter((l) => l.orderId === w.orderId)).toEqual([]);
  });
});

describe('P-T79 ⑤ 보내지 않은 계좌 시도는 횟수를 쓰지 않는다', () => {
  test.each(SHAPES)('P-T79 ⑤ 세부 1 %s: 첫째가 막혀 있는 동안 둘째의 계좌를 다섯 번 넣어도 모두 422이고 refund_attempt는 0이며, 10분 뒤 한 번 더 넣으면 cancel-ID-a1로 나간다', async (shape) => {
    const w = await paidOrder([100_000, 100_000], { shape });
    await loseRequest(w);
    const first = fanCancel(w, 0);
    expect(await first.run).toBe('REFUND_PENDING:UNKNOWN');
    const second = fanCancel(w, 1);
    expect(await second.run).toBe('REFUND_PENDING:REFUND_ACCOUNT_REQUIRED');
    const keys = Array.from({ length: 5 }, () => randomUUID());
    const answers: string[] = [];
    const rows: unknown[] = [];
    for (const key of keys) {
      answers.push(await refill(w, second.id, { key }));
      rows.push(await rowOf(w, second.id));
    }
    expect(answers).toEqual(Array(5).fill('RefundAccountRequiredAgain'));
    expect(rows).toEqual(Array(5).fill(waiting(90_000)));
    // 같은 키의 다시 보냄은 같은 422다
    expect(await refill(w, second.id, { key: keys[4]! })).toBe('RefundAccountRequiredAgain');
    expect({ 결제사: await pgCancels(w), 결제건: await paymentCancelsOf(w) }).toEqual({ 결제사: [], 결제건: { [`cancel-${first.id}`]: 'REQUESTED' } });

    clock.advance(TEN_MINUTES);
    expect(await refill(w, second.id)).toBe('REFUNDED');
    expect(pgPosts.at(-1)).toBe(`cancel-${second.id}-a1`);
    expect(await rowOf(w, second.id)).toMatchObject({ status: 'REFUNDED', refund_attempt: 1 });
    await settleAll(w);
    await expectBothRefunded(w);
  });

  test('P-T79 ⑤ 세부 2 대조: 결제사가 계좌를 거절하면(결제 취소 건이 만들어짐) 시도 번호는 1로 오른 채이고 다음 계좌는 cancel-ID-a2로 나간다', async () => {
    const w = await paidOrder([100_000]);
    const only = fanCancel(w, 0, { account: BAD_ACCOUNT });
    expect(await only.run).toBe('REFUND_PENDING:REFUND_ACCOUNT_REQUIRED');
    expect(await refill(w, only.id, { account: BAD_ACCOUNT })).toBe('RefundAccountRequiredAgain');
    expect(await rowOf(w, only.id)).toEqual(waiting(90_000, 1));
    expect(await refill(w, only.id)).toBe('REFUNDED');
    expect(pgPosts).toEqual([`cancel-${only.id}`, `cancel-${only.id}-a1`, `cancel-${only.id}-a2`]);
    expect(await pgCancels(w)).toEqual([90_000]);
    await agree(w);
  });

  test('P-T79 ⑤ 세부 3 보내지 않은 답을 적기 전에 팬의 다음 계좌가 먼저 나가 끝나면, 늦은 답이 그 시도 번호와 환급 상태를 되돌리지 않는다', async () => {
    const w = await paidOrder([100_000, 100_000]);
    await loseRequest(w);
    expect(await fanCancel(w, 0).run).toBe('REFUND_PENDING:UNKNOWN');
    const second = fanCancel(w, 1);
    expect(await second.run).toBe('REFUND_PENDING:REFUND_ACCOUNT_REQUIRED');
    const answered = door();
    const release = door();
    const holdAnswer: Hook = async (call) => {
      const answer = await call();
      answered.open();
      await release.gate;
      return answer;
    };
    const stale = refill(w, second.id, { payments: tap(payments, new Map([['cancel', holdAnswer]])) });
    await reach(answered.gate, stale);
    clock.advance(TEN_MINUTES);
    expect(await refill(w, second.id)).toBe('REFUNDED');
    const settled = await rowOf(w, second.id);
    release.open();
    expect(await stale).toBe('RefundAccountRequiredAgain');
    expect(await rowOf(w, second.id)).toEqual(settled);
    expect(settled).toMatchObject({ status: 'REFUNDED', refund_attempt: 2 });
    expect(await pgCancels(w)).toEqual([90_000]);
  });
});

describe('P-T79 ⑦ 카드·계좌이체는 지금 그대로', () => {
  const CASES = [
    { shape: '토스 모양', method: '카드' },
    { shape: '토스 모양', method: '계좌이체' },
    { shape: '포트원 모양', method: '카드' },
  ] as const;

  test.each(CASES.flatMap((c) => [{ ...c, what: '답만', lose: loseAnswer }, { ...c, what: '처리 전에', lose: loseRequest }]))(
    'P-T79 ⑦ 세부 1 $shape $method: 첫 취소가 $what 끊기고 바로 둘째를 취소하면 둘째는 10분 창에서 결과 모름이고, 실행기 뒤 표마다 한 번 나가며 앞 행을 조회하지 않는다',
    async ({ shape, method, lose }) => {
      const w = await paidOrder([100_000, 100_000], { shape, method });
      await lose(w);
      const first = fanCancel(w, 0);
      expect(await first.run).toBe('REFUND_PENDING:UNKNOWN');
      expect(await fanCancel(w, 1).run).toBe('REFUND_PENDING:UNKNOWN');
      expect(await paymentCancelsOf(w)).toEqual({ [`cancel-${first.id}`]: 'REQUESTED' });
      await settleAll(w);
      expect(pgGets).toEqual([]);
      await expectBothRefunded(w);
    },
  );

  test.each(CASES)('P-T79 ⑦ 세부 2 $shape $method: 결제사가 첫 취소를 늦게 처리해도 표마다 한 번 나가고 앞 행을 조회하지 않는다', async ({ shape, method }) => {
    const w = await paidOrder([100_000, 100_000], { shape, method });
    await fault(w, { op: 'cancel', times: 1, kind: 'delay', ms: HELD_MS });
    expect(await fanCancel(w, 0, { deadlineMs: SHORT_MS }).run).toBe('REFUND_PENDING:UNKNOWN');
    expect(await fanCancel(w, 1).run).toBe('REFUND_PENDING:UNKNOWN');
    late.open();
    await vi.waitFor(async () => expect(await pgCancels(w)).toEqual([90_000]), { timeout: 10_000 });
    await settleAll(w);
    expect(pgGets).toEqual([]);
    await expectBothRefunded(w);
  });
});
