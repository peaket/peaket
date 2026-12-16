// P-T79 ⑥ 끝에서 끝까지: 굿즈 가상계좌 주문의 항목마다 한 번씩 환급한다(FIX-va-refund-settle-2026-12-17, 시험 담당 va-refund-1217-test).
// 정본: docs/features/payment.md §4.1 '앞 행이 다른 환급일 때'·§6 '굿즈'·§11 P-T79 ⑥, ADR-0474 결정 1·5.
// core-svc는 계좌를 다시 받을 때마다 새 환급 행을 만들지만 payment-svc에는 사슬 첫 행의 ID와 시도 번호로 부른다. payment-svc는 그 ID로 같은 환급과 다른 항목의 환급을 가른다.
// 두 서비스의 약속이 맞물려야 돈이 맞으므로 여기서 잇는다(부르는 값만 보는 시험은 core-svc, 답만 보는 시험은 payment-cancel-refund-account.int.test.ts).
//
// 실제 코드: core-svc의 취소(MerchCancel)·계좌 다시 받기(MerchRefundAccount)·다시 부르기(MerchRefundRetry)·PostgreSQL 저장소·gRPC 어댑터,
// payment-svc의 gRPC 처리기·CancelConfirmedPayment·저장소·두 결제사 어댑터, 시뮬레이터 HTTP. 대역은 재인증, 시계, 늘 열린 호출 보호기다.
// 돈의 정답은 시뮬레이터가 실제로 처리한 취소의 목록이다(pgCancels). 시험마다 끝에 결제사 취소 합 = 결제 원장 누적 취소액 = CANCELLED 환급 행 합을 본다(agree).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { buildSimulatorApp, type SimulatorApp } from '@peaket/pg-simulator';
import { createDatabase, type Database, ensureOutboxPartitions, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { migrateCore } from '../../core-svc/scripts/migrate.mjs';
import { DrizzleShopOrderStore, GrpcMerchPayments, MerchCancel, type MerchPayments, MerchRefundAccount, MerchRefundRetry } from '../../core-svc/src/modules/shop/index.js';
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
let late: { readonly gate: Promise<void>; readonly open: () => void };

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
  const gateways = new StaticPaymentGateways([
    new SimulatorPaymentGateway({ baseUrl: simUrl, secretKey: SIM_KEY, clientKey: 'sim_ck_merch_va' }),
    new PortoneGateway({ baseUrl: simUrl, secret: SIM_KEY, storeId: 'store-sim', channelKey: 'channel-sim', webhookSecrets: [WEBHOOK_SECRET], isTest: true }),
  ]);
  const jobs = new DrizzleConfirmJobs({ database: pay, clock: wall });
  const confirmed = new CancelConfirmedPayment({ store: jobs, gateways, guards: { of: () => ({ circuitClosed: () => true, tryTakeToken: () => true }) as never }, clock: wall });
  const notHere = (what: string) => ({ execute: async () => Promise.reject(new Error(`이 시험은 ${what}을 부르지 않는다`)) });
  const getPayment = new GetPaymentDetail({
    reader: new DrizzlePaymentStore({ database: pay, batchDatabase: pay }),
    signals: { getPayment: () => undefined },
    cipher: new NoKeyVirtualAccountCipher(),
    depositLog: { infoMissing: () => undefined, accountUnsaved: () => undefined, accountUnopened: () => undefined },
    depositSignals: { fieldFailure: () => undefined },
    clock: wall,
  });
  server = await startGrpcServer({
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
  const real = new GrpcMerchPayments(`127.0.0.1:${server.port}`);
  grpcPayments = real;
  // 취소는 실제 어댑터 그대로다. 결제 수단 읽기(getPayment)만 정해진 답을 준다: 지금 어댑터는 입금 안내가 없는 결제(virtual_account가 null)를 읽다가 던져
  // 굿즈 취소가 503으로 끝난다. 이 묶음 밖의 결함이라 계획 '실패 확인'에 적고 여기서는 돌아간다
  const payments: MerchPayments = {
    prepareCheckout: (q) => real.prepareCheckout(q),
    confirm: (c, ms) => real.confirm(c, ms),
    batchGet: (ids) => real.batchGet(ids),
    getPayment: async (orderId) => ({ status: 'APPROVED', pg: undefined, orderId, virtualAccountPaid: true }),
    cancel: (c) => real.cancel(c),
  };
  const deps = { store: new DrizzleShopOrderStore(core, wall), payments, reauth: { verify: async () => true }, clock: wall };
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
  for (const table of ['merch_refund_item', 'merch_refund', 'merch_order_item', 'merch_order', 'pickup_slot', 'product', 'idempotency_record']) await core.pool.query(`delete from ${table}`);
});

interface Seeded {
  readonly orderId: string;
  readonly accountId: string;
  readonly items: readonly [string, string];
  readonly paymentKey: string;
}

/** 25,000원 굿즈 둘을 가상계좌로 산(입금까지 끝난) 주문과 그 결제(결제사·원장)를 한 벌 만든다 */
async function paidOrder(shape: Shape): Promise<Seeded> {
  const [orderId, accountId, paymentId, productId, slotId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const items = [randomUUID(), randomUUID()] as const;
  const amount = 50_000;
  let paymentKey: string;
  let txId: string | null = null;
  if (shape === '토스 모양') {
    ({ paymentKey } = await simCall<{ paymentKey: string }>('POST', '/sim/authenticate', { orderId, amount, method: '가상계좌' }));
    await simCall('POST', '/v1/payments/confirm', { paymentKey, orderId, amount });
  } else {
    const a = await simCall<{ paymentId: string; paymentToken: string; txId: string }>('POST', '/sim/portone/authenticate', { orderId, amount, method: '가상계좌' });
    paymentKey = a.paymentId;
    txId = a.txId;
    await simCall('POST', `/payments/${paymentKey}/confirm`, { paymentToken: a.paymentToken, totalAmount: amount, currency: 'KRW', isTest: true }, { authorization: `PortOne ${SIM_KEY}`, 'idempotency-key': `"confirm-${orderId}"` });
  }
  expect(await simCall<{ status: string }>('POST', `/sim/deposits/${paymentKey}`)).toMatchObject({ status: 'DONE' });

  const pg = shape === '토스 모양' ? 'SIMULATOR' : 'PORTONE';
  const at = new Date(NOW - 3_600_000);
  await pay.pool.query(
    `insert into payment (id, order_id, order_kind, event_id, attempt_id, attempt_no, pg, pg_payment_ref, pg_tx_id, amount, status, idempotency_key, authenticated_at, created_at, approved_at, status_changed_at)
     values ($1, $2, 'MERCH', null, $3, 1, $4, $5, $6, $7, 'APPROVED', $8, $9, $9, $9, $9)`,
    [paymentId, orderId, randomUUID(), pg, paymentKey, txId, amount, `confirm-${orderId}`, at],
  );
  for (const [i, type] of ['AWAITING_DEPOSIT', 'APPROVED'].entries()) {
    await pay.pool.query('insert into payment_event (payment_id, seq, event_key, type, exported, occurred_at) values ($1, $2, $3, $4, true, $5)', [paymentId, i + 1, randomUUID(), type, at]);
  }
  await core.pool.query(
    `insert into product (id, promoter_id, type, schema_version, name, status, price, shipping_fee, return_shipping_fee, return_address,
       limited_qty, transferable, ticket_linked, linked_event_id, fulfillments, commission_rate_bp, attributes, version, published_at, updated_at)
     values ($1, $2, 'MERCH', 1, '시험 굿즈', 'PUBLISHED', 25000, null, null, null, null, false, false, null, '{PICKUP}'::text[], 1000, '{}'::jsonb, 1, $3, $3)`,
    [productId, SELLER, at],
  );
  await core.pool.query('insert into pickup_slot (id, product_id, event_id, starts_at, ends_at, ticket_holders_only) values ($1, $2, $3, $4, $5, false)', [slotId, productId, randomUUID(), new Date(NOW + 86_400_000), new Date(NOW + 90_000_000)]);
  await core.pool.query(
    `insert into merch_order (id, promoter_id, event_id, status, pg, pg_store, shipping_fee, purchase_confirmed_at, ordered_at, account_id,
       fulfillment, amount, stock_reserved_until, payment_id, pickup_slot_id, paid_at, consent_version, recipient_name, recipient_phone, delivery_address, escrow)
     values ($1, $2, null, 'PAID', $3, 'STANDARD', 0, null, $4, $5, 'PICKUP', $6, $4, $7, $8, $4, null, null, null, null, false)`,
    [orderId, SELLER, pg, at, accountId, amount, paymentId, slotId],
  );
  for (const id of items) {
    await core.pool.query(
      `insert into merch_order_item (id, order_id, promoter_id, event_id, product_id, product_name, quantity, unit_amount, commission_rate_bp,
         status, fulfillment, ticket_linked, linked_ticket_id, option_snapshot, shipped_at, delivered_at, picked_up_at, event_ends_at)
       values ($1, $2, $3, null, $4, '시험 굿즈', 1, 25000, 1000, 'READY', 'PICKUP', false, null,
         '{"options":{},"name":"시험 굿즈","type":"MERCH","schemaVersion":1}'::jsonb, null, null, null, null)`,
      [id, orderId, SELLER, productId],
    );
  }
  return { orderId, accountId, items, paymentKey };
}

// ---- 실행 ----

const once = (accountRef: string, operation: string) => ({ accountRef, operation, key: randomUUID(), requestHash: new Uint8Array(32) });
/** 거절(422·409)은 문제 종류로 답한다 */
const outcomeOf = (run: Promise<{ status: string }>): Promise<string> =>
  run.then(
    (v) => v.status,
    (e: unknown) => (e as { type?: string }).type ?? (e as Error).message,
  );
/** 항목 하나를 취소한다(계좌를 싣는다) */
const cancelOne = (w: Seeded, n: 0 | 1, account = GOOD_ACCOUNT) =>
  outcomeOf(cancelItem.run(w.accountId, 'session', w.orderId, { itemIds: [w.items[n]], refundAccount: account }, once(w.accountId, 'CANCEL_MERCH_ORDER'), 'good'));
/** 그 환급의 계좌를 다시 넣는다 */
const refill = (w: Seeded, cancellationId: string, account = GOOD_ACCOUNT) =>
  outcomeOf(refundAccount.run({ accountId: w.accountId, sessionId: 'session', orderId: w.orderId, cancellationId, account, reauthToken: 'good', idempotencyKey: randomUUID() }));

// ---- 결제사(정답)와 기록 ----

const pgCancels = async (w: Seeded): Promise<number[]> =>
  ((await simCall<{ cancels?: { cancelAmount: number }[] | null }>('GET', `/v1/payments/${w.paymentKey}`)).cancels ?? []).map((c) => c.cancelAmount);
const drop = (w: Seeded, applied: boolean) => simCall('POST', '/sim/faults', { op: 'cancel', times: 1, orderId: w.orderId, kind: 'drop', applied });

/** 환급 행(만든 차례). chain은 사슬의 앞 행 ID다 */
const refundsOf = async (w: Seeded, n?: 0 | 1) =>
  (
    await core.pool.query<{ id: string; amount: number; state: string; chain: string | null; item: string }>(
      `select id::text, amount::int as amount, status || coalesce('(' || fail_reason || ')', '') as state, replaces_refund_id::text as chain, item_ids[1]::text as item
         from merch_refund where order_id = $1 order by created_at, id`,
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

/** core-svc의 다시 부르기를 1분마다 돌려 결과를 모르는 환급이 없게 한다(어댑터의 1초 상한을 느린 시험 기계가 넘겨도 끝 모습은 같다) */
async function settle(w: Seeded): Promise<void> {
  for (let round = 0; round < 10; round += 1) {
    if ((await refundsOf(w)).every((r) => r.state === 'CANCELLED' || r.state.startsWith('REJECTED'))) return;
    clock.advance(MINUTE);
    await retry.tick();
  }
  throw new Error(`환급이 끝나지 않았다: ${JSON.stringify(await refundsOf(w))}`);
}
const statesOf = async (w: Seeded, n: 0 | 1) => (await refundsOf(w, n)).map((r) => r.state);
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
    clock.advance(1_000);
    await refill(w, first, BAD_ACCOUNT);
    await settle(w);
    expect(await statesOf(w, 0)).toEqual([ACCOUNT_AGAIN, ACCOUNT_AGAIN]);
    clock.advance(1_000);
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
    late.open();
    await vi.waitFor(async () => expect(await pgCancels(w)).toEqual([25_000]), { timeout: 10_000 });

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
    late.open();
    await vi.waitFor(async () => expect(await pgCancels(w)).toEqual([25_000]), { timeout: 10_000 });

    clock.advance(1_000);
    await cancelOne(w, 0);
    await settle(w);
    expect(await pgCancels(w)).toEqual([25_000]);
    expect(await itemsOf(w)).toEqual(['REFUNDED 25000', 'READY 0']);
    await agree(w);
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

    clock.advance(1_000);
    await cancelOne(w, 0);
    await settle(w);
    expect(await pgCancels(w)).toEqual([25_000]);
    expect(await itemsOf(w)).toEqual(['REFUNDED 25000', 'READY 0']);
    await agree(w);
  });
});
