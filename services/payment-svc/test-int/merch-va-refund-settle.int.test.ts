// P-T79 ⑥·⑧ 끝에서 끝까지: 굿즈 주문의 항목마다 한 번씩 환급한다(FIX-va-refund-settle-2026-12-17, 시험 담당 va-refund-1217-test).
// 정본: docs/features/payment.md §4.1 '앞 행이 다른 환급일 때'·§6 '굿즈'·§11 P-T79 ⑥, ADR-0474 결정 1·5~8.
// core-svc는 계좌를 다시 받을 때마다 새 환급 행을 만들지만 payment-svc에는 사슬 첫 행의 ID와 시도 번호로 부른다. payment-svc는 그 ID로 같은 환급과 다른 항목의 환급을 가른다.
// 거절로 끝난 항목은 '새 취소'로도 다시 환급할 수 있다. 앞 환급의 돈이 안 나간 것이 분명하면 새 사슬이고, 결과를 모른 적이 있으면 같은 묶음·금액일 때만 잇거나(가상계좌) 되살리며(카드), 그 밖은 409·SEV2다(⑧).
// 두 서비스의 약속이 맞물려야 돈이 맞으므로 여기서 잇는다(부르는 값만 보는 시험은 core-svc, 답만 보는 시험은 payment-cancel-refund-account.int.test.ts).
//
// 실제 코드: core-svc의 취소(MerchCancel)·계좌 다시 받기(MerchRefundAccount)·다시 부르기(MerchRefundRetry)·PostgreSQL 저장소·gRPC 어댑터,
// payment-svc의 gRPC 처리기·CancelConfirmedPayment·저장소·두 결제사 어댑터, 시뮬레이터 HTTP. 대역은 재인증, 시계, 시험이 여닫는 호출 보호기다.
// 겹침은 시간에 맡기지 않는다: 취소 호출 앞, 재인증 자리, 저장소 트랜잭션이 환급 행을 읽은 바로 뒤에 멈춤 자리를 둔다.
// 돈의 정답은 시뮬레이터가 실제로 처리한 취소의 목록이다(pgCancels). 시험마다 끝에 결제사 취소 합 = 결제 원장 누적 취소액 = CANCELLED 환급 행 합을 본다(agree).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { handleUnaryCall } from '@grpc/grpc-js';
import { buildSimulatorApp, type SimulatorApp } from '@peaket/pg-simulator';
import { createDatabase, type Database, ensureOutboxPartitions, fakeClock } from '@peaket/platform';
import { type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { migrateCore } from '../../core-svc/scripts/migrate.mjs';
import { DrizzleShopOrderStore, GrpcMerchPayments, MerchCancel, MerchCancelNotAllowed, MerchOrdersRead, type MerchPayments, MerchRefundAccount, MerchRefundRetry, MerchUnclaimed, type ShopLogger } from '../../core-svc/src/modules/shop/index.js';
import { migratePayment } from '../scripts/migrate.mjs';
import { startGrpcServer } from '../src/grpc-server.js';
import { SimulatorPaymentGateway } from '../src/modules/payment/adapters/pg/simulator-gateway.js';
import {
  CancelConfirmedPayment,
  CancelPayment,
  DrizzleConfirmJobs,
  DrizzlePaymentStore,
  GetPaymentDetail,
  NoKeyVirtualAccountCipher,
  paymentPackage,
  paymentServiceHandlers,
  PortoneGateway,
  StaticPaymentGateways,
} from '../src/modules/payment/server.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-17T10:00:00+09:00');
const MINUTE = 60_000;
const TEN_MINUTES = 600_000;
const SIM_KEY = 'sim_sk_merch_va';
const WEBHOOK_SECRET = `whsec_${Buffer.alloc(32, 'merch-va').toString('base64')}`;
/** 이 지연 값으로 걸린 결제사 취소는 시험이 놓아줄 때 처리된다 */
const HELD_MS = 4_000;
const GOOD_ACCOUNT = { bankCode: '88', accountNumber: '110-222-333333', holderName: '김굿즈' };
/** 시뮬레이터가 계좌 거절로 답하는 번호(000으로 시작) */
const BAD_ACCOUNT = { ...GOOD_ACCOUNT, accountNumber: '000-222-333333' };
const SELLER = randomUUID();
const SHAPES = ['토스 모양', '포트원 모양'] as const;
type Shape = (typeof SHAPES)[number];

let clock: ReturnType<typeof fakeClock>;
const wall = { now: () => clock.now(), monotonicMs: () => clock.monotonicMs() };
let pgc: PostgresContainer | undefined;
let core: Database;
let pay: Database;
let sim: SimulatorApp | undefined;
let server: { port: number; close(): Promise<void> } | undefined;
let grpcPayments: GrpcMerchPayments | undefined;
let cancelItem: MerchCancel;
let refundAccount: MerchRefundAccount;
let retry: MerchRefundRetry;
let deps: ConstructorParameters<typeof MerchCancel>[0];
let late: { readonly gate: Promise<void>; readonly open: () => void };
/** 결제사 호출 보호기가 열려 있는가(거짓이면 payment-svc는 결제사에 닿지 못한다) */
let pgReachable = true;
/** 참이면 payment-svc가 distinct_refund를 모르는 것처럼 받는다(옛 payment-svc, 또는 그 값을 싣지 않는 옛 core-svc의 호출과 같다) */
let withoutDistinctRefund = false;
/** 가상계좌로 산 주문. 나머지는 카드다 */
const virtualAccountOrders = new Set<string>();
/** core-svc가 부른 CancelPayment(차례대로) */
const cancelCalls: { orderPayment: string; cancellationId: string; attempt: number; account: boolean }[] = [];
/** 결제사로 나간 취소 요청의 멱등키 */
const pgPosts: string[] = [];
let pgGets = 0;
/** core-svc의 경보(SEV2) */
const alerts: Record<string, unknown>[] = [];
/** CancelPayment를 부르기 직전의 멈춤 자리 */
let beforeCancel: ((cancellationId: string) => Promise<void>) | undefined;
/** 재인증 자리(저장소 트랜잭션 바로 앞) */
let atReauth: (() => Promise<void>) | undefined;

/** 이 시험에서 payment-svc가 아직 처리하고 있는 CancelPayment 수(앞 시험에서 남은 호출은 세지 않게 시험마다 새로 둔다) */
let serving = { count: 0 };

/** 한 번 열면 계속 열린 문 */
function door(): { readonly gate: Promise<void>; readonly open: () => void } {
  let open: () => void = () => undefined;
  const gate = new Promise<void>((r) => {
    open = r;
  });
  return { gate, open };
}

const SIM_HEADERS = { authorization: `Basic ${Buffer.from(`${SIM_KEY}:`).toString('base64')}` };
async function simCall<T>(method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object, headers: Record<string, string> = SIM_HEADERS): Promise<T> {
  const r = await sim!.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });
  if (r.statusCode >= 300) throw new Error(`시뮬레이터 ${method} ${url}: ${r.statusCode} ${r.payload}`);
  return (r.payload === '' ? {} : JSON.parse(r.payload)) as T;
}

beforeAll(async () => {
  clock = fakeClock({ now: NOW });
  late = door();
  pgc = await startPostgres();
  const root = createDatabase({ url: pgc.url, profile: 'general', max: 2, applicationName: 'merch-va-root' });
  await root.pool.query('create database payment_va');
  await root.close();
  const payUrl = new URL(pgc.url);
  payUrl.pathname = '/payment_va';
  await migratePayment(payUrl.toString());
  await migrateCore(pgc.url);
  core = createDatabase({ url: pgc.url, profile: 'general', max: 6, applicationName: 'merch-va-core' });
  // 환급 행을 넣은 차례를 시계와 상관없이 세는 시험만의 칸이다. 제품 코드는 칸 이름을 적어 넣으므로 닿지 않는다
  await core.pool.query('alter table merch_refund add column test_seq bigserial');
  pay = createDatabase({ url: payUrl.toString(), profile: 'general', max: 8, applicationName: 'merch-va-pay' });
  await ensureOutboxPartitions(core, wall);
  await ensureOutboxPartitions(pay, wall);
  await core.pool.query('insert into promoter (id, legal_name) values ($1, $2)', [SELLER, '(주)시험굿즈']);

  sim = buildSimulatorApp({
    secretKey: SIM_KEY,
    clock: { now: () => clock.now() },
    confirmLatency: { kind: 'none' },
    portoneWebhookSecret: WEBHOOK_SECRET,
    sleep: (ms) => (ms === HELD_MS ? late.gate : Promise.resolve()),
  });
  const simUrl = await sim.listen({ host: '127.0.0.1', port: 0 });
  const recording: typeof fetch = async (input, init) => {
    if (new URL(String(input)).pathname.endsWith('/cancel')) pgPosts.push((new Headers(init?.headers).get('idempotency-key') ?? '').replaceAll('"', ''));
    else pgGets += 1;
    return fetch(input, init);
  };
  const gateways = new StaticPaymentGateways([
    new SimulatorPaymentGateway({ baseUrl: simUrl, secretKey: SIM_KEY, clientKey: 'sim_ck_merch_va', fetch: recording }),
    new PortoneGateway({ baseUrl: simUrl, secret: SIM_KEY, storeId: 'store-sim', channelKey: 'channel-sim', webhookSecrets: [WEBHOOK_SECRET], isTest: true, fetch: recording }),
  ]);
  const jobs = new DrizzleConfirmJobs({ database: pay, clock: wall });
  const confirmed = new CancelConfirmedPayment({ store: jobs, gateways, guards: { of: () => ({ circuitClosed: () => pgReachable, tryTakeToken: () => pgReachable }) as never }, clock: wall });
  const notHere = (what: string) => ({ execute: async () => Promise.reject(new Error(`이 시험은 ${what}을 부르지 않는다`)) });
  const getPayment = new GetPaymentDetail({
    reader: new DrizzlePaymentStore({ database: pay, batchDatabase: pay }),
    signals: { getPayment: () => undefined },
    cipher: new NoKeyVirtualAccountCipher(),
    depositLog: { infoMissing: () => undefined, accountUnsaved: () => undefined, accountUnopened: () => undefined },
    depositSignals: { fieldFailure: () => undefined },
    clock: wall,
  });
  const handlers = paymentServiceHandlers(
    { accept: notHere('승인 명령') as never, batchGet: notHere('결과 당기기') as never, getPayment, cancelPayment: new CancelPayment(notHere('입금 전 취소'), confirmed, jobs) },
    () => undefined,
  );
  const cancelHandler = handlers.CancelPayment as handleUnaryCall<Record<string, unknown>, unknown>;
  server = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    services: [
      {
        definition: paymentPackage().PaymentService.service,
        handlers: {
          ...handlers,
          CancelPayment: ((call, done) => {
            if (withoutDistinctRefund) delete call.request.distinct_refund;
            const mine = serving;
            mine.count += 1;
            cancelHandler(call, (...answer) => {
              mine.count -= 1;
              done(...answer);
            });
          }) satisfies typeof cancelHandler,
        },
      },
    ],
  });
  const real = new GrpcMerchPayments(`127.0.0.1:${server.port}`);
  grpcPayments = real;
  // 취소는 실제 어댑터 그대로다. 결제 수단 읽기(getPayment)만 정해진 답을 준다: 지금 어댑터는 입금 안내가 없는 결제(virtual_account가 null)를 읽다가 던져
  // 굿즈 취소가 503으로 끝난다. 이 묶음 밖의 결함이라 계획 '실패 확인'에 적고 여기서는 돌아간다
  const payments: MerchPayments = {
    prepareCheckout: (q) => real.prepareCheckout(q),
    confirm: (c, ms) => real.confirm(c, ms),
    batchGet: (ids) => real.batchGet(ids),
    getPayment: async (orderId) => ({ status: 'APPROVED', pg: undefined, orderId, virtualAccountPaid: virtualAccountOrders.has(orderId) }),
    cancel: async (c) => {
      cancelCalls.push({ orderPayment: c.paymentId, cancellationId: c.cancellationId, attempt: c.refundAttempt ?? 0, account: c.refundAccount !== undefined });
      await beforeCancel?.(c.cancellationId);
      return real.cancel(c);
    },
  };
  const logger: ShopLogger = { info: () => undefined, warn: () => undefined, error: (o) => void alerts.push(o as Record<string, unknown>) };
  const reauth = {
    verify: async () => {
      await atReauth?.();
      return true;
    },
  };
  deps = { store: new DrizzleShopOrderStore(core, wall), payments, reauth, clock: wall, logger };
  cancelItem = new MerchCancel(deps);
  refundAccount = new MerchRefundAccount(deps);
  retry = new MerchRefundRetry(deps);
}, 180_000);

afterAll(async () => {
  late?.open();
  grpcPayments?.close();
  await server?.close();
  await sim?.close();
  await Promise.allSettled([core?.close(), pay?.close()]);
  pgc?.stop();
}, 60_000);

beforeEach(async () => {
  clock = fakeClock({ now: NOW });
  late.open();
  late = door();
  await simCall('DELETE', '/sim/faults');
  pgReachable = true;
  withoutDistinctRefund = false;
  serving = { count: 0 };
  beforeCancel = undefined;
  atReauth = undefined;
  for (const list of [cancelCalls, pgPosts, alerts]) list.length = 0;
  pgGets = 0;
  for (const table of ['merch_refund_item', 'merch_refund', 'merch_order_item', 'merch_order', 'pickup_slot', 'product', 'idempotency_record']) await core.pool.query(`delete from ${table}`);
});

interface Seeded {
  readonly orderId: string;
  readonly accountId: string;
  readonly items: readonly string[];
  readonly paymentKey: string;
  readonly paymentId: string;
}

/** 고른 항목의 자리 */
type Nth = 0 | 1 | 2;

/** 25,000원 굿즈 둘(count로 셋까지)을 산 주문과 그 결제(결제사·원장)를 한 벌 만든다. 가상계좌면 입금까지 끝났다. shippingFee가 있으면 에스크로가 아닌 택배 주문이다 */
async function paidOrder(shape: Shape, o: { method?: '가상계좌' | '카드'; shippingFee?: number; count?: 2 | 3 } = {}): Promise<Seeded> {
  const method = o.method ?? '가상계좌';
  const shippingFee = o.shippingFee ?? 0;
  const delivery = shippingFee > 0;
  const [orderId, accountId, paymentId, productId, slotId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const items = Array.from({ length: o.count ?? 2 }, () => randomUUID());
  const amount = items.length * 25_000 + shippingFee;
  let paymentKey: string;
  let txId: string | null = null;
  if (shape === '토스 모양') {
    ({ paymentKey } = await simCall<{ paymentKey: string }>('POST', '/sim/authenticate', { orderId, amount, method }));
    await simCall('POST', '/v1/payments/confirm', { paymentKey, orderId, amount });
  } else {
    const a = await simCall<{ paymentId: string; paymentToken: string; txId: string }>('POST', '/sim/portone/authenticate', { orderId, amount, method });
    paymentKey = a.paymentId;
    txId = a.txId;
    await simCall('POST', `/payments/${paymentKey}/confirm`, { paymentToken: a.paymentToken, totalAmount: amount, currency: 'KRW', isTest: true }, { authorization: `PortOne ${SIM_KEY}`, 'idempotency-key': `"confirm-${orderId}"` });
  }
  if (method === '가상계좌') {
    expect(await simCall<{ status: string }>('POST', `/sim/deposits/${paymentKey}`)).toMatchObject({ status: 'DONE' });
    virtualAccountOrders.add(orderId);
  }

  const pg = shape === '토스 모양' ? 'SIMULATOR' : 'PORTONE';
  const at = new Date(NOW - 3_600_000);
  await pay.pool.query(
    `insert into payment (id, order_id, order_kind, event_id, attempt_id, attempt_no, pg, pg_payment_ref, pg_tx_id, amount, status, idempotency_key, authenticated_at, created_at, approved_at, status_changed_at)
     values ($1, $2, 'MERCH', null, $3, 1, $4, $5, $6, $7, 'APPROVED', $8, $9, $9, $9, $9)`,
    [paymentId, orderId, randomUUID(), pg, paymentKey, txId, amount, `confirm-${orderId}`, at],
  );
  for (const [i, type] of (method === '가상계좌' ? ['AWAITING_DEPOSIT', 'APPROVED'] : ['APPROVED']).entries()) {
    await pay.pool.query('insert into payment_event (payment_id, seq, event_key, type, exported, occurred_at) values ($1, $2, $3, $4, true, $5)', [paymentId, i + 1, randomUUID(), type, at]);
  }
  await core.pool.query(
    `insert into product (id, promoter_id, type, schema_version, name, status, price, shipping_fee, return_shipping_fee, return_address,
       limited_qty, transferable, ticket_linked, linked_event_id, fulfillments, commission_rate_bp, attributes, version, published_at, updated_at)
     values ($1, $2, 'MERCH', 1, '시험 굿즈', 'PUBLISHED', 25000, $4, null, null, null, false, false, null, $5::text[], 1000, '{}'::jsonb, 1, $3, $3)`,
    [productId, SELLER, at, delivery ? shippingFee : null, [delivery ? 'DELIVERY' : 'PICKUP']],
  );
  await core.pool.query('insert into pickup_slot (id, product_id, event_id, starts_at, ends_at, ticket_holders_only) values ($1, $2, $3, $4, $5, false)', [slotId, productId, randomUUID(), new Date(NOW + 86_400_000), new Date(NOW + 90_000_000)]);
  await core.pool.query(
    `insert into merch_order (id, promoter_id, event_id, status, pg, pg_store, shipping_fee, purchase_confirmed_at, ordered_at, account_id,
       fulfillment, amount, stock_reserved_until, payment_id, pickup_slot_id, paid_at, consent_version, recipient_name, recipient_phone, delivery_address, escrow)
     values ($1, $2, null, 'PAID', $3, 'STANDARD', $9, null, $4, $5, $10, $6, $4, $7, $8, $4, $11, $12, $13, $14, false)`,
    [orderId, SELLER, pg, at, accountId, amount, paymentId, delivery ? null : slotId, shippingFee, delivery ? 'DELIVERY' : 'PICKUP', ...(delivery ? ['v1', '김배송', '01098765432', '04524 서울특별시 중구 세종대로 1'] : [null, null, null, null])],
  );
  for (const id of items) {
    await core.pool.query(
      `insert into merch_order_item (id, order_id, promoter_id, event_id, product_id, product_name, quantity, unit_amount, commission_rate_bp,
         status, fulfillment, ticket_linked, linked_ticket_id, option_snapshot, shipped_at, delivered_at, picked_up_at, event_ends_at)
       values ($1, $2, $3, null, $4, '시험 굿즈', 1, 25000, 1000, 'READY', $5, false, null,
         '{"options":{},"name":"시험 굿즈","type":"MERCH","schemaVersion":1}'::jsonb, null, null, null, null)`,
      [id, orderId, SELLER, productId, delivery ? 'DELIVERY' : 'PICKUP'],
    );
  }
  return { orderId, accountId, items, paymentKey, paymentId };
}

// ---- 실행 ----

const once = (accountRef: string, operation: string) => ({ accountRef, operation, key: randomUUID(), requestHash: new Uint8Array(32) });
/** 거절(422·409)은 문제 종류로 답한다. 계좌 다시 받기의 409는 도메인 오류 이름으로 온다(받는 층이 같은 409 merch-cancel-not-allowed로 바꾼다) */
const outcomeOf = (run: Promise<{ status: string }>): Promise<string> =>
  run.then(
    (v) => v.status,
    (e: unknown) => (e as { type?: string }).type ?? (e instanceof MerchCancelNotAllowed ? NOT_ALLOWED : (e as Error).message),
  );
const NOT_ALLOWED = 'merch-cancel-not-allowed';
/** 고른 항목을 취소한다(가상계좌 주문이면 계좌를 싣는다). 시계는 보내지 않는다: 환급 행의 만든 시각이 같아도 결과가 같아야 한다(RV-01) */
function cancelItems(w: Seeded, picked: readonly Nth[], account = GOOD_ACCOUNT, use: MerchCancel = cancelItem) {
  const body = { itemIds: picked.map((n) => w.items[n]), ...(virtualAccountOrders.has(w.orderId) ? { refundAccount: account } : {}) };
  return use.run(w.accountId, 'session', w.orderId, body, once(w.accountId, 'CANCEL_MERCH_ORDER'), 'good');
}
const cancelOne = (w: Seeded, n: Nth, account = GOOD_ACCOUNT) => outcomeOf(cancelItems(w, [n], account));
const cancelBoth = (w: Seeded) => outcomeOf(cancelItems(w, [0, 1]));
/** 그 환급의 계좌를 다시 넣는다 */
function refill(w: Seeded, cancellationId: string, account = GOOD_ACCOUNT): Promise<string> {
  return outcomeOf(refundAccount.run({ accountId: w.accountId, sessionId: 'session', orderId: w.orderId, cancellationId, account, reauthToken: 'good', idempotencyKey: randomUUID() }));
}

/**
 * 트랜잭션이 어떤 표를 읽은 바로 뒤에 한 번 끼어드는 저장소와 그것을 쓰는 MerchCancel. 나머지는 실제 저장소 그대로다.
 * 끼어든 일은 다른 연결로 돌아 먼저 커밋된다(주문 행 잠금은 이 트랜잭션이 쥔 채다)
 */
function cancelIntrudedAfterRead(table: 'merch_refund' | 'merch_order_item', intrude: () => Promise<void>) {
  const dialect = new PgDialect();
  const reads = new RegExp(`\\bfrom\\s+"?${table}"?\\b`, 'i');
  const state = { intruded: false };
  const watch = <T extends object>(tx: T): T =>
    new Proxy(tx, {
      get(t, k) {
        const value: unknown = Reflect.get(t, k, t);
        if (typeof value !== 'function') return value;
        if (k === 'transaction') return (fn: (inner: object) => unknown, ...rest: unknown[]) => Reflect.apply(value, t, [(inner: object) => fn(watch(inner)), ...rest]) as unknown;
        if (k !== 'execute') return value.bind(t) as unknown;
        return async (q: SQL) => {
          const result = await (Reflect.apply(value, t, [q]) as Promise<unknown>);
          if (!state.intruded && reads.test(dialect.sqlToQuery(q).sql)) {
            state.intruded = true;
            await intrude();
          }
          return result;
        };
      },
    });
  const store = new DrizzleShopOrderStore(watch(core), wall);
  return { state, store, cancel: new MerchCancel({ ...deps, store }) };
}

// ---- 결제사(정답)와 기록 ----

const pgCancels = async (w: Seeded): Promise<number[]> =>
  ((await simCall<{ cancels?: { cancelAmount: number }[] | null }>('GET', `/v1/payments/${w.paymentKey}`)).cancels ?? []).map((c) => c.cancelAmount);
/**
 * 결제사가 붙들던 첫 취소를 처리하게 하고 처리될 때까지 기다린다. 먼저 payment-svc의 첫 호출이 상한을 넘겨 끝났는지 본다.
 * 그 호출의 상한은 core-svc의 상한 1초보다 조금 늦게 끝난다(보내기 전의 DB 일만큼). 그사이에 처리하면 늦은 답을 받아 스스로 원장에 적고, 새 시도는 행을 만들지 않는다
 */
async function processLate(w: Seeded): Promise<void> {
  await vi.waitFor(() => expect(serving.count).toBe(0), { timeout: 10_000 });
  late.open();
  await vi.waitFor(async () => expect(await pgCancels(w)).toEqual([25_000]), { timeout: 10_000 });
}
const drop = (w: Seeded, applied: boolean) => simCall('POST', '/sim/faults', { op: 'cancel', times: 1, orderId: w.orderId, kind: 'drop', applied });

/** 환급 행(넣은 차례. 만든 시각이 아니라 시험이 더한 순번으로 센다). chain은 사슬의 앞 행 ID다 */
const refundsOf = async (w: Seeded, n?: Nth) =>
  (
    await core.pool.query<{ id: string; amount: number; state: string; chain: string | null; item: string }>(
      `select id::text, amount::int as amount, status || coalesce('(' || fail_reason || ')', '') as state, replaces_refund_id::text as chain, item_ids[1]::text as item
         from merch_refund where order_id = $1 order by test_seq`,
      [w.orderId],
    )
  ).rows.filter((r) => n === undefined || r.item === w.items[n]);
const itemsOf = async (w: Seeded) =>
  (await core.pool.query<{ id: string; state: string }>(`select id::text, status || ' ' || refunded_amount as state from merch_order_item where order_id = $1`, [w.orderId])).rows.sort((a, b) => w.items.indexOf(a.id) - w.items.indexOf(b.id)).map((r) => r.state);
const ledgerOf = async (w: Seeded) => (await pay.pool.query<{ cancelled: number }>('select cancelled_amount::int as cancelled from payment where order_id = $1', [w.orderId])).rows[0]?.cancelled;
const paymentCancelsOf = async (w: Seeded): Promise<Record<string, string>> =>
  Object.fromEntries(
    (
      await pay.pool.query<{ key: string; state: string }>(
        `select c.idempotency_key as key, c.status || coalesce('(' || c.fail_reason || ')', '') as state from payment_cancel c join payment p on p.id = c.payment_id where p.order_id = $1`,
        [w.orderId],
      )
    ).rows.map((r) => [r.key, r.state]),
  );

/** 결제사 취소 합 = 결제 원장 누적 취소액 = 끝난 환급 행 합 */
async function agree(w: Seeded): Promise<void> {
  const sum = (await pgCancels(w)).reduce((s, a) => s + a, 0);
  const refunded = (await refundsOf(w)).filter((r) => r.state === 'CANCELLED').reduce((s, r) => s + r.amount, 0);
  expect({ 원장: await ledgerOf(w), 환급행: refunded }).toEqual({ 원장: sum, 환급행: sum });
}

/** 다시 부르기의 간격(분). 다섯 번을 다 쓰면 RETRY_EXHAUSTED다(P-T64 ②) */
const LADDER = [1, 5, 15, 60, 360] as const;
/** core-svc의 다시 부르기를 간격대로 돌려 결과를 모르는 환급이 없게 한다(어댑터의 1초 상한을 느린 시험 기계가 넘겨도 끝 모습은 같다) */
async function settle(w: Seeded): Promise<void> {
  for (const minutes of [0, ...LADDER, ...LADDER]) {
    clock.advance(minutes * MINUTE);
    if (minutes > 0) await retry.tick();
    if ((await refundsOf(w)).every((r) => r.state === 'CANCELLED' || r.state.startsWith('REJECTED'))) return;
  }
  throw new Error(`환급이 끝나지 않았다: ${JSON.stringify(await refundsOf(w))}`);
}
const statesOf = async (w: Seeded, n: Nth) => (await refundsOf(w, n)).map((r) => r.state);
const ACCOUNT_AGAIN = 'REJECTED(REFUND_ACCOUNT_REQUIRED)';

describe('P-T79 ⑥ 굿즈 가상계좌 [core-svc·payment-svc·시뮬레이터 끝에서 끝까지]', () => {
  test.each(SHAPES)('P-T79 ⑥ 세부 4 [ASVS v5.0.0-2.3.4] %s: 첫 항목의 답만 끊긴 뒤 바로 값이 같은 둘째 항목을 취소해도 25,000원 두 번이 나가고 두 항목 모두 환급으로 끝난다', async (shape) => {
    const w = await paidOrder(shape);
    await drop(w, true);
    expect(await cancelOne(w, 0)).toBe('REFUND_PENDING');
    await cancelOne(w, 1);
    expect(await pgCancels(w)).toEqual([25_000, 25_000]);
    await settle(w);
    expect([await statesOf(w, 0), await statesOf(w, 1)]).toEqual([['CANCELLED'], ['CANCELLED']]);
    expect(await itemsOf(w)).toEqual(['REFUNDED 25000', 'REFUNDED 25000']);
    expect(await pgCancels(w)).toEqual([25_000, 25_000]);
    await agree(w);
  });

  test('P-T79 ⑥ 세부 5 계좌가 두 번 거절된 뒤 다시 넣으면 멱등키가 사슬 첫 행의 cancel-ID·-a1·-a2이고 25,000원 한 번이며, 환급 행의 ID는 시도마다 새것이다', async () => {
    const w = await paidOrder('토스 모양');
    await cancelOne(w, 0, BAD_ACCOUNT);
    await settle(w);
    const first = (await refundsOf(w))[0]!.id;
    await refill(w, first, BAD_ACCOUNT);
    await settle(w);
    expect(await statesOf(w, 0)).toEqual([ACCOUNT_AGAIN, ACCOUNT_AGAIN]);
    await refill(w, first);
    await settle(w);
    expect(await pgCancels(w)).toEqual([25_000]);
    expect(await paymentCancelsOf(w)).toEqual({ [`cancel-${first}`]: 'FAILED(REFUND_ACCOUNT_INVALID)', [`cancel-${first}-a1`]: 'FAILED(REFUND_ACCOUNT_INVALID)', [`cancel-${first}-a2`]: 'CANCELED' });
    const rows = await refundsOf(w);
    expect(rows.map((r) => r.state)).toEqual([ACCOUNT_AGAIN, ACCOUNT_AGAIN, 'CANCELLED']);
    expect(rows.map((r) => r.chain)).toEqual([null, rows[0]!.id, rows[1]!.id]);
    expect(await itemsOf(w)).toEqual(['REFUNDED 25000', 'READY 0']);
    await agree(w);
  });

  test.each(SHAPES)('P-T79 ⑥ 세부 6 %s: 결제사가 첫 시도를 늦게 처리한 뒤 같은 환급의 계좌를 다시 넣으면 새로 보내지 않고 25,000원 한 번으로 끝나며, 둘째 항목은 따로 나간다', async (shape) => {
    const w = await paidOrder(shape);
    await simCall('POST', '/sim/faults', { op: 'cancel', times: 1, orderId: w.orderId, kind: 'delay', ms: HELD_MS });
    expect(await cancelOne(w, 0)).toBe('REFUND_PENDING');
    await settle(w);
    expect(await statesOf(w, 0)).toEqual([ACCOUNT_AGAIN]);
    const first = (await refundsOf(w))[0]!.id;
    await processLate(w);

    await refill(w, first);
    await settle(w);
    expect(await pgCancels(w)).toEqual([25_000]);
    expect(await statesOf(w, 0)).toEqual([ACCOUNT_AGAIN, 'CANCELLED']);
    await agree(w);
    await cancelOne(w, 1);
    await settle(w);
    expect(await pgCancels(w)).toEqual([25_000, 25_000]);
    expect(await itemsOf(w)).toEqual(['REFUNDED 25000', 'REFUNDED 25000']);
    await agree(w);
  });

  test.each(SHAPES)('P-T79 ⑥ 세부 7 %s: 다시 넣은 계좌의 답이 끊긴 사이 둘째 항목을 취소하고 첫째를 다시 부르기로 끝내도 항목마다 25,000원 한 번이다', async (shape) => {
    const w = await paidOrder(shape);
    await drop(w, false);
    expect(await cancelOne(w, 0)).toBe('REFUND_PENDING');
    await settle(w);
    const first = (await refundsOf(w))[0]!.id;
    await drop(w, true);
    expect(await refill(w, first)).toBe('REFUND_PENDING');
    expect(await pgCancels(w)).toEqual([25_000]);
    await cancelOne(w, 1);
    expect(await pgCancels(w)).toEqual([25_000, 25_000]);
    await settle(w);
    expect(await pgCancels(w)).toEqual([25_000, 25_000]);
    expect([await statesOf(w, 0), await statesOf(w, 1)]).toEqual([[ACCOUNT_AGAIN, 'CANCELLED'], ['CANCELLED']]);
    expect(await paymentCancelsOf(w)).toMatchObject({ [`cancel-${first}`]: 'FAILED(SUPERSEDED)', [`cancel-${first}-a1`]: 'CANCELED' });
    expect(await itemsOf(w)).toEqual(['REFUNDED 25000', 'REFUNDED 25000']);
    await agree(w);
  });

  test.each(SHAPES)('P-T79 ⑥ 세부 8 %s: 첫 항목이 처리 전에 끊기고 바로 둘째를 취소하면 보내지 않고 둘 다 계좌 대기이며, 10분 뒤 두 환급의 계좌를 다시 넣으면 항목마다 25,000원 한 번이다', async (shape) => {
    const w = await paidOrder(shape);
    await drop(w, false);
    expect(await cancelOne(w, 0)).toBe('REFUND_PENDING');
    await cancelOne(w, 1);
    expect(await pgCancels(w)).toEqual([]);
    await settle(w);
    const [a] = await refundsOf(w, 0);
    const [b] = await refundsOf(w, 1);
    expect([a!.state, b!.state]).toEqual([ACCOUNT_AGAIN, ACCOUNT_AGAIN]);
    expect(await paymentCancelsOf(w)).toEqual({ [`cancel-${a!.id}`]: 'REQUESTED' });
    clock.advance(TEN_MINUTES);
    await refill(w, b!.id);
    await settle(w);
    expect(await pgCancels(w)).toEqual([25_000]);
    await refill(w, a!.id);
    await settle(w);
    expect(await pgCancels(w)).toEqual([25_000, 25_000]);
    expect(await paymentCancelsOf(w)).toEqual({ [`cancel-${a!.id}`]: 'FAILED(SUPERSEDED)', [`cancel-${b!.id}-a1`]: 'CANCELED', [`cancel-${a!.id}-a1`]: 'CANCELED' });
    expect(await itemsOf(w)).toEqual(['REFUNDED 25000', 'REFUNDED 25000']);
    await agree(w);
  });

  // 환급이 거절로 끝난 항목은 READY로 돌아가 계좌 다시 받기 말고 '새 취소'로도 다시 환급할 수 있다(ADR-0315). 새 취소 ID로 와도 같은 항목의 같은 돈이다.
  // 지금 코드는 앞 행의 반영으로 끝내 한 번만 나간다. 다른 ID를 다른 환급으로만 보면 한 항목에 두 번 나간다.
  test.each(SHAPES)('P-T79 ⑥ 세부 9 %s: 결제사가 첫 취소를 늦게 처리한 뒤 같은 항목을 새 취소로 다시 환급해도 그 항목에는 25,000원 한 번만 나간다', async (shape) => {
    const w = await paidOrder(shape);
    await simCall('POST', '/sim/faults', { op: 'cancel', times: 1, orderId: w.orderId, kind: 'delay', ms: HELD_MS });
    expect(await cancelOne(w, 0)).toBe('REFUND_PENDING');
    await settle(w);
    expect(await statesOf(w, 0)).toEqual([ACCOUNT_AGAIN]);
    await processLate(w);

    const first = (await refundsOf(w))[0]!.id;
    await cancelOne(w, 0);
    await settle(w);
    expect(await pgCancels(w)).toEqual([25_000]);
    expect(await itemsOf(w)).toEqual(['REFUNDED 25000', 'READY 0']);
    await agree(w);
    // 새 취소는 앞 환급에 이어져 첫 ID와 다음 시도 번호로 불렸다(payment §6 '같은 항목을 새로 취소할 때' ③)
    expect(await paymentCancelsOf(w)).toEqual({ [`cancel-${first}`]: 'CANCELED', [`cancel-${first}-a1`]: 'CANCELED' });
    expect((await refundsOf(w)).map((r) => r.chain)).toEqual([null, first]);
  });

  test.each(SHAPES)('P-T79 ⑥ 세부 10 %s: 첫 취소의 답을 잃고 다시 부르기 다섯 번의 조회가 모두 실패해 CS로 넘어간 항목을 새 취소로 다시 환급해도 25,000원 한 번만 나간다', async (shape) => {
    const w = await paidOrder(shape);
    await drop(w, true);
    await simCall('POST', '/sim/faults', { op: 'query', times: 5, orderId: w.orderId, kind: 'pg-error', applied: false });
    expect(await cancelOne(w, 0)).toBe('REFUND_PENDING');
    for (const minutes of [1, 5, 15, 60, 360]) {
      clock.advance(minutes * MINUTE);
      await retry.tick();
    }
    expect(await statesOf(w, 0)).toEqual(['REJECTED(RETRY_EXHAUSTED)']);
    expect(await pgCancels(w)).toEqual([25_000]);

    const first = (await refundsOf(w))[0]!.id;
    await cancelOne(w, 0);
    await settle(w);
    expect(await pgCancels(w)).toEqual([25_000]);
    expect(await itemsOf(w)).toEqual(['REFUNDED 25000', 'READY 0']);
    await agree(w);
    // 새 취소는 앞 환급에 이어져 첫 ID와 다음 시도 번호로 불렸다(payment §6 '같은 항목을 새로 취소할 때' ③)
    expect(await paymentCancelsOf(w)).toEqual({ [`cancel-${first}`]: 'CANCELED', [`cancel-${first}-a1`]: 'CANCELED' });
    expect((await refundsOf(w)).map((r) => r.chain)).toEqual([null, first]);
  });
});

const SEV2 = (kind: string) => alerts.filter((a) => a.severity === 'SEV2' && a.kind === kind);
/** 한 항목의 첫 취소가 결제사에 닿기 전에 끊기고, 다시 부르기가 '아직 반영 아님'을 보아 계좌 대기로 끝난다. 결과를 모른 적이 있는 환급이다. 첫 행의 ID를 준다 */
async function leaveUnknown(w: Seeded, picked: readonly Nth[]): Promise<string> {
  await drop(w, false);
  expect(await outcomeOf(cancelItems(w, picked))).toBe('REFUND_PENDING');
  await settle(w);
  const tip = (await refundsOf(w)).at(-1)!;
  expect(tip.state).toBe(ACCOUNT_AGAIN);
  return tip.id;
}
/** 409로 거절되고 아무것도 쓰지 않으며 payment-svc를 부르지 않는다 */
async function expectRefused(w: Seeded, run: () => Promise<string>): Promise<void> {
  const before = { 환급행: await refundsOf(w), 항목: await itemsOf(w), 결제사: await pgCancels(w), 호출: cancelCalls.length };
  const answer = await run();
  expect({ 답: answer, 환급행: await refundsOf(w), 항목: await itemsOf(w), 결제사: await pgCancels(w), 호출: cancelCalls.length }).toEqual({ 답: NOT_ALLOWED, ...before });
}
/** 이을 수 없는 까닭을 남긴 SEV2 한 줄. 주문 ID와 까닭만 싣는다 */
function expectUnresolved(w: Seeded, reason: string): void {
  const [line, ...more] = SEV2('merch-refund-unresolved');
  expect({ 줄수: more.length + (line === undefined ? 0 : 1), 주문: line?.orderId, 값: Object.values(line ?? {}) }).toEqual({ 줄수: 1, 주문: w.orderId, 값: expect.arrayContaining([reason]) });
  expect(JSON.stringify(line)).not.toContain(w.accountId);
  alerts.length = 0;
}
/** 그 취소 호출들의 ID와 시도 번호 */
const calledFrom = (n: number) => cancelCalls.slice(n).map((c) => [c.cancellationId, c.attempt]);

describe('P-T79 ⑧ 같은 항목을 새로 취소 [core-svc·payment-svc·시뮬레이터 끝에서 끝까지]', () => {
  test('P-T79 ⑧ 세부 1 [ASVS v5.0.0-2.3.4] 틀린 계좌로 취소하고 같은 항목을 새 취소로 환급한 뒤, 처음 환급의 계좌 다시 받기는 409이고 25,000원 한 번만 나간다', async () => {
    const w = await paidOrder('토스 모양');
    expect(await cancelOne(w, 0, BAD_ACCOUNT)).toBe('refund-account-required');
    const first = (await refundsOf(w))[0]!.id;
    await cancelOne(w, 0);
    await settle(w);
    expect(await pgCancels(w)).toEqual([25_000]);
    await expectRefused(w, () => refill(w, first));
    expect(await pgCancels(w)).toEqual([25_000]);
    expect(await itemsOf(w)).toEqual(['REFUNDED 25000', 'READY 0']);
    await agree(w);
  });

  test('P-T79 ⑧ 세부 1 새 취소가 결과를 모른 채 CS로 넘어가 항목이 READY로 돌아왔어도, 그보다 앞선 환급의 계좌 다시 받기는 409이고 같은 항목의 새 취소는 나중 환급에 이어져 25,000원 한 번이다', async () => {
    const w = await paidOrder('토스 모양');
    expect(await cancelOne(w, 0, BAD_ACCOUNT)).toBe('refund-account-required');
    const older = (await refundsOf(w))[0]!.id;
    await drop(w, true);
    expect(await cancelOne(w, 0)).toBe('REFUND_PENDING');
    pgReachable = false;
    await settle(w);
    pgReachable = true;
    const newer = (await refundsOf(w)).at(-1)!;
    expect([newer.state, await itemsOf(w), await pgCancels(w)]).toEqual(['REJECTED(RETRY_EXHAUSTED)', ['READY 0', 'READY 0'], [25_000]]);
    await expectRefused(w, () => refill(w, older));
    const n = cancelCalls.length;
    await cancelOne(w, 0);
    await settle(w);
    expect(calledFrom(n)[0]).toEqual([newer.id, 1]);
    expect(await pgCancels(w)).toEqual([25_000]);
    await agree(w);
  });

  test.each([
    { picked: [0, 1], single: 1 },
    { picked: [0, 1], single: 0 },
    { picked: [1, 0], single: 1 },
    { picked: [1, 0], single: 0 },
  ] as const)('P-T79 ⑧ 세부 1 항목 $picked 를 함께 취소해 계좌가 거절된 뒤 $single 번만 새로 취소해 결과를 모르면, 함께 취소한 환급의 계좌 다시 받기는 409이고 25,000원 한 번만 나간다', async ({ picked, single }) => {
    const w = await paidOrder('토스 모양', { count: 3 });
    expect(await outcomeOf(cancelItems(w, picked, BAD_ACCOUNT))).toBe('refund-account-required');
    const both = (await refundsOf(w))[0]!.id;
    await drop(w, true);
    expect(await cancelOne(w, single)).toBe('REFUND_PENDING');
    pgReachable = false;
    await settle(w);
    pgReachable = true;
    const alone = (await refundsOf(w)).at(-1)!;
    expect([alone.state, await itemsOf(w)]).toEqual(['REJECTED(RETRY_EXHAUSTED)', ['READY 0', 'READY 0', 'READY 0']]);
    await expectRefused(w, () => refill(w, both));
    expect(await pgCancels(w)).toEqual([25_000]);
    const n = cancelCalls.length;
    await cancelOne(w, single);
    await settle(w);
    expect(calledFrom(n)[0]).toEqual([alone.id, 1]);
    expect(await pgCancels(w)).toEqual([25_000]);
    await agree(w);
  });

  test('P-T79 ⑧ 세부 2 계좌만 잘못 적은 환급은 돈이 안 나간 것이 분명하므로, 묶음을 늘려 새로 취소하면 새 ID·시도 0으로 50,000원이 나간다', async () => {
    const w = await paidOrder('토스 모양');
    expect(await cancelOne(w, 0, BAD_ACCOUNT)).toBe('refund-account-required');
    const n = cancelCalls.length;
    await cancelBoth(w);
    await settle(w);
    const tip = (await refundsOf(w)).at(-1)!;
    expect(tip).toMatchObject({ state: 'CANCELLED', amount: 50_000, chain: null });
    expect(calledFrom(n)[0]).toEqual([tip.id, 0]);
    expect(await pgCancels(w)).toEqual([50_000]);
    expect(SEV2('merch-refund-unresolved')).toEqual([]);
    await agree(w);
  });

  test('P-T79 ⑧ 세부 2 계좌가 네 번 거절되면(처음 + 다시 받기 셋) 다시 받기는 409와 SEV2이고, 새 취소는 받아 25,000원이 한 번 나간다', async () => {
    const w = await paidOrder('토스 모양');
    expect(await cancelOne(w, 0, BAD_ACCOUNT)).toBe('refund-account-required');
    const first = (await refundsOf(w))[0]!.id;
    for (let n = 0; n < 3; n += 1) expect(await refill(w, first, BAD_ACCOUNT)).toBe('refund-account-required');
    expect(SEV2('merch-refund-account-attempts-exhausted')).toEqual([]);
    await expectRefused(w, () => refill(w, first));
    expect(SEV2('merch-refund-account-attempts-exhausted')).toEqual([expect.objectContaining({ orderId: w.orderId })]);
    const n = cancelCalls.length;
    await cancelOne(w, 0);
    await settle(w);
    const tip = (await refundsOf(w)).at(-1)!;
    expect(calledFrom(n)[0]).toEqual([tip.id, 0]);
    expect(await pgCancels(w)).toEqual([25_000]);
    await agree(w);
  });

  test('P-T79 ⑧ 세부 2 계좌가 거절된 뒤 다른 항목이 먼저 환급돼 배송비 3,000원이 붙어도 새 취소는 28,000원으로 나간다', async () => {
    const w = await paidOrder('토스 모양', { shippingFee: 3_000 });
    expect(await cancelOne(w, 0, BAD_ACCOUNT)).toBe('refund-account-required');
    await cancelOne(w, 1);
    await settle(w);
    await cancelOne(w, 0);
    await settle(w);
    expect(await pgCancels(w)).toEqual([25_000, 28_000]);
    await agree(w);
  });

  test('P-T79 ⑧ 세부 2 사슬의 끝은 바로 계좌 거절이어도 첫 행의 결과를 모른 적이 있으면 분명하지 않으므로, 새 취소는 새 사슬이 아니라 첫 ID의 시도 2로 이어진다', async () => {
    const w = await paidOrder('토스 모양');
    const first = await leaveUnknown(w, [0]);
    expect(await refill(w, first, BAD_ACCOUNT)).toBe('refund-account-required');
    const n = cancelCalls.length;
    await cancelOne(w, 0);
    await settle(w);
    expect(calledFrom(n)[0]).toEqual([first, 2]);
    expect(await pgCancels(w)).toEqual([25_000]);
    await agree(w);
  });

  test.each(SHAPES)('P-T79 ⑧ 세부 3 %s: 결과를 모른 항목과 일부만 겹치게 취소하면 409와 SEV2이고, 겹치지 않는 항목과 같은 묶음은 나가 항목마다 25,000원 한 번이다', async (shape) => {
    const w = await paidOrder(shape);
    const first = await leaveUnknown(w, [0]);
    await expectRefused(w, () => cancelBoth(w));
    expectUnresolved(w, 'overlap');
    clock.advance(TEN_MINUTES);
    await cancelOne(w, 1);
    await settle(w);
    expect(await pgCancels(w)).toEqual([25_000]);
    const n = cancelCalls.length;
    await cancelOne(w, 0);
    await settle(w);
    expect(calledFrom(n)[0]).toEqual([first, 1]);
    expect(await pgCancels(w)).toEqual([25_000, 25_000]);
    expect(await itemsOf(w)).toEqual(['REFUNDED 25000', 'REFUNDED 25000']);
    await agree(w);
  });

  test.each(SHAPES)('P-T79 ⑧ 세부 3 %s: 둘을 함께 취소한 결과를 모르면 하나만 새로 취소하는 것은 409와 SEV2이고, 같은 둘은 이어져 50,000원 한 번이다', async (shape) => {
    const w = await paidOrder(shape);
    const first = await leaveUnknown(w, [0, 1]);
    await expectRefused(w, () => cancelOne(w, 0));
    expectUnresolved(w, 'overlap');
    const n = cancelCalls.length;
    await cancelBoth(w);
    await settle(w);
    expect(calledFrom(n)[0]).toEqual([first, 1]);
    expect(await pgCancels(w)).toEqual([50_000]);
    await agree(w);
  });

  test.each(SHAPES)('P-T79 ⑧ 세부 4 %s: 항목마다 결과를 모르는 환급이 따로 있으면 둘을 함께 취소하는 것은 409와 SEV2이고, 하나씩은 각자의 첫 ID로 이어져 25,000원 두 번이다', async (shape) => {
    const w = await paidOrder(shape);
    const a = await leaveUnknown(w, [0]);
    clock.advance(TEN_MINUTES);
    const b = await leaveUnknown(w, [1]);
    await expectRefused(w, () => cancelBoth(w));
    expectUnresolved(w, 'two-chains');
    clock.advance(TEN_MINUTES);
    const n = cancelCalls.length;
    await cancelOne(w, 0);
    await settle(w);
    const m = cancelCalls.length;
    await cancelOne(w, 1);
    await settle(w);
    expect([calledFrom(n)[0], calledFrom(m)[0]]).toEqual([[a, 1], [b, 1]]);
    expect(await pgCancels(w)).toEqual([25_000, 25_000]);
    await agree(w);
  });

  test.each(SHAPES)('P-T79 ⑧ 세부 5 %s: 결과를 모른 항목의 금액이 배송비로 달라졌으면 새 취소는 409와 SEV2이고, 옛 환급의 계좌 다시 받기는 앞 금액 25,000원으로 나간다', async (shape) => {
    const w = await paidOrder(shape, { shippingFee: 3_000 });
    const first = await leaveUnknown(w, [0]);
    clock.advance(TEN_MINUTES);
    await cancelOne(w, 1);
    await settle(w);
    await expectRefused(w, () => cancelOne(w, 0));
    expectUnresolved(w, 'amount');
    await refill(w, first);
    await settle(w);
    expect(await pgCancels(w)).toEqual([25_000, 25_000]);
    await agree(w);
  });

  test('P-T79 ⑧ 세부 6 결과를 모른 적이 있는 환급의 계좌를 세 번 다시 받았으면, 네 번째 다시 받기와 새 취소는 모두 409이고 저마다 SEV2를 남긴다', async () => {
    const w = await paidOrder('토스 모양');
    const first = await leaveUnknown(w, [0]);
    for (let n = 0; n < 3; n += 1) expect(await refill(w, first, BAD_ACCOUNT)).toBe('refund-account-required');
    await expectRefused(w, () => refill(w, first));
    expect(SEV2('merch-refund-account-attempts-exhausted')).toEqual([expect.objectContaining({ orderId: w.orderId })]);
    alerts.length = 0;
    await expectRefused(w, () => cancelOne(w, 0));
    expectUnresolved(w, 'attempts');
    // 막힌 항목이 다른 항목의 환급을 막지 않는다
    clock.advance(TEN_MINUTES);
    await cancelOne(w, 1);
    await settle(w);
    expect(await pgCancels(w)).toEqual([25_000]);
    await agree(w);
  });

  test.each(SHAPES)('P-T79 ⑧ 세부 6 %s: 새 취소로만 이어도 시도 3까지 같은 첫 ID로 부르고, 그다음 새 취소는 409와 SEV2다', async (shape) => {
    const w = await paidOrder(shape);
    const first = await leaveUnknown(w, [0]);
    const n = cancelCalls.length;
    for (let round = 0; round < 3; round += 1) {
      await drop(w, false);
      expect(await cancelOne(w, 0)).toBe('REFUND_PENDING');
      await settle(w);
    }
    expect([...new Set(calledFrom(n).map(([id, attempt]) => `${id} ${attempt}`))]).toEqual([1, 2, 3].map((attempt) => `${first} ${attempt}`));
    alerts.length = 0;
    await expectRefused(w, () => cancelOne(w, 0));
    expectUnresolved(w, 'attempts');
    expect(await pgCancels(w)).toEqual([]);
  });

  describe('세부 7 동시', () => {
    /** 둘이 모두 올 때까지 기다리는 자리 */
    const together = () => {
      const both = door();
      let arrived = 0;
      return async () => {
        arrived += 1;
        if (arrived === 2) both.open();
        await both.gate;
      };
    };

    test.each(SHAPES.flatMap((shape) => [{ shape, unknown: false, what: '환급이 없던' }, { shape, unknown: true, what: '결과를 모른' }]))('P-T79 ⑧ 세부 7 ㉮ $shape: $what 항목을 동시에 두 번 새로 취소하면 한쪽은 409이고 25,000원 한 번이다', async ({ shape, unknown }) => {
      const w = await paidOrder(shape);
      if (unknown) await leaveUnknown(w, [0]);
      atReauth = together();
      const loserDone = door();
      beforeCancel = () => loserDone.gate;
      const runs = [cancelOne(w, 0), cancelOne(w, 0)];
      await Promise.race(runs);
      loserDone.open();
      const answers = await Promise.all(runs);
      await settle(w);
      expect(answers.filter((a) => a === NOT_ALLOWED)).toHaveLength(1);
      expect(await pgCancels(w)).toEqual([25_000]);
      await agree(w);
    });

    test.each(SHAPES)('P-T79 ⑧ 세부 7 ㉯ %s: 결과를 모른 항목의 새 취소와 옛 환급의 계좌 다시 받기가 동시에 오면 한쪽은 409이고 25,000원 한 번이며, 이긴 쪽은 첫 ID의 시도 1이다', async (shape) => {
      const w = await paidOrder(shape);
      const first = await leaveUnknown(w, [0]);
      const n = cancelCalls.length;
      atReauth = together();
      const loserDone = door();
      beforeCancel = () => loserDone.gate;
      const runs = [cancelOne(w, 0), refill(w, first)];
      await Promise.race(runs);
      loserDone.open();
      const answers = await Promise.all(runs);
      await settle(w);
      expect(answers.filter((a) => a === NOT_ALLOWED)).toHaveLength(1);
      expect(calledFrom(n)[0]).toEqual([first, 1]);
      expect(await pgCancels(w)).toEqual([25_000]);
      await agree(w);
    });

    /** 고른 항목의 첫 취소가 환급 행을 커밋하고 결제사에 보낸 뒤 core-svc가 답을 적기 전에 죽는다(행은 REQUESTED, 항목은 READY) */
    async function diesAfterSending(w: Seeded, processed: boolean, picked: readonly Nth[] = [0]): Promise<string> {
      if (processed) await drop(w, true);
      else await simCall('POST', '/sim/faults', { op: 'cancel', times: 1, orderId: w.orderId, kind: 'delay', ms: HELD_MS });
      const dead = door();
      const store = new Proxy(deps.store, {
        get(t, k) {
          const value: unknown = Reflect.get(t, k, t);
          if (typeof value !== 'function') return value;
          if (k !== 'refundResult') return value.bind(t) as unknown;
          return () => {
            dead.open();
            return new Promise<never>(() => undefined);
          };
        },
      });
      void cancelItems(w, picked, GOOD_ACCOUNT, new MerchCancel({ ...deps, store }));
      await dead.gate;
      expect([await statesOf(w, 0), await itemsOf(w)]).toEqual([['REQUESTED'], ['READY 0', 'READY 0']]);
      clock.advance(MINUTE);
      return (await refundsOf(w))[0]!.id;
    }

    test.each(SHAPES)('P-T79 ⑧ 세부 7 ㉰ %s: 새 취소가 끝나지 않은 환급을 읽은 바로 뒤 다시 부르기가 그것을 거절로 끝내도 새 취소는 409이고, 다시 취소하면 이어져 늦게 처리된 첫 시도와 합쳐 25,000원 한 번이다', async (shape) => {
      const w = await paidOrder(shape);
      const first = await diesAfterSending(w, false);
      const racing = cancelIntrudedAfterRead('merch_refund', async () => void (await retry.tick()));
      const answer = await outcomeOf(cancelItems(w, [0], GOOD_ACCOUNT, racing.cancel));
      expect({ 끼어듦: racing.state.intruded, 행: await statesOf(w, 0), 답: answer }).toEqual({ 끼어듦: true, 행: [ACCOUNT_AGAIN], 답: NOT_ALLOWED });
      await processLate(w);
      const n = cancelCalls.length;
      await cancelOne(w, 0);
      await settle(w);
      expect(calledFrom(n)[0]).toEqual([first, 1]);
      expect(await pgCancels(w)).toEqual([25_000]);
      await agree(w);
    });

    test.each(SHAPES.flatMap((shape) => [{ shape, method: '가상계좌' as const }, { shape, method: '카드' as const }]))('P-T79 ⑧ 세부 7 ㉱ $shape $method: 새 취소가 항목을 READY로 읽은 바로 뒤 다시 부르기가 앞 환급을 끝내면 새 취소는 부르지 않고 409이며, 25,000원 한 번이고 세 장부의 합이 같다', async ({ shape, method }) => {
      const w = await paidOrder(shape, { method });
      const first = await diesAfterSending(w, true);
      let called = -1;
      const racing = cancelIntrudedAfterRead('merch_order_item', async () => {
        await retry.tick();
        called = cancelCalls.length;
      });
      const answer = await outcomeOf(cancelItems(w, [0], GOOD_ACCOUNT, racing.cancel));
      const calledAgain = cancelCalls.length - called;
      expect(racing.state.intruded).toBe(true);
      await settle(w);
      expect(await pgCancels(w)).toEqual([25_000]);
      expect(await itemsOf(w)).toEqual(['REFUNDED 25000', 'READY 0']);
      await agree(w);
      // 막 끝난 환급을 만난 새 취소는 쓰지도 부르지도 않는다. 사람이 볼 일이 아니라 SEV2도 없다(계획 §5.3)
      expect({ 답: answer, 호출: calledAgain, 환급행: (await refundsOf(w)).map((r) => [r.id, r.state]), 경보: alerts }).toEqual({ 답: NOT_ALLOWED, 호출: 0, 환급행: [[first, 'CANCELLED']], 경보: [] });
      await expectRefused(w, () => cancelOne(w, 0));
      expect(alerts).toEqual([]);
      // 팬이 주문을 다시 읽으면 이미 환급된 항목으로 보인다
      const seen = await new MerchOrdersRead(deps).get(w.accountId, w.orderId);
      expect(seen.items.find((i) => i.itemId === w.items[0])).toMatchObject({ status: 'REFUNDED', cancellable: false });
      expect((await deps.store.findOrder(w.orderId))!.items.find((i) => i.itemId === w.items[0])!.refundedAmount).toBe(25_000);
    });

    // 만든 시각은 주문 행을 잠그기 전에 읽은 값이라, 실제로 나중에 만든 행이 시각으로는 앞설 수 있다(시험 리뷰 RV-01)
    test.each([
      { when: '먼저 온 취소가 재인증에서 늦어 만든 시각이 뒤집힘', laterByMs: 1_000, aheadMs: 0 },
      { when: '먼저 온 취소가 재인증에서 늦었고 만든 시각이 같음', laterByMs: 0, aheadMs: 0 },
      { when: '거절된 취소를 받은 파드의 시계가 1분 빠름', laterByMs: 0, aheadMs: MINUTE },
    ])('P-T79 ⑧ 세부 7 ㉲ [ASVS v5.0.0-2.3.4] $when: 계좌 거절로 끝난 환급 뒤에 만들어져 답을 잃은 취소를 다시 취소하면, 그 취소의 첫 ID·시도 1로 이어지고 25,000원 한 번이다', async ({ laterByMs, aheadMs }) => {
      const w = await paidOrder('토스 모양');
      const podClock = { now: () => clock.now() + aheadMs, monotonicMs: () => clock.monotonicMs() };
      const otherPod = new MerchCancel({ ...deps, clock: podClock });
      const arrived = door();
      const release = door();
      atReauth = async () => {
        atReauth = undefined;
        arrived.open();
        await release.gate;
      };
      const slow = cancelOne(w, 0);
      await arrived.gate;
      clock.advance(laterByMs);
      expect(await outcomeOf(cancelItems(w, [0], BAD_ACCOUNT, otherPod))).toBe('refund-account-required');
      await drop(w, true);
      release.open();
      expect(await slow).toBe('REFUND_PENDING');
      pgReachable = false;
      await settle(w);
      pgReachable = true;
      const [refused, lost] = await refundsOf(w);
      expect([refused!.state, lost!.state, await pgCancels(w)]).toEqual([ACCOUNT_AGAIN, 'REJECTED(RETRY_EXHAUSTED)', [25_000]]);
      const n = cancelCalls.length;
      await cancelOne(w, 0);
      await settle(w);
      expect(await pgCancels(w)).toEqual([25_000]);
      expect(calledFrom(n)[0]).toEqual([lost!.id, 1]);
      expect(await itemsOf(w)).toEqual(['REFUNDED 25000', 'READY 0']);
      await agree(w);
    });

    /** 그 주문을 미수령 대상으로 만든다(현장 수령 시간대가 열흘 전에 끝남) */
    async function nobodyCame(w: Seeded): Promise<void> {
      await core.pool.query('update pickup_slot set starts_at = $2, ends_at = $3 where id = (select pickup_slot_id from merch_order where id = $1)', [w.orderId, new Date(NOW - 11 * 86_400_000), new Date(NOW - 10 * 86_400_000)]);
      await core.pool.query('update merch_order o set event_id = (select s.event_id from pickup_slot s where s.id = o.pickup_slot_id) where o.id = $1', [w.orderId]);
    }
    const kindsOf = async (w: Seeded) => (await core.pool.query<{ kind: string; items: string[] }>('select kind, item_ids::text[] as items from merch_refund where order_id = $1 order by test_seq', [w.orderId])).rows.map((r) => [r.kind, r.items]);
    const METHODS = SHAPES.flatMap((shape) => [{ shape, method: '가상계좌' as const }, { shape, method: '카드' as const }]);

    test.each(METHODS)('P-T79 ⑧ 세부 12 ㉮ $shape $method: 미수령 자동 취소가 대상을 읽은 바로 뒤 다시 부르기가 구매자의 환급을 끝내면, 새 환급 행도 호출도 SEV2도 없고 50,000원 한 번이다', async ({ shape, method }) => {
      const w = await paidOrder(shape, { method });
      await nobodyCame(w);
      await diesAfterSending(w, true, [0, 1]);
      let called = -1;
      const store = new Proxy(deps.store, {
        get(t, k) {
          const value: unknown = Reflect.get(t, k, t);
          if (typeof value !== 'function') return value;
          if (k !== 'unclaimedCandidates') return value.bind(t) as unknown;
          return async (...args: unknown[]) => {
            const due = await (Reflect.apply(value, t, args) as Promise<unknown[]>);
            expect(due).toHaveLength(1);
            await retry.tick();
            await settle(w);
            called = cancelCalls.length;
            return due;
          };
        },
      });
      await new MerchUnclaimed({ ...deps, store }).run();
      expect({ 호출: cancelCalls.length - called, 환급행: await kindsOf(w), 상태: await statesOf(w, 0), 경보: alerts, 결제사: await pgCancels(w) }).toEqual({ 호출: 0, 환급행: [['USER_CANCEL', [...w.items]]], 상태: ['CANCELLED'], 경보: [], 결제사: [50_000] });
      await agree(w);
    });

    test.each(METHODS)('P-T79 ⑧ 세부 12 ㉯ [ASVS v5.0.0-2.3.4] $shape $method: 미수령 자동 취소가 끝나지 않은 환급을 읽은 바로 뒤 다시 부르기가 그것을 거절로 풀어도, 그 항목의 새 환급은 없고 SEV2도 없으며 결제사 취소는 한 번이다', async ({ shape, method }) => {
      const w = await paidOrder(shape, { method });
      await nobodyCame(w);
      const first = await diesAfterSending(w, true, [0, 1]);
      // 다시 부르기를 네 번 쓴 환급으로 둔다: 다음 한 번이 결제사에 닿지 못하면 RETRY_EXHAUSTED로 풀려 항목이 취소할 수 있는 READY로 남는다
      await core.pool.query('update merch_refund set attempts = 4 where id = $1', [first]);
      pgReachable = false;
      let called = -1;
      const racing = cancelIntrudedAfterRead('merch_refund', async () => {
        await retry.tick();
        pgReachable = true;
        called = cancelCalls.length;
      });
      await new MerchUnclaimed({ ...deps, store: racing.store }).run();
      expect({ 끼어듦: racing.state.intruded, 상태: await statesOf(w, 0) }).toEqual({ 끼어듦: true, 상태: ['REJECTED(RETRY_EXHAUSTED)'] });
      expect({ 호출: cancelCalls.length - called, 환급행: await kindsOf(w), 항목: await itemsOf(w), 결제사: await pgCancels(w), 경보: SEV2('merch-refund-unresolved') }).toEqual({ 호출: 0, 환급행: [['USER_CANCEL', [...w.items]]], 항목: ['READY 0', 'READY 0'], 결제사: [50_000], 경보: [] });
      // 다음에 돌 때는 결과를 모른 환급으로 보여 SEV2로 남고, 팬이 다시 취소하면 이어져 한 번으로 끝난다
      await new MerchUnclaimed(deps).run();
      expectUnresolved(w, 'unclaimed');
      await cancelBoth(w);
      await settle(w);
      expect(cancelCalls.at(-1)!.cancellationId).toBe(first);
      expect(await pgCancels(w)).toEqual([50_000]);
      await agree(w);
    });

    test.each(METHODS)('P-T79 ⑧ 세부 12 ㉰ $shape $method: 구매자 환급이 진행 중인 항목은 빼고 남은 항목만 미수령 환급에 넣으며 SEV2는 없다', async ({ shape, method }) => {
      const w = await paidOrder(shape, { method });
      await nobodyCame(w);
      await diesAfterSending(w, true);
      await new MerchUnclaimed(deps).run();
      expect(await kindsOf(w)).toEqual([['USER_CANCEL', [w.items[0]]], ['UNCLAIMED', [w.items[1]]]]);
      expect(SEV2('merch-refund-unresolved')).toEqual([]);
    });
  });

  // 시험 리뷰 RV-06. 이은 행만 남고 부르지 못한 환급은 계좌가 없어 payment-svc가 INVALID_ARGUMENT로 답한다. 이것은 업무 거절이 아니라 결과 모름이다
  test.each(SHAPES)('P-T79 ⑧ 세부 14 %s: 이은 환급 행을 커밋하고 부르기 직전에 멈춘 사이 결제사가 첫 시도를 늦게 처리해도, 다시 부르기 다섯 번은 첫 ID·시도 1로 가 SEV2 한 줄로 끝나고, 다시 취소하면 시도 2로 이어져 25,000원 한 번이다', async (shape) => {
    const w = await paidOrder(shape);
    await simCall('POST', '/sim/faults', { op: 'cancel', times: 1, orderId: w.orderId, kind: 'delay', ms: HELD_MS });
    expect(await cancelOne(w, 0)).toBe('REFUND_PENDING');
    await settle(w);
    const first = (await refundsOf(w))[0]!.id;
    expect(await statesOf(w, 0)).toEqual([ACCOUNT_AGAIN]);
    beforeCancel = async () => {
      beforeCancel = undefined;
      throw new Error('부르기 직전에 멈춤');
    };
    expect(await cancelOne(w, 0)).toBe('부르기 직전에 멈춤');
    await processLate(w);

    const n = cancelCalls.length;
    const seen: string[] = [];
    for (const minutes of LADDER) {
      clock.advance(minutes * MINUTE);
      await retry.tick();
      seen.push((await statesOf(w, 0)).at(-1)!);
    }
    expect(calledFrom(n)).toEqual(Array(5).fill([first, 1]));
    expect(seen.slice(0, 4).filter((s) => s.startsWith('REJECTED'))).toEqual([]);
    expect(seen.at(-1)).toBe('REJECTED(RETRY_EXHAUSTED)');
    expect(SEV2('merch-refund-retry-exhausted')).toHaveLength(1);

    const m = cancelCalls.length;
    await cancelOne(w, 0);
    await settle(w);
    expect(calledFrom(m)[0]).toEqual([first, 2]);
    expect(await pgCancels(w)).toEqual([25_000]);
    expect(await itemsOf(w)).toEqual(['REFUNDED 25000', 'READY 0']);
    await agree(w);
  });

  /** 첫 취소의 답을 잃고 다시 부르기 다섯 번 내내 결제사에 닿지 못한다 */
  async function exhaust(w: Seeded, applied: boolean): Promise<string> {
    await drop(w, applied);
    expect(await cancelOne(w, 0)).toBe('REFUND_PENDING');
    pgReachable = false;
    await settle(w);
    pgReachable = true;
    const rows = await refundsOf(w);
    expect(rows.map((r) => r.state)).toEqual(['REJECTED(RETRY_EXHAUSTED)']);
    alerts.length = 0;
    return rows[0]!.id;
  }

  test.each(SHAPES.flatMap((shape) => [{ shape, applied: true, what: '처리한 뒤 답만' }, { shape, applied: false, what: '처리하기 전에' }]))(
    'P-T79 ⑧ 세부 8 $shape 카드: 결제사가 첫 취소를 $what 끊기고 다시 부르기를 다 쓴 항목을 새로 취소하면, 같은 환급 행과 같은 취소 ID로 다시 불러 25,000원 한 번이다',
    async ({ shape, applied }) => {
      const w = await paidOrder(shape, { method: '카드' });
      const first = await exhaust(w, applied);
      const n = cancelCalls.length;
      const answer = await cancelItems(w, [0]);
      await settle(w);
      expect(await pgCancels(w)).toEqual([25_000]);
      expect(answer.cancellationId).toBe(first);
      expect(new Set(calledFrom(n).map(([id, attempt]) => `${id} ${attempt}`))).toEqual(new Set([`${first} 0`]));
      expect(new Set(pgPosts)).toEqual(new Set([`cancel-${first}`]));
      expect(await refundsOf(w)).toEqual([expect.objectContaining({ id: first, state: 'CANCELLED', amount: 25_000 })]);
      expect(await itemsOf(w)).toEqual(['REFUNDED 25000', 'READY 0']);
      await agree(w);
    },
  );

  test.each(SHAPES)('P-T79 ⑧ 세부 8 %s 카드: 다시 부르기를 다 쓴 항목을 다른 묶음으로 새로 취소하면 409와 SEV2이고, 되살린 환급이 또 다 쓰면 다시 되살릴 수 있다', async (shape) => {
    const w = await paidOrder(shape, { method: '카드' });
    const first = await exhaust(w, true);
    await expectRefused(w, () => cancelBoth(w));
    expectUnresolved(w, 'overlap');
    pgReachable = false;
    expect(await cancelOne(w, 0)).toBe('REFUND_PENDING');
    // 되살린 환급은 항목 자리도 다시 쥔다
    expect((await core.pool.query<{ open: boolean }>('select resolved_at is null as open from merch_refund_item where refund_id = $1', [first])).rows).toEqual([{ open: true }]);
    await settle(w);
    expect(SEV2('merch-refund-retry-exhausted')).toHaveLength(1);
    expect(await statesOf(w, 0)).toEqual(['REJECTED(RETRY_EXHAUSTED)']);
    pgReachable = true;
    await cancelOne(w, 0);
    await settle(w);
    expect((await refundsOf(w)).map((r) => [r.id, r.state])).toEqual([[first, 'CANCELLED']]);
    expect(await pgCancels(w)).toEqual([25_000]);
    await agree(w);
  });

  test('P-T79 ⑧ 세부 8 카드: 다 쓴 환급 뒤 다른 항목이 먼저 환급돼 잔액으로 가를 수 없으면, 새 취소는 더 보내지 않고 다시 부르기를 다 쓴 뒤 SEV2로 사람에게 간다', async () => {
    const w = await paidOrder('토스 모양', { method: '카드' });
    await exhaust(w, true);
    await cancelOne(w, 1);
    await settle(w);
    expect(await pgCancels(w)).toEqual([25_000, 25_000]);
    await cancelOne(w, 0);
    await settle(w);
    expect(await pgCancels(w)).toEqual([25_000, 25_000]);
    expect(await statesOf(w, 0)).toEqual(['REJECTED(RETRY_EXHAUSTED)']);
    expect(SEV2('merch-refund-retry-exhausted')).toHaveLength(1);
  });

  test.each(SHAPES)('P-T79 ⑧ 세부 9 %s 카드: 결제사가 업무 거절한 항목의 새 취소는 새 ID·시도 0으로 나가고, 정상 취소는 결제사 취소 한 번·조회 0번이다', async (shape) => {
    const w = await paidOrder(shape, { method: '카드' });
    await simCall('POST', '/sim/faults', { op: 'cancel', times: 1, orderId: w.orderId, kind: 'decline', code: 'NOT_CANCELABLE_PAYMENT' });
    await cancelOne(w, 0);
    await settle(w);
    const first = (await refundsOf(w))[0]!;
    expect(first.state).toBe('REJECTED(PG_REJECTED)');
    const n = cancelCalls.length;
    await cancelOne(w, 0);
    await settle(w);
    const tip = (await refundsOf(w)).at(-1)!;
    expect(tip.id).not.toBe(first.id);
    expect(calledFrom(n)[0]).toEqual([tip.id, 0]);
    expect({ 결제사: await pgCancels(w), 요청: pgPosts, 조회: pgGets }).toEqual({ 결제사: [25_000], 요청: [`cancel-${first.id}`, `cancel-${tip.id}`], 조회: 0 });
    await agree(w);
  });

  // 배포 차례(ADR-0474 결정 8·9): payment-svc가 distinct_refund를 모르면 지금 규칙(앞 행의 반영이면 ID와 상관없이 끝냄)이다. 새 core-svc와 함께 있어도 한 항목에 두 번 나가지 않는다
  test.each(SHAPES)('P-T79 ⑧ 세부 13 %s: distinct_refund를 모르는 payment-svc와 함께여도, 늦게 처리된 첫 취소 뒤의 새 취소와 계좌 다시 받기, 옛 환급의 다시 받기는 25,000원 한 번이다', async (shape) => {
    withoutDistinctRefund = true;
    for (const again of ['새 취소', '계좌 다시 받기'] as const) {
      const w = await paidOrder(shape);
      await simCall('POST', '/sim/faults', { op: 'cancel', times: 1, orderId: w.orderId, kind: 'delay', ms: HELD_MS });
      expect(await cancelOne(w, 0), again).toBe('REFUND_PENDING');
      await settle(w);
      const first = (await refundsOf(w))[0]!.id;
      await processLate(w);
      late = door();
      await (again === '새 취소' ? cancelOne(w, 0) : refill(w, first));
      await settle(w);
      await expectRefused(w, () => refill(w, first));
      expect(await pgCancels(w), again).toEqual([25_000]);
      await agree(w);
    }
  });

  test.each(SHAPES)('P-T79 ⑧ 세부 13 %s 카드: distinct_refund를 모르는 payment-svc와 함께여도 다시 부르기를 다 쓴 항목의 새 취소는 25,000원 한 번이다', async (shape) => {
    withoutDistinctRefund = true;
    const w = await paidOrder(shape, { method: '카드' });
    await exhaust(w, true);
    await cancelOne(w, 0);
    await settle(w);
    expect(await pgCancels(w)).toEqual([25_000]);
    await agree(w);
  });
});

// 코드 리뷰 IR-02. 닫은 첫 시도를 맞추기로 끝낸 답을 잃으면 새 시도의 행은 없다. 다시 부르기에는 계좌가 없어, 끝난 환급인지 먼저 보지 않으면 다섯 번 모두 실패하고 항목이 READY로 돌아간다
describe('P-T79 ⑨ 굿즈의 닫은 첫 취소가 늦게 처리됨 [core-svc·payment-svc·시뮬레이터 끝에서 끝까지]', () => {
  test.each(SHAPES)('P-T79 ⑨ 세부 11 ㉰ %s: 늦게 나간 첫 환급에 계좌를 다시 넣고 그 답을 잃어도, 다시 부르기 한 번에 환급과 항목이 끝나고 SEV2 없이 결제사는 항목마다 한 번이다', async (shape) => {
    const w = await paidOrder(shape);
    await simCall('POST', '/sim/faults', { op: 'cancel', times: 1, orderId: w.orderId, kind: 'delay', ms: HELD_MS });
    expect(await cancelOne(w, 0)).toBe('REFUND_PENDING');
    await settle(w);
    const first = (await refundsOf(w, 0))[0]!.id;
    clock.advance(10 * MINUTE);
    await cancelOne(w, 1);
    await settle(w);
    expect([await statesOf(w, 0), await statesOf(w, 1), (await paymentCancelsOf(w))[`cancel-${first}`]]).toEqual([[ACCOUNT_AGAIN], ['CANCELLED'], 'FAILED(SUPERSEDED)']);
    await vi.waitFor(() => expect(serving.count).toBe(0), { timeout: 10_000 });
    late.open();
    await vi.waitFor(async () => expect(await pgCancels(w)).toEqual([25_000, 25_000]), { timeout: 10_000 });

    const lossy: MerchPayments = {
      ...deps.payments,
      cancel: async (c) => {
        await deps.payments.cancel(c);
        return 'UNKNOWN';
      },
    };
    const losing = new MerchRefundAccount({ ...deps, payments: lossy });
    const again = await losing.run({ accountId: w.accountId, sessionId: 'session', orderId: w.orderId, cancellationId: first, account: GOOD_ACCOUNT, reauthToken: 'good', idempotencyKey: randomUUID() });
    expect(again.status).toBe('REFUND_PENDING');
    expect(await paymentCancelsOf(w)).toMatchObject({ [`cancel-${first}`]: 'CANCELED' });

    const [calls, posts] = [cancelCalls.length, pgPosts.length];
    clock.advance(MINUTE);
    await retry.tick();
    expect(cancelCalls.slice(calls)).toEqual([{ orderPayment: w.paymentId, cancellationId: first, attempt: 1, account: false }]);
    expect(await statesOf(w, 0)).toEqual([ACCOUNT_AGAIN, 'CANCELLED']);
    expect(await itemsOf(w)).toEqual(['REFUNDED 25000', 'REFUNDED 25000']);
    expect([pgPosts.length - posts, await pgCancels(w), alerts]).toEqual([0, [25_000, 25_000], []]);
    await agree(w);
  });
});
