// 운영 결제 도구의 서비스 사이 왕복(ADR-0477·0690, P-T80·BX-T16): ops-svc의 HTTP 클라이언트 → 실제 payment-svc·purchase-svc·core-svc의 내부 경로 처리기.
// 판정 규칙은 각 서비스의 시험이 본다. 여기서는 주소·머리·본문·답의 모양이 양쪽에서 같은지와, 거절이 이름표를 그대로 가지고 돌아오는지를 본다.
// payment-svc는 실제 PostgreSQL과 흉내 결제사를 쓰고, purchase-svc·core-svc는 자기 앱 모듈에 메모리 저장소를 잇는다.
import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { createDatabase, createService, type Database, ensureOutboxPartitions, fakeClock, INTERNAL_TOKEN, InternalTokenGuard, MemoryDpopReplayStore } from '@peaket/platform';
import { buildSimulatorApp, type SimulatorApp } from '@peaket/pg-simulator';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { HttpPaymentToolsClient, HttpRefundOpsClient } from '../src/modules/approvals/adapters/http-payment-tools.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
// payment-svc·purchase-svc·core-svc 원본(의존 선언 밖 상대 경로, CLAUDE.md '큰 그림' 끝)
import { migratePayment } from '../../payment-svc/scripts/migrate.mjs';
import { DrizzlePaymentToolsStore, InternalPaymentToolsController, PAYMENT_TOOLS, PaymentTools, SimulatorOnsiteGateway } from '../../payment-svc/src/modules/payment/server.js';
import { AppModule as PurchaseAppModule } from '../../purchase-svc/src/app.module.js';
import { MemoryPurchaseSessions } from '../../purchase-svc/src/modules/inventory/index.js';
import { MemoryRefundOpsStore, WeekendBusinessCalendar } from '../../purchase-svc/src/modules/refund/index.js';
import { boxOfficeWorld, SELLER } from '../../purchase-svc/test/box-office-world.js';
import { Devices, Sessions } from '../../purchase-svc/test/scanner-http.js';
import { AppModule as CoreAppModule } from '../../core-svc/src/app.module.js';
import { MemoryHeldTickets, MemoryMerchPayments, MemoryMerchStock, MemoryProductStore, MemoryShopOrderStore } from '../../core-svc/src/modules/shop/index.js';

type Service = Awaited<ReturnType<typeof createService>>;

const NOW = Date.parse('2026-12-31T01:00:00.000Z');
const HOUR = 3_600_000;
const TOKEN = 'payment-tools-wire-internal-token';
const AMOUNT = 50_000;
const REFUND = 8_000;
const REQUESTER = randomUUID();
const APPROVER = randomUUID();
/** 세 서비스를 한 프로세스에서 함께 듣게 빈 포트를 고른다 */
const ENV = { PEAKET_ENV: 'ci', PORT: '0', PEAKET_MANAGEMENT_PORT: '0', PEAKET_INTERNAL_TOKEN: TOKEN };
const simKey = `sim_sk_${randomBytes(16).toString('hex')}`;

let pg: PostgresContainer;
let database: Database;
let simulator: SimulatorApp;
let simulatorUrl: string;
const services: Service[] = [];
let paymentUrl: string;
let purchaseUrl: string;
let coreUrl: string;
const world = boxOfficeWorld();
const ticketRefunds = new MemoryRefundOpsStore();
const products = new MemoryProductStore();
const shopOrders = new MemoryShopOrderStore(products);
/** ops-svc가 답하는 승인 사실의 대역. 승인 하나를 실행하는 중이다 */
const approvals = new Map<string, Awaited<ReturnType<NonNullable<ConstructorParameters<typeof PaymentTools>[0]['approvalVerifier']>['verify']>>>();

const problem = (name: string, status: number) => ({ type: `https://peaket.example/problems/${name}`, status });

const listen = async (service: Service): Promise<string> => {
  services.push(service);
  const { port } = await service.listen('127.0.0.1');
  return `http://127.0.0.1:${port}`;
};

const simulate = async (path: string, body: object, headers: Record<string, string> = {}) => {
  const r = await fetch(`${simulatorUrl}${path}`, { method: 'POST', headers: { authorization: `Basic ${Buffer.from(`${simKey}:`).toString('base64')}`, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  expect(r.ok, await r.text()).toBe(true);
};

async function startPayment(): Promise<string> {
  const clock = fakeClock({ now: NOW });
  const gateway = new SimulatorOnsiteGateway('TOSS', { baseUrl: simulatorUrl, secretKey: simKey });
  const guard = { circuitClosed: () => true, admitsQuery: () => true, run: <T>(action: () => Promise<T>) => action() };
  const tools = new PaymentTools({
    store: new DrizzlePaymentToolsStore({ database }),
    gateways: { of: () => gateway },
    guards: { of: () => guard as never }, // type-escape: 결제사 호출 보호기는 이 시험의 대상이 아니다. 늘 여는 대역 P-T80
    clock,
    approvalVerifier: { verify: async (approvalId) => approvals.get(approvalId) },
  });
  @Module({ controllers: [InternalPaymentToolsController], providers: [{ provide: INTERNAL_TOKEN, useValue: TOKEN }, InternalTokenGuard, { provide: PAYMENT_TOOLS, useValue: tools }] })
  class PaymentToolsRoot {}
  return listen(await createService({ name: 'payment-svc', module: PaymentToolsRoot, env: ENV, clock, logDestination: quiet() }));
}

async function startPurchase(): Promise<string> {
  const sessions = new MemoryPurchaseSessions();
  const refund = {
    orders: { findByTicket: async () => undefined, findCancellation: async () => undefined },
    writes: { create: async () => ({ status: 'CREATED' as const }), updateStatus: async () => true, scheduleRefundRetry: async () => true, markRefundFailed: async () => true, dueRefunds: async () => [] },
    tickets: { cancel: async () => 'REFUND_NOW' as const },
    payments: { cancel: async () => 'CANCELLED' as const },
    calendar: new WeekendBusinessCalendar(),
    refundOpsStore: ticketRefunds,
  };
  return listen(
    await createService({
      name: 'purchase-svc',
      module: PurchaseAppModule.register({ memory: true, sessions, boxOffice: world, refund }),
      purchaseSessions: sessions,
      env: ENV,
      clock: world.clock,
      logDestination: quiet(),
      adminAuthz: new FakeIdentity(),
      scanner: { devices: new Devices(), sessions: new Sessions(), replay: new MemoryDpopReplayStore(world.clock) },
    }),
  );
}

async function startCore(): Promise<string> {
  const clock = fakeClock({ now: NOW });
  const shop = { store: products, orders: shopOrders, stock: new MemoryMerchStock(), payments: new MemoryMerchPayments(() => NOW), held: new MemoryHeldTickets(), consentVersion: '2026-12-18' };
  return listen(await createService({ name: 'core-svc', module: CoreAppModule.register({ memory: true, shop }), env: ENV, clock, logDestination: quiet(), adminAuthz: new FakeIdentity() }));
}

beforeAll(async () => {
  // 세 서비스의 내부 경로 가드는 모듈을 만들 때 이 값을 읽는다
  vi.stubEnv('PEAKET_INTERNAL_TOKEN', TOKEN);
  pg = await startPostgres();
  await migratePayment(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'payment-tools-wire', max: 4 });
  await ensureOutboxPartitions(database, fakeClock({ now: NOW }));
  simulator = buildSimulatorApp({ secretKey: simKey, clock: { now: () => NOW }, confirmLatency: { kind: 'none' } });
  simulatorUrl = await simulator.listen({ host: '127.0.0.1', port: 0 });
  paymentUrl = await startPayment();
  purchaseUrl = await startPurchase();
  coreUrl = await startCore();
}, 300_000);

afterAll(async () => {
  for (const service of services) await service.close();
  await simulator?.close();
  await database?.close();
  pg?.stop();
  vi.unstubAllEnvs();
});

/** 결제사가 승인한 결제와, 답을 받지 못해 REQUESTED로 남은 취소 */
async function paidWithLostCancel() {
  const [orderId, paymentId, cancellationId] = [randomUUID(), randomUUID(), randomUUID()];
  const paymentRef = `onsite_${orderId}`;
  await new SimulatorOnsiteGateway('TOSS', { baseUrl: simulatorUrl, secretKey: simKey }).requestPayment({ paymentRef, orderId, amount: AMOUNT, orderName: '햄릿 2매', terminalId: 'device-1', timeoutMs: 5_000 });
  await simulate(`/sim/onsite/payments/${paymentRef}/tap`, { result: 'APPROVE' });
  await database.pool.query(
    `insert into payment (id, order_id, event_id, attempt_id, attempt_no, pg, pg_payment_ref, amount, status, idempotency_key, authenticated_at, approved_at, status_changed_at)
     values ($1, $2, $3, $4, 1, 'TOSS', $5, $6, 'APPROVED', $7, $8, $8, $8)`,
    [paymentId, orderId, randomUUID(), randomUUID(), paymentRef, AMOUNT, `confirm-${orderId}`, new Date(NOW - 48 * HOUR)],
  );
  await database.pool.query(
    `insert into payment_cancel (id, payment_id, idempotency_key, attempt, amount, reason, full_cancel, expected_balance, status, created_at)
     values ($1, $2, $3, 0, $4, '관객 취소', false, $5, 'REQUESTED', $6)`,
    [randomUUID(), paymentId, `cancel-${cancellationId}`, REFUND, AMOUNT, new Date(NOW - 24 * HOUR)],
  );
  return { orderId, paymentId, cancellationId, paymentRef };
}

test('P-T80 ADR-0477 결제 도구: 조회, 재전송 확인, 원장 정리 확인과 실행이 payment-svc와 오가고 원장이 바뀐다', async () => {
  const paid = await paidWithLostCancel();
  const client = new HttpPaymentToolsClient(paymentUrl, TOKEN);
  const target = { domain: 'TICKET', targetId: paid.cancellationId, orderId: paid.orderId, cancellationId: paid.cancellationId, attempt: 0, amount: REFUND } as const;

  const looked = await client.lookup({ orderId: paid.orderId });
  expect(looked).toMatchObject({
    payment: { paymentId: paid.paymentId, orderId: paid.orderId, pg: 'TOSS', amount: AMOUNT, cancelledAmount: 0, status: 'APPROVED' },
    cancellations: [{ cancellationId: paid.cancellationId, attempt: 0, amount: REFUND, status: 'REQUESTED' }],
    lookup: { outcome: 'FOUND', totalAmount: AMOUNT, balanceAmount: AMOUNT },
  });
  expect(await client.lookup({ paymentId: paid.paymentId })).toEqual(looked);
  await expect(client.lookup({ orderId: randomUUID() })).rejects.toMatchObject(problem('not-found', 404));

  // 결제사에 나가지 않았으니 다시 보낼 수 있고, 정리할 어긋남은 없다
  expect(await client.refundResendCheck({ action: 'REFUND_RESEND', ...target })).toMatchObject({ eligible: true, paymentId: paid.paymentId, pg: 'TOSS' });
  expect(await client.ledgerCorrectionCheck({ action: 'RECORD_PG_REFUND', ...target })).toMatchObject({ eligible: false, code: 'LEDGER_ALREADY_MATCHES' });

  // 결제사가 뒤늦게 처리했다. 원장만 모른다
  await simulate(`/v1/payments/${paid.paymentRef}/cancel`, { cancelReason: '관객 취소', cancelAmount: REFUND }, { 'idempotency-key': `late-${paid.cancellationId}` });
  expect(await client.refundResendCheck({ action: 'REFUND_RESEND', ...target })).toMatchObject({ eligible: false, code: 'PG_CANCEL_SUM_MISMATCH' });
  expect(await client.ledgerCorrectionCheck({ action: 'RECORD_PG_REFUND', ...target })).toMatchObject({ eligible: true });

  const approvalId = randomUUID();
  await expect(client.ledgerCorrection({ approvalId, ...target })).rejects.toMatchObject(problem('payment-ops-approval-not-found', 409));
  approvals.set(approvalId, { approvalId, kind: 'PAYMENT_LEDGER_CORRECTION', action: 'RECORD_PG_REFUND', ...target, pg: 'TOSS', status: 'EXECUTING', requiredApprovals: 2, requestedBy: REQUESTER, approvals: [APPROVER], approvedBy: APPROVER, approvedAt: new Date(NOW).toISOString(), resultCode: null });
  const recorded = await client.ledgerCorrection({ approvalId, ...target });
  expect(recorded).toMatchObject({ outcome: 'RECORDED', paymentStatus: 'PARTIAL_CANCELED', cancelledAmount: REFUND, rowStatus: 'CANCELED' });
  expect(await client.ledgerCorrection({ approvalId, ...target })).toEqual(recorded);
  expect((await database.pool.query('select status, cancelled_amount from payment where id = $1', [paid.paymentId])).rows).toEqual([{ status: 'PARTIAL_CANCELED', cancelled_amount: REFUND }]);
});

test('P-T80 ADR-0477 온라인 표 환불 도구: 확인·다시 보내기·원장 확인이 purchase-svc와 오간다', async () => {
  const failedRefund = () => {
    const [orderId, cancellationId] = [randomUUID(), randomUUID()];
    ticketRefunds.orders.set(orderId, { orderId, status: 'PARTIALLY_REFUNDED', ticketCount: 2 });
    ticketRefunds.cancellations.set(cancellationId, {
      cancellationId,
      orderId,
      ticketId: randomUUID(),
      reason: 'USER',
      refundAmount: REFUND,
      status: 'REFUND_PENDING',
      refundAttempt: 0,
      refundAttempts: 2,
      refundFailedAt: NOW - HOUR,
      refundFailedOpenedAt: null,
      refundAccountRequiredAt: null,
      entryRecordedAt: null,
      eventCancellationRequestId: null,
      nextRefundAt: null,
      refundLastError: 'UNKNOWN',
      approvalId: null,
      approvalKind: null,
    });
    return { domain: 'TICKET', targetId: cancellationId, orderId, cancellationId, attempt: 0, amount: REFUND } as const;
  };
  const client = new HttpRefundOpsClient(purchaseUrl, coreUrl, TOKEN);

  const resendable = failedRefund();
  const { orderId, cancellationId } = resendable;
  expect(await client.check({ action: 'REFUND_RESEND', ...resendable })).toEqual({ eligible: true, targetId: cancellationId, orderId, amount: REFUND, cancellationId, attempt: 0 });
  expect(await client.resend({ approvalId: randomUUID(), ...resendable })).toMatchObject({ outcome: 'REARMED', kind: 'REFUND_RESEND', cancellationId, amount: REFUND });

  const settled = failedRefund();
  const approvers = { requestedBy: REQUESTER, approvedBy: APPROVER };
  await expect(client.confirm({ approvalId: randomUUID(), ...settled, amount: REFUND + 1, ...approvers })).rejects.toMatchObject(problem('refund-ops-conflict', 409));
  expect(await client.confirm({ approvalId: randomUUID(), ...settled, ...approvers })).toMatchObject({ outcome: 'REFUNDED', kind: 'REFUND_CONFIRM', cancellationId: settled.cancellationId });
  expect(ticketRefunds.cancellations.get(settled.cancellationId)?.status).toBe('REFUNDED');
});

test('BX-T16 ADR-0690 매표소 환불 도구: 결제사가 거절한 환불을 다시 보내고, 결제사에서 끝난 환불을 원장에 적는다', async () => {
  await world.openOffice();
  const client = new HttpRefundOpsClient(purchaseUrl, coreUrl, TOKEN);
  const rejected = async (seat: number) => {
    world.refunds.answer = 'REJECTED';
    const sale = await world.sell([seat]);
    const { cancellation } = await world.sales.cancel({ saleId: sale.saleId, actor: SELLER, reason: 'MISTAKE' });
    const cancellationId = cancellation!.cancellationId;
    return { domain: 'WALKUP', targetId: cancellationId, orderId: sale.saleId, cancellationId, attempt: 0, amount: 50_000 } as const;
  };

  const resendable = await rejected(1);
  expect(await client.check({ action: 'REFUND_RESEND', ...resendable })).toMatchObject({ eligible: true, cancellationId: resendable.cancellationId });
  expect(await client.resend({ approvalId: randomUUID(), ...resendable })).toMatchObject({ outcome: 'REARMED', paymentAttempt: 0, refundAttempt: 1 });

  const settled = await rejected(2);
  expect(await client.check({ action: 'RECORD_PG_REFUND', ...settled })).toMatchObject({ eligible: true });
  expect(await client.confirm({ approvalId: randomUUID(), ...settled, requestedBy: REQUESTER, approvedBy: APPROVER })).toMatchObject({ outcome: 'REFUNDED', kind: 'REFUND_CONFIRM', orderId: settled.orderId });
  await expect(client.resend({ approvalId: randomUUID(), ...settled })).rejects.toMatchObject(problem('refund-ops-conflict', 409));
});

test('P-T80 ADR-0477 굿즈 환불 도구: 환급 번호로 core-svc를 찾아 확인·다시 보내기·원장 확인을 한다', async () => {
  const client = new HttpRefundOpsClient(purchaseUrl, coreUrl, TOKEN);
  const refunded = () => {
    const [orderId, itemId, refundId, promoterId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const amount = 24_000;
    shopOrders.orders.set(orderId, {
      orderId, orderNumber: 'M261231000001', accountId: REQUESTER, promoterId, eventId: null, fulfillment: 'DELIVERY', status: 'PAID', amount, shippingFee: 0, pgStore: 'ESCROW', pg: 'TOSS', paymentId: randomUUID(),
      stockReservedUntil: new Date(NOW), consentVersion: 'v1', recipientName: '김피켓', recipientPhone: '01012345678', deliveryAddress: '서울특별시 마포구 월드컵로 1', pickupSlotId: null, escrow: false,
      orderedAt: new Date(NOW - 48 * HOUR), paidAt: new Date(NOW - 48 * HOUR), purchaseConfirmedAt: null,
    });
    shopOrders.items.set(itemId, {
      itemId, orderId, promoterId, eventId: null, productId: randomUUID(), productName: '응원봉', quantity: 2, unitAmount: 12_000, commissionRateBp: 1_000, status: 'READY', fulfillment: 'DELIVERY', ticketLinked: false, limited: false,
      optionSnapshot: { options: {}, name: '응원봉', type: 'MERCH', schemaVersion: 1 }, linkedTicketId: null, cancelReason: null, refundedAmount: 0, pickedUpAt: null, eventEndsAt: null,
    });
    shopOrders.refunds.set(refundId, {
      refundId, orderId, paymentId: randomUUID(), itemIds: [itemId], amount, reason: 'USER_CANCEL', status: 'REJECTED', createdAtMs: NOW - 2 * HOUR, alerted: false, kind: 'USER_CANCEL', attempts: 5, nextAtMs: null, accountRequiredAtMs: null,
      failReason: 'RETRY_EXHAUSTED', resolvedAtMs: NOW - HOUR, replacesRefundId: null,
    });
    shopOrders.refundItems.set(`${refundId}|${itemId}`, { refundId, itemId, resolvedAtMs: NOW - HOUR });
    // 굿즈는 처음 환급의 번호가 결제사 취소 번호다
    return { domain: 'GOODS', targetId: refundId, orderId, cancellationId: refundId, attempt: 0, amount } as const;
  };

  const resendable = refunded();
  expect(await client.check({ action: 'REFUND_RESEND', ...resendable })).toMatchObject({ eligible: true, targetId: resendable.targetId });
  expect(await client.resend({ approvalId: randomUUID(), ...resendable })).toMatchObject({ outcome: 'REARMED', refundId: resendable.targetId });

  const settled = refunded();
  expect(await client.confirm({ approvalId: randomUUID(), ...settled, requestedBy: REQUESTER, approvedBy: APPROVER })).toMatchObject({ outcome: 'REFUNDED', refundId: settled.targetId });
  await expect(client.resend({ approvalId: randomUUID(), ...settled })).rejects.toMatchObject(problem('refund-ops-conflict', 409));
});

test('ADR-0477 [ASVS v5.0.0-8.2.1] 내부 토큰이 다르면 세 서비스 모두 거절한다', async () => {
  // 공용 내부 호출 문지기의 403에는 오류 이름이 없어, 부르는 쪽은 그 상태를 옮기지 않고 이름 붙은 거절로 답한다(ADR-0723)
  const rejected = { slug: 'request-rejected', status: 422 };
  const id = randomUUID();
  const target = { targetId: id, orderId: id, cancellationId: id, attempt: 0, amount: REFUND };
  await expect(new HttpPaymentToolsClient(paymentUrl, 'wrong').lookup({ orderId: id })).rejects.toMatchObject(rejected);
  const refunds = new HttpRefundOpsClient(purchaseUrl, coreUrl, 'wrong');
  for (const domain of ['TICKET', 'WALKUP', 'GOODS'] as const) await expect(refunds.check({ action: 'REFUND_RESEND', domain, ...target }), domain).rejects.toMatchObject(rejected);
});
