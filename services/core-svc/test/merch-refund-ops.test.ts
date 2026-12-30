// P-T80 ⑨·⑬ 굿즈 환불 재전송·원장 확인 도구의 core-svc 내부 HTTP 시험(FEAT-payment-ops-tools-2026-12-18, ADR-0477, docs/features/payment.md §4.1·§8, transfer-refund §7.2).
// 내부 경로(내부 토큰 + x-peaket-caller: ops-svc): POST /internal/v1/shop/refund-ops/merch-refunds/{refundId}/refund-checks|refund-resends|refund-confirmations.
// checks 본문 {action, domain:'GOODS', targetId, orderId, cancellationId, attempt, amount}, resends·confirmations 본문은
// {approvalId, orderId, cancellationId, attempt, amount}(확인은 requestedBy·approvedBy 추가).
// 이 파일이 기대하는 새 공개 표: MemoryShopOrderStore.refundOps(Map<approvalId, merch_refund_op 행>).
// 대역은 기존 MemoryShopOrderStore·MemoryMerchPayments·머천다이즈 재시도 루프(MerchRefundRetry·MerchUnclaimed.retry)다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  MemoryHeldTickets,
  MemoryMerchPayments,
  MemoryMerchStock,
  MemoryProductStore,
  MemoryShopOrderStore,
  MerchRefundRetry,
  SystemRefunds,
  type ShopLogger,
  type ShopOrder,
  type ShopOrderItem,
} from '../src/modules/shop/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-18T10:00:00+09:00');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const TOKEN = 'merch-refund-ops-internal-token';
const ORDER_ID = '0195f3a0-0000-7000-8000-00000000b201';
const PAYMENT_ID = '0195f3a0-0000-7000-8000-00000000a201';
const ITEM_ID = '0195f3a0-0000-7000-8000-00000000d201';
const ITEM_ID_2 = '0195f3a0-0000-7000-8000-00000000d202';
const R1 = '0195f3a0-0000-7000-8000-00000000c201';
const R2 = '0195f3a0-0000-7000-8000-00000000c202';
const R3 = '0195f3a0-0000-7000-8000-00000000c203';
const OTHER_REFUND = '0195f3a0-0000-7000-8000-00000000c204';
const OPS_APPROVAL = '0195f3a0-0000-7000-8000-00000000e201';
const OPS_APPROVAL_2 = '0195f3a0-0000-7000-8000-00000000e202';
const REQUESTER = '0195f3a0-0000-7000-8000-00000000d301';
const APPROVER = '0195f3a0-0000-7000-8000-00000000d302';
const UNIT = 12_000;
const QTY = 2;
const AMOUNT = UNIT * QTY;

const clock = fakeClock({ now: NOW });
const products = new MemoryProductStore();
const orders = new MemoryShopOrderStore(products) as MemoryShopOrderStore & any;
const stock = new MemoryMerchStock();
const payments = new MemoryMerchPayments(() => clock.now());
const held = new MemoryHeldTickets();
const logs: Record<string, unknown>[] = [];
const logger: ShopLogger = {
  info: (o) => void logs.push(o as Record<string, unknown>),
  warn: (o) => void logs.push(o as Record<string, unknown>),
  error: (o) => void logs.push(o as Record<string, unknown>),
};
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  process.env.PEAKET_INTERNAL_TOKEN = TOKEN;
  svc = await createService({
    name: 'core-svc-merch-refund-ops',
    // 상품 사진이 공연 이미지 처리를 쓰므로 굿즈 모듈만 따로 켜지 않는다(ADR-0674)
    module: AppModule.register({ memory: true, shop: { store: products, orders, stock, payments, held, consentVersion: '2026-12-18' } }),
    env: { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: TOKEN },
    clock,
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
});

afterAll(async () => {
  await svc?.close();
  delete process.env.PEAKET_INTERNAL_TOKEN;
});

beforeEach(() => {
  clock.advance(NOW - clock.now());
  orders.orders.clear();
  orders.items.clear();
  orders.refunds.clear();
  orders.refundItems.clear();
  orders.idempotency.clear();
  orders.refundOps?.clear();
  orders.writes = 0;
  payments.calls.cancel.length = 0;
  payments.cancelOutcomes = [];
  logs.length = 0;
});

interface SeedRefund {
  refundId: string;
  orderId?: string;
  paymentId?: string | null;
  itemIds?: string[];
  amount?: number;
  reason?: string;
  status?: 'REQUESTED' | 'CANCEL_PENDING' | 'CANCELLED' | 'REJECTED';
  kind?: 'UNCLAIMED' | 'USER_CANCEL' | 'RETURN';
  attempts?: number;
  nextAtMs?: number | null;
  accountRequiredAtMs?: number | null;
  failReason?: string | null;
  resolvedAtMs?: number | null;
  replacesRefundId?: string | null;
  refundAttempt?: number;
  firstRefundId?: string;
  alerted?: boolean;
}

function seedOrder(over: { orderId?: string; status?: ShopOrder['status']; fulfillment?: ShopOrder['fulfillment']; amount?: number } = {}): ShopOrder {
  const orderId = over.orderId ?? ORDER_ID;
  const order: ShopOrder = {
    orderId,
    orderNumber: 'M261218000001',
    accountId: REQUESTER,
    promoterId: '0195f3a0-0000-7000-8000-00000000f201',
    eventId: null,
    fulfillment: over.fulfillment ?? 'DELIVERY',
    status: over.status ?? 'PAID',
    amount: over.amount ?? AMOUNT,
    shippingFee: 0,
    pgStore: 'ESCROW',
    pg: 'TOSS',
    paymentId: PAYMENT_ID,
    stockReservedUntil: new Date(NOW - DAY),
    consentVersion: 'v1',
    recipientName: '김피켓',
    recipientPhone: '01012345678',
    deliveryAddress: '04001 서울특별시 마포구 월드컵로 1',
    pickupSlotId: null,
    escrow: false,
    orderedAt: new Date(NOW - 2 * DAY),
    paidAt: new Date(NOW - 2 * DAY),
    purchaseConfirmedAt: null,
  };
  orders.orders.set(orderId, order);
  return order;
}

function seedItem(over: Partial<ShopOrderItem> & { itemId?: string } = {}): ShopOrderItem {
  const itemId = over.itemId ?? ITEM_ID;
  const item: ShopOrderItem = {
    itemId,
    orderId: ORDER_ID,
    promoterId: '0195f3a0-0000-7000-8000-00000000f201',
    eventId: null,
    productId: '0195f3a0-0000-7000-8000-00000000f301',
    productName: 'P-T80 굿즈',
    quantity: QTY,
    unitAmount: UNIT,
    commissionRateBp: 1000,
    status: 'READY',
    fulfillment: 'DELIVERY',
    ticketLinked: false,
    limited: false,
    optionSnapshot: { options: {}, name: 'P-T80 굿즈', type: 'MERCH', schemaVersion: 1 },
    linkedTicketId: null,
    cancelReason: null,
    refundedAmount: 0,
    pickedUpAt: null,
    eventEndsAt: null,
    ...over,
  };
  orders.items.set(itemId, item);
  return item;
}

function seedRefund(s: SeedRefund): void {
  const refundId = s.refundId;
  const row = {
    refundId,
    orderId: s.orderId ?? ORDER_ID,
    paymentId: s.paymentId === undefined ? PAYMENT_ID : s.paymentId,
    itemIds: s.itemIds ?? [ITEM_ID],
    amount: s.amount ?? AMOUNT,
    reason: s.reason ?? (s.kind === 'UNCLAIMED' ? 'UNCLAIMED' : 'USER_CANCEL'),
    status: s.status ?? 'REJECTED',
    createdAtMs: NOW - 2 * HOUR,
    alerted: s.alerted ?? false,
    kind: s.kind ?? 'USER_CANCEL',
    attempts: s.attempts ?? 5,
    nextAtMs: s.nextAtMs === undefined ? null : s.nextAtMs,
    accountRequiredAtMs: s.accountRequiredAtMs ?? null,
    itemIdsList: undefined,
    failReason: s.failReason === undefined ? 'RETRY_EXHAUSTED' : s.failReason,
    resolvedAtMs: s.resolvedAtMs === undefined ? NOW - HOUR : s.resolvedAtMs,
    replacesRefundId: s.replacesRefundId ?? null,
    ...(s.refundAttempt === undefined ? {} : { refundAttempt: s.refundAttempt }),
    ...(s.firstRefundId === undefined ? {} : { firstRefundId: s.firstRefundId }),
  };
  delete (row as { itemIdsList?: unknown }).itemIdsList;
  orders.refunds.set(refundId, row);
  for (const itemId of row.itemIds) {
    orders.refundItems.set(`${refundId}|${itemId}`, { refundId, itemId, resolvedAtMs: row.resolvedAtMs });
  }
}

/** 사슬 R1 → R2(사슬 끝·깊이 1)의 USER_CANCEL REJECTED RETRY_EXHAUSTED 사슬과 주문·항목을 만든다 */
function seedUserChain(over: { tip?: Partial<SeedRefund>; ancestorStatus?: SeedRefund['status'] } = {}) {
  seedOrder();
  seedItem();
  seedRefund({
    refundId: R1,
    status: over.ancestorStatus ?? 'REJECTED',
    attempts: 5,
    failReason: 'RETRY_EXHAUSTED',
    nextAtMs: null,
    resolvedAtMs: NOW - 2 * HOUR,
    kind: 'USER_CANCEL',
  });
  seedRefund({
    refundId: R2,
    itemIds: [ITEM_ID],
    amount: AMOUNT,
    kind: 'USER_CANCEL',
    status: 'REJECTED',
    attempts: 5,
    failReason: 'RETRY_EXHAUSTED',
    nextAtMs: null,
    resolvedAtMs: NOW - HOUR,
    ...(over.tip ?? {}),
    // tip이 replacesRefundId를 명시하지 않으면 사슬 끝 유지(기본값 refundAttempt 1·firstRefundId R1)
    ...(over.tip?.replacesRefundId !== undefined ? { replacesRefundId: over.tip.replacesRefundId } : { replacesRefundId: R1 }),
    ...(over.tip?.refundAttempt !== undefined ? { refundAttempt: over.tip.refundAttempt } : { refundAttempt: 1 }),
    ...(over.tip?.firstRefundId !== undefined ? { firstRefundId: over.tip.firstRefundId } : { firstRefundId: R1 }),
  });
}

/** UNCLAIMED 사슬: CANCELLED 항목 하나, REJECTED PG_REJECTED 환급 하나(깊이 0) */
function seedUnclaimed(over: { tip?: Partial<SeedRefund>; itemStatus?: ShopOrderItem['status'] } = {}) {
  seedOrder({ fulfillment: 'PICKUP' });
  seedItem({ status: over.itemStatus ?? 'CANCELLED', fulfillment: 'PICKUP', cancelReason: 'UNCLAIMED' });
  seedRefund({
    refundId: R1,
    itemIds: [ITEM_ID],
    amount: AMOUNT,
    kind: 'UNCLAIMED',
    reason: 'UNCLAIMED',
    status: 'REJECTED',
    attempts: 0,
    failReason: 'PG_REJECTED',
    nextAtMs: null,
    resolvedAtMs: NOW - HOUR,
    replacesRefundId: null,
    refundAttempt: 0,
    firstRefundId: R1,
    ...(over.tip ?? {}),
  });
}

const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  svc.http.inject({
    method: 'POST',
    url,
    headers: { 'content-type': 'application/json', 'x-peaket-internal-token': TOKEN, 'x-peaket-caller': 'ops-svc', ...headers },
    payload: JSON.stringify(body),
  });

const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, any>;

const check = (refundId: string, body: Record<string, unknown>) =>
  post(`/internal/v1/shop/refund-ops/merch-refunds/${refundId}/refund-checks`, {
    action: 'REFUND_RESEND',
    domain: 'GOODS',
    targetId: refundId,
    orderId: ORDER_ID,
    cancellationId: R1,
    attempt: 1,
    amount: AMOUNT,
    ...body,
  });
const resend = (refundId: string, body: Record<string, unknown> = {}) =>
  post(`/internal/v1/shop/refund-ops/merch-refunds/${refundId}/refund-resends`, {
    approvalId: OPS_APPROVAL,
    orderId: ORDER_ID,
    cancellationId: R1,
    attempt: 1,
    amount: AMOUNT,
    ...body,
  });
const confirm = (refundId: string, body: Record<string, unknown> = {}) =>
  post(`/internal/v1/shop/refund-ops/merch-refunds/${refundId}/refund-confirmations`, {
    approvalId: OPS_APPROVAL,
    requestedBy: REQUESTER,
    approvedBy: APPROVER,
    orderId: ORDER_ID,
    cancellationId: R1,
    attempt: 1,
    amount: AMOUNT,
    ...body,
  });

const snapshot = (): string =>
  JSON.stringify({
    orders: [...orders.orders.entries()],
    items: [...orders.items.entries()],
    refunds: [...orders.refunds.entries()],
    refundItems: [...orders.refundItems.entries()],
    refundOps: orders.refundOps ? [...orders.refundOps.entries()] : null,
    writes: orders.writes,
  });

describe('P-T80 ⑨ 굿즈 환불 재전송은 사슬 끝을 되살리고 두 재시도 루프가 같은 첫 ID·시도로 보낸다', () => {
  test('P-T80 ⑨ USER_CANCEL·RETRY_EXHAUSTED 사슬 끝의 refund-resends는 REQUESTED·attempts=0·fail_reason=null·next_at=now·자리 되잡기이고 이어 MerchRefundRetry가 첫 ID·깊이 시도로 한 번 부른다', async () => {
    seedUserChain();
    const checked = await check(R2, { action: 'REFUND_RESEND', cancellationId: R1, attempt: 1 });
    expect(checked.statusCode, checked.payload).toBe(200);
    expect(json(checked)).toMatchObject({ eligible: true, targetId: R2, cancellationId: R1, orderId: ORDER_ID, amount: AMOUNT, attempt: 1 });

    const res = await resend(R2);
    expect(res.statusCode, res.payload).toBe(200);
    expect(json(res)).toMatchObject({
      outcome: 'REARMED',
      kind: 'REFUND_RESEND',
      refundId: R2,
      cancellationId: R1,
      orderId: ORDER_ID,
      amount: AMOUNT,
      attempt: 1,
      requeuedAt: new Date(NOW).toISOString(),
    });
    expect(orders.refunds.get(R2)).toMatchObject({
      status: 'REQUESTED',
      attempts: 0,
      failReason: null,
      accountRequiredAtMs: null,
      nextAtMs: NOW,
      alerted: false,
    });
    expect(orders.refundItems.get(`${R2}|${ITEM_ID}`)).toMatchObject({ resolvedAtMs: null });
    expect(orders.refundOps?.get(OPS_APPROVAL)).toMatchObject({
      approvalId: OPS_APPROVAL,
      kind: 'REFUND_RESEND',
      refundId: R2,
      orderId: ORDER_ID,
      cancellationId: R1,
      amount: AMOUNT,
      attempt: 1,
      result: { outcome: 'REARMED', kind: 'REFUND_RESEND', refundId: R2, cancellationId: R1 },
    });
    expect(payments.calls.cancel).toEqual([]);

    // 같은 승인 ID 두 번은 저장 결과·변화 0
    const before = snapshot();
    const again = await resend(R2);
    expect(again.statusCode, again.payload).toBe(200);
    expect(json(again)).toEqual(json(res));
    expect(snapshot()).toBe(before);

    // 이어 기존 재시도 루프가 같은 첫 ID·깊이 시도·금액으로 payment를 한 번 부른다
    payments.cancelOutcomes = ['CANCELLED'];
    const retry = new MerchRefundRetry({ store: orders, payments, clock, logger });
    expect(await retry.tick()).toMatchObject({ picked: 1, cancelled: 1, pending: 0, rejected: 0 });
    expect(payments.calls.cancel).toHaveLength(1);
    expect(payments.calls.cancel[0]).toMatchObject({ paymentId: PAYMENT_ID, cancellationId: R1, amount: AMOUNT, reason: 'USER_CANCEL', refundAttempt: 1 });
    expect(orders.refunds.get(R2)).toMatchObject({ status: 'CANCELLED', attempts: 1, nextAtMs: null });
    expect(orders.items.get(ITEM_ID)).toMatchObject({ status: 'REFUNDED', cancelReason: 'USER_CANCEL', refundedAmount: AMOUNT });
    // 두 번 돌려도 0건이다
    expect(await retry.tick()).toMatchObject({ picked: 0, cancelled: 0 });
    expect(payments.calls.cancel).toHaveLength(1);
  });

  test('P-T80 ⑨ UNCLAIMED·PG_REJECTED는 refund-resends 뒤 MerchUnclaimed.retry가 같은 취소 ID·시도·금액으로 한 번 부른다', async () => {
    seedUnclaimed();
    const checked = await check(R1, { action: 'REFUND_RESEND', cancellationId: R1, attempt: 0 });
    expect(checked.statusCode, checked.payload).toBe(200);
    expect(json(checked)).toMatchObject({ eligible: true, targetId: R1, cancellationId: R1, attempt: 0 });

    const res = await resend(R1, { cancellationId: R1, attempt: 0 });
    expect(res.statusCode, res.payload).toBe(200);
    expect(json(res)).toMatchObject({ outcome: 'REARMED', kind: 'REFUND_RESEND', refundId: R1, cancellationId: R1, orderId: ORDER_ID, amount: AMOUNT, attempt: 0 });
    expect(orders.refunds.get(R1)).toMatchObject({ status: 'REQUESTED', attempts: 0, failReason: null, accountRequiredAtMs: null, nextAtMs: NOW, alerted: false });
    expect(orders.refundItems.get(`${R1}|${ITEM_ID}`)).toMatchObject({ resolvedAtMs: null });
    expect(payments.calls.cancel).toEqual([]);

    payments.cancelOutcomes = ['CANCELLED'];
    const systemRefunds = new SystemRefunds({ store: orders, payments, clock, logger });
    expect(await systemRefunds.retry()).toEqual({ retried: 1 });
    expect(payments.calls.cancel).toHaveLength(1);
    expect(payments.calls.cancel[0]).toMatchObject({ paymentId: PAYMENT_ID, cancellationId: R1, amount: AMOUNT, reason: 'UNCLAIMED', refundAttempt: 0 });
    expect(orders.refunds.get(R1)).toMatchObject({ status: 'CANCELLED', nextAtMs: null });
    expect(orders.items.get(ITEM_ID)).toMatchObject({ status: 'REFUNDED', cancelReason: 'UNCLAIMED', refundedAmount: AMOUNT });
    expect(await systemRefunds.retry()).toEqual({ retried: 0 });
    expect(payments.calls.cancel).toHaveLength(1);
  });

  test('P-T80 ⑨ 같은 approvalId 두 번은 저장 결과이고 다른 승인 ID로 같은 열린 사슬을 다시 보내면 conflicts가 아니라 재사용/409 규칙을 따른다', async () => {
    seedUserChain();
    expect((await resend(R2)).statusCode).toBe(200);
    const before = snapshot();
    // 다른 종류의 확인에 이미 있는 REFUND_RESEND 승인 ID를 쓰면 409
    expect((await confirm(R2, { approvalId: OPS_APPROVAL })).statusCode).toBe(409);
    // 같은 승인 ID에 다른 금액으로 다시 보내면 409
    expect((await resend(R2, { amount: AMOUNT - 1 })).statusCode).toBe(409);
    expect(snapshot()).toBe(before);
  });

  const resendRejected: { name: string; code?: string; seed: () => void; refundId?: string; body?: Record<string, unknown> }[] = [
    {
      name: '사슬에 CANCELLED 행이 있음',
      seed: () => seedUserChain({ ancestorStatus: 'CANCELLED' }),
    },
    {
      name: '사슬에 진행 중(REQUESTED) 행이 있음',
      seed: () => seedUserChain({ ancestorStatus: 'REQUESTED' }),
    },
    {
      name: '사슬에 진행 중(CANCEL_PENDING) 행이 있음',
      seed: () => seedUserChain({ ancestorStatus: 'CANCEL_PENDING' }),
    },
    {
      name: '계좌 대기 표시가 있음',
      seed: () => seedUserChain({ tip: { failReason: 'REFUND_ACCOUNT_REQUIRED', accountRequiredAtMs: NOW - HOUR } }),
    },
    {
      name: '사슬 끝이 아님(뒤를 대체한 행이 있음)',
      seed: () => {
        seedUserChain();
        seedRefund({ refundId: R3, itemIds: [ITEM_ID], kind: 'USER_CANCEL', status: 'REJECTED', failReason: 'PG_REJECTED', replacesRefundId: R2, refundAttempt: 2, firstRefundId: R1, resolvedAtMs: NOW - 1000, nextAtMs: null });
      },
    },
    {
      name: '시도 번호 불일치',
      code: 'ATTEMPT_MISMATCH',
      seed: () => seedUserChain(),
      body: { attempt: 0 },
    },
    {
      name: '금액 불일치',
      code: 'AMOUNT_MISMATCH',
      seed: () => seedUserChain(),
      body: { amount: AMOUNT - 1 },
    },
    {
      name: '사슬 첫 ID 불일치',
      seed: () => seedUserChain(),
      body: { cancellationId: '0195f3a0-0000-7000-8000-00000000c999' },
    },
    {
      name: '주문 ID 불일치',
      seed: () => seedUserChain(),
      body: { orderId: '0195f3a0-0000-7000-8000-00000000b999' },
    },
    {
      name: '같은 항목을 만지는 다른 환급 사슬',
      seed: () => {
        seedUserChain();
        seedRefund({ refundId: OTHER_REFUND, itemIds: [ITEM_ID], kind: 'USER_CANCEL', status: 'REJECTED', failReason: 'PG_REJECTED', attempts: 0, replacesRefundId: null, refundAttempt: 0, firstRefundId: OTHER_REFUND, resolvedAtMs: NOW - HOUR, nextAtMs: null });
      },
    },
    {
      name: '같은 항목의 활성 자리(resolved_at 없음)',
      seed: () => {
        seedUserChain();
        orders.refundItems.set(`${OTHER_REFUND}|${ITEM_ID}`, { refundId: OTHER_REFUND, itemId: ITEM_ID, resolvedAtMs: null });
      },
    },
    {
      name: '없는 환급 행',
      code: 'REFUND_NOT_FOUND',
      seed: () => seedUserChain(),
      refundId: '0195f3a0-0000-7000-8000-00000000c999',
      body: { cancellationId: '0195f3a0-0000-7000-8000-00000000c999' },
    },
  ];

  test.each(resendRejected)('P-T80 ⑨ $name 이면 eligible:false/409이고 payment 호출·쓰기가 0이다', async ({ name, code, seed, refundId, body }) => {
    seed();
    const id = refundId ?? R2;
    const before = snapshot();
    const checked = await check(id, { action: 'REFUND_RESEND', ...(body ?? {}) });
    expect(checked.statusCode, `${name}: ${checked.payload}`).toBe(200);
    expect(json(checked).eligible, name).toBe(false);
    if (code) expect(json(checked).code, name).toBe(code);
    else expect(typeof json(checked).code, name).toBe('string');
    const res = await resend(id, body ?? {});
    expect(res.statusCode, `${name}: ${res.payload}`).toBe(409);
    expect(snapshot(), name).toBe(before);
    expect(payments.calls.cancel, name).toEqual([]);
  });

  test('[ASVS v5.0.0-8.3.1] P-T80 ⑨ 내부 토큰·호출자 머리가 틀리면 401/403이고 쓰기가 0이다', async () => {
    seedUserChain();
    const before = snapshot();
    const body = { approvalId: OPS_APPROVAL, orderId: ORDER_ID, cancellationId: R1, attempt: 1, amount: AMOUNT };
    const url = `/internal/v1/shop/refund-ops/merch-refunds/${R2}/refund-resends`;
    const noToken = await svc.http.inject({ method: 'POST', url, headers: { 'content-type': 'application/json', 'x-peaket-caller': 'ops-svc' }, payload: JSON.stringify(body) });
    expect([401, 403]).toContain(noToken.statusCode);
    expect([401, 403]).toContain((await post(url, body, { 'x-peaket-internal-token': 'wrong' })).statusCode);
    expect((await post(url, body, { 'x-peaket-caller': 'core-svc' })).statusCode).toBe(403);
    expect(snapshot()).toBe(before);
    expect(payments.calls.cancel).toEqual([]);
  });
});

describe('P-T80 ⑬ 굿즈 원장 확인은 사슬 끝과 항목을 환급 완료로 닫고 다시 집히지 않게 한다', () => {
  test('P-T80 ⑬ USER_CANCEL/RETURN REJECTED 사슬 끝에 refund-confirmations 하면 CANCELLED·항목 REFUNDED·자리 resolved·op 행을 쓰고 두 루프가 집지 않는다', async () => {
    for (const kind of ['USER_CANCEL', 'RETURN'] as const) {
      orders.orders.clear();
      orders.items.clear();
      orders.refunds.clear();
      orders.refundItems.clear();
      orders.refundOps?.clear();
      orders.writes = 0;
      payments.calls.cancel.length = 0;
      seedOrder();
      // 반품은 환급이 끝날 때까지 도착 확인 상태에 머문다(ADR-0628)
      seedItem({ status: kind === 'RETURN' ? 'RETURN_RECEIVED' : 'READY' });
      seedRefund({ refundId: R1, status: 'REJECTED', failReason: 'RETRY_EXHAUSTED', attempts: 5, resolvedAtMs: NOW - 2 * HOUR, kind: 'USER_CANCEL', nextAtMs: null });
      seedRefund({ refundId: R2, itemIds: [ITEM_ID], amount: AMOUNT, kind, reason: kind === 'RETURN' ? 'RETURN' : 'USER_CANCEL', status: 'REJECTED', failReason: 'PG_REJECTED', attempts: 4, resolvedAtMs: NOW - HOUR, replacesRefundId: R1, refundAttempt: 1, firstRefundId: R1, nextAtMs: null });

      const checked = await check(R2, { action: 'RECORD_PG_REFUND', cancellationId: R1, attempt: 1 });
      expect(checked.statusCode, `${kind}: ${checked.payload}`).toBe(200);
      expect(json(checked)).toMatchObject({ eligible: true, targetId: R2, cancellationId: R1, amount: AMOUNT, attempt: 1 });

      const res = await confirm(R2, { approvalId: OPS_APPROVAL, attempt: 1, amount: AMOUNT });
      expect(res.statusCode, `${kind}: ${res.payload}`).toBe(200);
      expect(json(res)).toMatchObject({
        outcome: 'REFUNDED',
        kind: 'REFUND_CONFIRM',
        refundId: R2,
        cancellationId: R1,
        orderId: ORDER_ID,
        amount: AMOUNT,
        attempt: 1,
        itemIds: [ITEM_ID],
      });
      expect(orders.refunds.get(R2), kind).toMatchObject({ status: 'CANCELLED', failReason: null, nextAtMs: null });
      expect(orders.items.get(ITEM_ID), kind).toMatchObject({ status: 'REFUNDED', refundedAmount: AMOUNT, cancelReason: kind === 'RETURN' ? null : 'USER_CANCEL' });
      expect(orders.refundItems.get(`${R2}|${ITEM_ID}`), kind).toMatchObject({ resolvedAtMs: NOW });
      expect(orders.refundOps?.get(OPS_APPROVAL), kind).toMatchObject({
        approvalId: OPS_APPROVAL,
        kind: 'REFUND_CONFIRM',
        refundId: R2,
        orderId: ORDER_ID,
        cancellationId: R1,
        amount: AMOUNT,
        attempt: 1,
        requestedBy: REQUESTER,
        approvedBy: APPROVER,
        result: { outcome: 'REFUNDED', kind: 'REFUND_CONFIRM', refundId: R2, cancellationId: R1 },
      });
      expect(payments.calls.cancel, kind).toEqual([]);

      // 같은 approvalId 두 번은 저장 결과이고 쓰기 변화 0
      const before = snapshot();
      const again = await confirm(R2, { approvalId: OPS_APPROVAL, attempt: 1, amount: AMOUNT });
      expect(again.statusCode, `${kind}: ${again.payload}`).toBe(200);
      expect(json(again), kind).toEqual(json(res));
      expect(snapshot(), kind).toBe(before);

      // 다른 kind·금액은 409, 변화 0
      expect((await resend(R2, { approvalId: OPS_APPROVAL, attempt: 1, amount: AMOUNT })).statusCode, kind).toBe(409);
      expect((await confirm(R2, { approvalId: OPS_APPROVAL, attempt: 1, amount: AMOUNT - 1 })).statusCode, kind).toBe(409);
      expect(snapshot(), kind).toBe(before);

      // 두 재시도 루프 모두 집지 않는다
      const retry = new MerchRefundRetry({ store: orders, payments, clock, logger });
      expect(await retry.tick(), kind).toMatchObject({ picked: 0 });
      const systemRefunds = new SystemRefunds({ store: orders, payments, clock, logger });
      expect(await systemRefunds.retry(), kind).toEqual({ retried: 0 });
      expect(payments.calls.cancel, kind).toEqual([]);
    }
  });

  test('P-T80 ⑬ UNCLAIMED·REJECTED 사슬 끝에 refund-confirmations 하면 CANCELLED 항목만 REFUNDED로 바꾸고 CANCELLED 사유를 유지한다', async () => {
    seedUnclaimed();
    const res = await confirm(R1, { approvalId: OPS_APPROVAL, cancellationId: R1, attempt: 0, amount: AMOUNT });
    expect(res.statusCode, res.payload).toBe(200);
    expect(json(res)).toMatchObject({ outcome: 'REFUNDED', kind: 'REFUND_CONFIRM', refundId: R1, cancellationId: R1, orderId: ORDER_ID, amount: AMOUNT, attempt: 0, itemIds: [ITEM_ID] });
    expect(orders.refunds.get(R1)).toMatchObject({ status: 'CANCELLED', failReason: null, nextAtMs: null });
    expect(orders.items.get(ITEM_ID)).toMatchObject({ status: 'REFUNDED', refundedAmount: AMOUNT, cancelReason: 'UNCLAIMED' });
    expect(orders.refundItems.get(`${R1}|${ITEM_ID}`)).toMatchObject({ resolvedAtMs: NOW });
    expect(orders.refundOps?.get(OPS_APPROVAL)).toMatchObject({ kind: 'REFUND_CONFIRM', refundId: R1, cancellationId: R1, amount: AMOUNT, attempt: 0, requestedBy: REQUESTER, approvedBy: APPROVER });
    expect(payments.calls.cancel).toEqual([]);
    expect(await new SystemRefunds({ store: orders, payments, clock, logger }).retry()).toEqual({ retried: 0 });
    expect(await new MerchRefundRetry({ store: orders, payments, clock, logger }).tick()).toMatchObject({ picked: 0 });
  });

  const confirmRejected: { name: string; code?: string; seed: () => void; refundId?: string; body?: Record<string, unknown> }[] = [
    {
      name: '사슬 끝이 아님',
      seed: () => {
        seedUserChain();
        seedRefund({ refundId: R3, itemIds: [ITEM_ID], kind: 'USER_CANCEL', status: 'REJECTED', failReason: 'PG_REJECTED', replacesRefundId: R2, refundAttempt: 2, firstRefundId: R1, resolvedAtMs: NOW - 1000, nextAtMs: null });
      },
    },
    {
      name: '사슬에 CANCELLED·진행 중·모름 행',
      seed: () => seedUserChain({ ancestorStatus: 'CANCELLED' }),
    },
    {
      name: '사슬에 진행 중(REQUESTED) 행',
      seed: () => seedUserChain({ ancestorStatus: 'REQUESTED' }),
    },
    {
      name: '사슬 상태가 REJECTED가 아님',
      code: 'REFUND_STATE',
      seed: () => seedUserChain({ tip: { status: 'REQUESTED', failReason: null, accountRequiredAtMs: null } }),
    },
    {
      name: '실패 까닭이 RETRY_EXHAUSTED·PG_REJECTED가 아님',
      seed: () => seedUserChain({ tip: { failReason: 'REFUND_ACCOUNT_REQUIRED', accountRequiredAtMs: NOW - HOUR } }),
    },
    {
      name: '같은 항목을 만지는 다른 사슬',
      seed: () => {
        seedUserChain();
        seedRefund({ refundId: OTHER_REFUND, itemIds: [ITEM_ID], kind: 'USER_CANCEL', status: 'REJECTED', failReason: 'PG_REJECTED', attempts: 0, replacesRefundId: null, refundAttempt: 0, firstRefundId: OTHER_REFUND, resolvedAtMs: NOW - HOUR, nextAtMs: null });
      },
    },
    {
      name: '활성 자리(resolved_at 없음)',
      seed: () => {
        seedUserChain();
        orders.refundItems.set(`${OTHER_REFUND}|${ITEM_ID}`, { refundId: OTHER_REFUND, itemId: ITEM_ID, resolvedAtMs: null });
      },
    },
    {
      name: '항목 상태가 READY·CANCELLED가 아님',
      seed: () => {
        seedUserChain();
        orders.items.set(ITEM_ID, { ...orders.items.get(ITEM_ID)!, status: 'SHIPPED' });
      },
    },
    {
      name: '금액 불일치',
      code: 'AMOUNT_MISMATCH',
      seed: () => seedUserChain(),
      body: { amount: AMOUNT - 1 },
    },
    {
      name: '사슬 첫 ID 불일치',
      seed: () => seedUserChain(),
      body: { cancellationId: '0195f3a0-0000-7000-8000-00000000c999' },
    },
    {
      name: '주문 ID 불일치',
      seed: () => seedUserChain(),
      body: { orderId: '0195f3a0-0000-7000-8000-00000000b999' },
    },
    {
      name: '없는 환급 행',
      code: 'REFUND_NOT_FOUND',
      seed: () => seedUserChain(),
      refundId: '0195f3a0-0000-7000-8000-00000000c999',
      body: { cancellationId: '0195f3a0-0000-7000-8000-00000000c999' },
    },
  ];

  test.each(confirmRejected)('P-T80 ⑬ $name 이면 eligible:false/409이고 쓰기·payment 호출이 0이다', async ({ name, code, seed, refundId, body }) => {
    seed();
    const id = refundId ?? R2;
    const before = snapshot();
    const checked = await check(id, { action: 'RECORD_PG_REFUND', ...(body ?? {}) });
    expect(checked.statusCode, `${name}: ${checked.payload}`).toBe(200);
    expect(json(checked).eligible, name).toBe(false);
    if (code) expect(json(checked).code, name).toBe(code);
    else expect(typeof json(checked).code, name).toBe('string');
    const res = await confirm(id, body ?? {});
    expect(res.statusCode, `${name}: ${res.payload}`).toBe(409);
    expect(snapshot(), name).toBe(before);
    expect(payments.calls.cancel, name).toEqual([]);
  });

  test('[ASVS v5.0.0-8.3.1] P-T80 ⑬ 내부 토큰·호출자 머리가 틀리면 401/403이고 쓰기가 0이다', async () => {
    seedUserChain();
    const before = snapshot();
    const body = { approvalId: OPS_APPROVAL, requestedBy: REQUESTER, approvedBy: APPROVER, orderId: ORDER_ID, cancellationId: R1, attempt: 1, amount: AMOUNT };
    const url = `/internal/v1/shop/refund-ops/merch-refunds/${R2}/refund-confirmations`;
    const noToken = await svc.http.inject({ method: 'POST', url, headers: { 'content-type': 'application/json', 'x-peaket-caller': 'ops-svc' }, payload: JSON.stringify(body) });
    expect([401, 403]).toContain(noToken.statusCode);
    expect([401, 403]).toContain((await post(url, body, { 'x-peaket-internal-token': 'wrong' })).statusCode);
    expect((await post(url, body, { 'x-peaket-caller': 'core-svc' })).statusCode).toBe(403);
    expect(snapshot()).toBe(before);
    expect(payments.calls.cancel).toEqual([]);
  });
});
