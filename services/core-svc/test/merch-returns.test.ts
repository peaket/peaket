// 반품의 환급·분쟁·지연과 반품 배송비(P-T86, ADR-0628, ADR-0539, planning/03 §2.13 I11~I15, POL-016 §1.4). SQL은 test-int/shop-returns.int.test.ts가 본다.
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import {
  type CancelOutcome,
  DeliveryDetails,
  MemoryMerchPartnerStore,
  MemoryMerchPayments,
  MemoryMerchReturnStore,
  MemoryProductStore,
  MemoryShopOrderStore,
  MerchOrdersRead,
  MerchPartner,
  MerchRefundRetry,
  MerchReturn,
  MerchReturns,
  mayBeLateRefund,
  itemViewOf,
  type ReturnBody,
  type ReturnUpdate,
  type ShopOrder,
  type ShopOrderItem,
} from '../src/modules/shop/index.js';
import { returnRefundOf } from '../src/modules/shop/domain/merch-partner.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-28T10:07:13.417+09:00');
const CONSENT = '2026-10-30';
const FEE = 3_000;
const SHIPPING = 2_500;
const PROMOTER = randomUUID();

/** 현장에서 받은 상품을 거둘 곳 */
const PICKUP = { pickup: { recipientName: '박수거', postalCode: '04524', address: '서울 중구 세종대로 110', addressDetail: '3층' }, consents: { provisionToSeller: true, consentVersion: CONSENT } };

interface Line {
  price?: number;
  quantity?: number;
  status?: ShopOrderItem['status'];
}

function shop(o: { lines?: Line[]; order?: Partial<ShopOrder>; item?: Partial<ShopOrderItem> } = {}) {
  const clock = fakeClock({ now: NOW });
  const products = new MemoryProductStore();
  const orders = new MemoryShopOrderStore(products);
  const payments = new MemoryMerchPayments();
  const lines = o.lines ?? [{}];
  const goods = lines.reduce((s, l) => s + (l.price ?? 10_000) * (l.quantity ?? 1), 0);
  const order: ShopOrder = {
    orderId: randomUUID(), orderNumber: 'M261228000001', accountId: randomUUID(), promoterId: PROMOTER, eventId: null, fulfillment: 'DELIVERY', status: 'PAID',
    amount: goods + SHIPPING, shippingFee: SHIPPING, pgStore: 'STANDARD', pg: 'TOSS', paymentId: randomUUID(), stockReservedUntil: new Date(NOW), consentVersion: 'v1',
    recipientName: '김피켓', recipientPhone: '01012345678', deliveryAddress: '서울', pickupSlotId: null, escrow: false, orderedAt: new Date(NOW - 5 * DAY), paidAt: new Date(NOW - 5 * DAY), purchaseConfirmedAt: null,
    ...o.order,
  };
  orders.orders.set(order.orderId, order);
  const items = lines.map((l, n) => {
    const productId = randomUUID();
    // type-escape: 이 시험은 상품의 반품 배송비만 쓴다
    products.rows.set(productId, { productId, promoterId: PROMOTER, returnShippingFee: FEE, returnAddress: '판매자 창고' } as never);
    const item: ShopOrderItem = {
      itemId: `0000000${n}-0000-7000-8000-${randomUUID().slice(24)}`, orderId: order.orderId, promoterId: PROMOTER, eventId: null, productId, productName: `상품 ${n}`, quantity: l.quantity ?? 1, unitAmount: l.price ?? 10_000,
      commissionRateBp: 1_000, status: l.status ?? 'DELIVERED', fulfillment: order.fulfillment, ticketLinked: false, limited: false, optionSnapshot: { options: {}, name: '상품', type: 'MERCH', schemaVersion: 1 },
      linkedTicketId: null, cancelReason: null, refundedAmount: 0, pickedUpAt: null, eventEndsAt: null, shippedAt: new Date(NOW - 3 * DAY), deliveredAt: new Date(NOW - DAY),
      ...o.item,
    };
    orders.items.set(item.itemId, item);
    return item;
  });
  const store = new MemoryMerchReturnStore(orders);
  const warnings: object[] = [];
  const logger = { info: () => {}, warn: (x: object) => void warnings.push(x), error: () => {} };
  const returns = new MerchReturns({ store, clock, logger });
  const partnerStore = new MemoryMerchPartnerStore(orders);
  const partner = new MerchPartner({ store: partnerStore, clock });
  const delivery = new DeliveryDetails({ consentVersion: CONSENT, logger, accountPhones: { phoneOf: async () => ({ status: 'OK', phone: '010-1234-5678' }) } });
  const read = new MerchOrdersRead({ store: orders, payments, clock, refunds: store });
  const once = (operation: string) => ({ accountRef: order.accountId, operation, key: randomUUID(), requestHash: Buffer.alloc(32) }) as never;
  const retry = new MerchRefundRetry({ store: orders, payments, clock, logger });
  return {
    clock, order, items, orders, payments, store, returns, partnerStore, warnings,
    ask: (n: number[], reason: 'CHANGE_OF_MIND' | 'DEFECT_OR_MISMATCH' = 'CHANGE_OF_MIND', pickup: Partial<ReturnBody> = order.fulfillment === 'PICKUP' ? PICKUP : {}) => new MerchReturn({ store: orders, read, delivery, clock }).run(order.accountId, order.orderId, { itemIds: n.map((i) => items[i]!.itemId), reason, ...pickup }, once('RETURN_MERCH_ORDER')),
    sendInvoice: (n: number, trackingNo: string, version = items[n]!.version ?? 1) => partner.returnShipment(PROMOTER, items[n]!.itemId, { carrier: 'CJ', trackingNo }, `"${version}"`),
    listed: async () => (await partner.items(PROMOTER, { limit: 50 })).items,
    address: () => partner.delivery(PROMOTER, { accountId: randomUUID(), sessionId: randomUUID(), role: 'partner_member', clientIp: '127.0.0.1' }, order.orderId),
    arrive: (n: number, buyerPaidShipping = false) => partner.confirmArrival(PROMOTER, items[n]!.itemId, { buyerPaidShipping }, once('RETURN_MERCH_ORDER')),
    reject: (n: number) => partner.rejectArrival(PROMOTER, items[n]!.itemId, { reasonCode: 'DAMAGED_BY_BUYER', evidence: '모서리가 찢어짐' }, once('RETURN_MERCH_ORDER')),
    settle: async (outcome: CancelOutcome = 'CANCELLED') => {
      payments.cancel = async () => outcome;
      await returns.tick();
      return retry.tick();
    },
    refunds: () => [...orders.refunds.values()].map((r) => ({ amount: r.amount, returnFee: r.returnFee, items: r.itemIds.length, status: r.status })),
    status: (n: number) => orders.items.get(items[n]!.itemId)!.status,
    detail: () => read.get(order.accountId, order.orderId),
    updates: async () => (await store.updatesSince(clock.now() - DAY, 100)).map((u: ReturnUpdate) => u.result),
  };
}

describe('P-T86 도착을 확인한 반품의 환급', () => {
  test('P-T86 ① 단순 변심은 처음 배송비까지 돌려주고 반품 배송비만 뺀다. 두 번 돌아도 환급은 하나다', async () => {
    const s = shop();
    await s.ask([0]);
    expect(await s.returns.tick()).toEqual({ refunds: 0, cases: 0 });
    await s.arrive(0);
    await s.settle();
    await s.settle();
    expect(s.refunds()).toEqual([{ amount: 10_000 + SHIPPING - FEE, returnFee: FEE, items: 1, status: 'CANCELLED' }]);
    expect(s.status(0)).toBe('REFUNDED');
    expect((await s.detail()).refunds).toMatchObject([{ refundAmount: 9_500, deductedShippingFee: FEE, status: 'REFUNDED', refundAccountRequired: false }]);
  });

  test('P-T86 ② 상품 이상·설명과 다름과, 구매자가 택배비를 낸 반품은 빼지 않는다', async () => {
    const defect = shop();
    await defect.ask([0], 'DEFECT_OR_MISMATCH');
    await defect.arrive(0);
    await defect.settle();
    expect(defect.refunds()).toMatchObject([{ amount: 12_500, returnFee: 0 }]);
    // 한 상자로 온 두 상품 가운데 하나에서만 알려도 상자 전체에 적용한다
    const paid = shop({ lines: [{}, {}, {}] });
    await paid.ask([0, 1]);
    await paid.arrive(0, true);
    await paid.arrive(1);
    await paid.settle();
    expect(paid.refunds()).toMatchObject([{ amount: 20_000, returnFee: 0 }]);
  });

  test('P-T86 ③ 한 상자로 보낸 상품을 따로 확인해도 배송비는 한 번만 빼고, 따로 요청한 반품은 저마다 뺀다', async () => {
    const s = shop({ lines: [{}, {}, {}, {}] });
    await s.ask([0, 1]);
    await s.arrive(0);
    await s.settle();
    await s.arrive(1);
    await s.settle();
    expect(s.refunds().map((r) => [r.amount, r.returnFee])).toEqual([[7_000, FEE], [10_000, 0]]);
    s.clock.advance(1_000);
    await s.ask([2]);
    await s.arrive(2);
    await s.settle();
    expect(s.refunds().at(-1)).toMatchObject({ amount: 7_000, returnFee: FEE });
  });

  test('P-T86 ④ 반품 배송비가 더 커도 0원은 취소할 수 없어 1원을 남긴다', async () => {
    const s = shop({ lines: [{ price: 1_000 }, {}] });
    await s.ask([0]);
    await s.arrive(0);
    await s.settle();
    expect(s.refunds()).toMatchObject([{ amount: 1, returnFee: 999 }]);
  });

  test('P-T86 ⑤ 구매 확정 전 에스크로는 주문의 모든 상품이 확인될 때까지 기다려 한 번에 환급한다', async () => {
    const s = shop({ lines: [{}, {}], order: { pgStore: 'ESCROW' } });
    await s.ask([0, 1]);
    await s.arrive(0);
    await s.settle();
    expect(s.refunds()).toEqual([]);
    await s.arrive(1);
    await s.settle();
    expect(s.refunds()).toMatchObject([{ amount: 20_000 + SHIPPING - FEE, items: 2 }]);
  });

  test('P-T86 ⑥ 결제사가 계좌를 달라고 하면 항목은 그대로 두고 주문 상세와 소식이 계좌를 묻는다', async () => {
    const s = shop();
    await s.ask([0]);
    await s.arrive(0);
    await s.settle('REFUND_ACCOUNT_REQUIRED');
    await s.settle('REFUND_ACCOUNT_REQUIRED');
    expect(s.status(0)).toBe('RETURN_RECEIVED');
    expect(s.refunds()).toHaveLength(1);
    expect((await s.detail()).refunds).toMatchObject([{ status: 'REFUND_PENDING', refundAccountRequired: true }]);
    expect(await s.updates()).toEqual(['ACCOUNT_REQUIRED']);
    // 결제사가 환급을 거절한 뒤에는 판매자가 반품을 거절할 수 없다
    await expect(s.reject(0)).rejects.toMatchObject({ status: 409, type: 'merch-return-refund-started' });
  });
});

describe('P-T86 거절과 지연을 CS가 판단한다', () => {
  test('P-T86 ⑦ 판매자가 거절하면 CS에 분쟁을 열고, CS가 인정하면 환급한다. 인정한 뒤에는 되돌릴 수 없다', async () => {
    const s = shop();
    await s.ask([0]);
    await s.reject(0);
    expect(s.partnerStore.disputes).toEqual([s.items[0]!.itemId]);
    await s.settle();
    expect(s.refunds()).toEqual([]);
    expect(await s.updates()).toEqual(['REJECTED']);
    expect(await s.returns.find(s.items[0]!.itemId)).toMatchObject({ goodsAmount: 10_000, returnFee: FEE, rejection: { reasonCode: 'DAMAGED_BY_BUYER', evidence: '모서리가 찢어짐' }, decisions: ['ACCEPT', 'DENY'] });
    expect(await s.returns.decide(s.items[0]!.itemId, 'ACCEPT')).toBe('OK');
    expect(await s.returns.decide(s.items[0]!.itemId, 'ACCEPT')).toBe('OK');
    expect(await s.returns.decide(s.items[0]!.itemId, 'DENY')).toBe('CONFLICT');
    await s.settle();
    expect([s.status(0), await s.updates()]).toEqual(['REFUNDED', ['REFUNDED']]);
  });

  test('P-T86 ⑧ 거절이 확정되면 받은 상태로 돌아가고 환급하지 않는다', async () => {
    for (const [fulfillment, back] of [['DELIVERY', 'DELIVERED'], ['PICKUP', 'PICKED_UP']] as const) {
      const s = shop({ order: { fulfillment }, item: { status: back, pickedUpAt: fulfillment === 'PICKUP' ? new Date(NOW - DAY) : null } });
      await s.ask([0]);
      await s.reject(0);
      expect(await s.returns.decide(s.items[0]!.itemId, 'DENY')).toBe('OK');
      expect(await s.returns.decide(s.items[0]!.itemId, 'ACCEPT'), fulfillment).toBe('CONFLICT');
      await s.settle();
      expect([s.status(0), s.refunds(), await s.updates()]).toEqual([back, [], ['DENIED']]);
    }
  });

  test('P-T86 ⑨ 요청 뒤 7일이 지나도 확인이 없으면 CS에 한 번 넘기고, 인정하면 도착한 것으로 보아 환급한다', async () => {
    const s = shop();
    await s.ask([0]);
    s.clock.advance(7 * DAY - 1);
    expect((await s.returns.tick()).cases).toBe(0);
    s.clock.advance(1);
    expect((await s.returns.tick()).cases).toBe(1);
    expect((await s.returns.tick()).cases).toBe(0);
    expect(await s.returns.find(s.items[0]!.itemId)).toMatchObject({ decisions: ['ACCEPT'] });
    expect(await s.returns.decide(s.items[0]!.itemId, 'DENY')).toBe('CONFLICT');
    expect(await s.returns.decide(s.items[0]!.itemId, 'ACCEPT')).toBe('OK');
    await expect(s.reject(0)).rejects.toMatchObject({ status: 409 });
    await s.settle();
    expect(s.status(0)).toBe('REFUNDED');
  });

  test('P-T86 ⑩ 반품을 요청하지 않은 항목은 판단할 수 없고, 알림 하나가 실패해도 나머지를 알린다', async () => {
    const s = shop({ lines: [{}, {}] });
    expect(await s.returns.decide(s.items[0]!.itemId, 'ACCEPT')).toBe('NOT_FOUND');
    expect(await s.returns.find(s.items[0]!.itemId)).toBeUndefined();
    await s.ask([0, 1]);
    await s.reject(0);
    await s.reject(1);
    const told: string[] = [];
    await s.returns.notify({
      returnUpdated: async (u) => {
        if (u.targetId === s.items[0]!.itemId) throw new Error('DB 끊김');
        told.push(u.targetId);
      },
    });
    expect(told).toEqual([s.items[1]!.itemId]);
    expect(s.warnings).toHaveLength(1);
  });
});

describe('P-T89 현장에서 받은 상품의 수거지와 반품 송장', () => {
  const pickedUp = (lines?: Line[]) =>
    shop({ ...(lines ? { lines } : {}), order: { fulfillment: 'PICKUP', recipientName: null, recipientPhone: null, deliveryAddress: null, consentVersion: null }, item: { status: 'PICKED_UP', shippedAt: null, deliveredAt: null, pickedUpAt: new Date(NOW - DAY) } });

  test('P-T89 ① 수거지와 제공 동의가 없으면 받지 않고, 받으면 계정에 등록한 번호와 함께 판매자에게 보인다', async () => {
    const s = pickedUp();
    await expect(s.address()).rejects.toMatchObject({ status: 404 });
    await expect(s.ask([0], 'CHANGE_OF_MIND', {})).rejects.toMatchObject({ status: 422, type: 'return-pickup-required' });
    await expect(s.ask([0], 'CHANGE_OF_MIND', { pickup: PICKUP.pickup })).rejects.toMatchObject({ status: 422, type: 'consent-required' });
    await expect(s.ask([0], 'CHANGE_OF_MIND', { ...PICKUP, consents: { provisionToSeller: true, consentVersion: '2020-01-01' } })).rejects.toMatchObject({ type: 'consent-version-outdated' });
    expect(s.status(0)).toBe('PICKED_UP');
    await s.ask([0]);
    expect(await s.address()).toMatchObject({ recipientName: '박수거', recipientPhone: '01012345678', address: '04524 서울 중구 세종대로 110 3층', retentionEndsAt: null });
    expect((await s.listed())[0]!.recipient).toEqual({ nameMasked: '박*거', phoneMasked: '010-****-5678' });
  });

  test('P-T89 ② 반품이 끝나면 수거지를 더 보이지 않는다', async () => {
    const s = pickedUp();
    await s.ask([0]);
    await s.arrive(0);
    expect(await s.address()).toMatchObject({ recipientName: '박수거' });
    await s.settle();
    expect(s.status(0)).toBe('REFUNDED');
    await expect(s.address()).rejects.toMatchObject({ status: 404 });
    expect((await s.listed())[0]!.recipient).toBeNull();
  });

  test('P-T89 ③ 택배 주문은 배송지로 가므로 보낸 수거지를 버린다', async () => {
    const s = shop();
    await s.ask([0], 'CHANGE_OF_MIND', PICKUP);
    expect(await s.address()).toMatchObject({ recipientName: '김피켓', address: '서울' });
  });

  test('P-T89 ④ 반품 송장은 함께 요청한 상품에 적히고 구매자도 본다. 상태는 그대로고, 옛 판과 도착 뒤에는 받지 않는다', async () => {
    const s = shop({ lines: [{}, {}, {}] });
    await expect(s.sendInvoice(0, '123456789012')).rejects.toMatchObject({ status: 409 });
    await s.ask([0, 1]);
    const old = s.items[0]!.version ?? 1;
    await s.sendInvoice(0, '123456789012');
    expect((await s.detail()).items.map((i) => [i.status, i.returnCarrier, i.returnTrackingNo])).toEqual([
      ['RETURN_REQUESTED', 'CJ', '123456789012'],
      ['RETURN_REQUESTED', 'CJ', '123456789012'],
      ['DELIVERED', null, null],
    ]);
    await expect(s.sendInvoice(0, '999999999999', old)).rejects.toMatchObject({ status: 412 });
    await s.arrive(0);
    await expect(s.sendInvoice(0, '999999999999')).rejects.toMatchObject({ status: 409 });
  });
});

describe('P-T90 기한을 넘긴 환급', () => {
  /** 월요일(2026-12-28)에 도착을 확인하고 days일 뒤에 환급한다 */
  const refundedAfter = async (days: number) => {
    const s = shop({ lines: [{}, {}] });
    await s.ask([0, 1]);
    await s.arrive(0);
    await s.arrive(1);
    s.clock.advance(days * DAY);
    await s.settle();
    return s;
  };

  test('P-T90 ① 받은 날부터 3영업일을 넘긴 환급만 배상 대기 건을 한 번 열고, 건은 환급한 금액과 때를 읽는다', async () => {
    const inTime = await refundedAfter(3);
    expect(await inTime.returns.tick()).toEqual({ refunds: 0, cases: 0 });
    const late = await refundedAfter(4);
    expect(await late.returns.tick()).toEqual({ refunds: 0, cases: 1 });
    expect(await late.returns.tick()).toEqual({ refunds: 0, cases: 0 });
    expect(late.store.lateCases).toHaveLength(1);
    expect(await late.returns.find(late.store.lateCases[0]!)).toMatchObject({ receivedAtMs: NOW, refund: { amount: 20_000 + SHIPPING - FEE, refundedAtMs: NOW + 4 * DAY, waitedForAccount: false }, decisions: [] });
  });

  test('P-T90 ② 주말은 기한에 세지 않는다', () => {
    const friday = Date.parse('2026-12-18T10:00:00+09:00');
    expect([5, 6].map((d) => mayBeLateRefund(friday, friday + d * DAY))).toEqual([false, true]);
  });
});

describe('ADR-0647 판매자 목록은 거절할 수 있는지와 환급의 모습을 서버의 답으로 보인다', () => {
  const rowOf = async (s: ReturnType<typeof shop>) => {
    const [row] = (await s.partnerStore.itemPage({ promoterId: s.items[0]!.promoterId, limit: 10 })).items.filter((x) => x.item.itemId === s.items[0]!.itemId);
    const { status, returnRejectable, returnRefund } = itemViewOf(row!, NOW);
    return [status, returnRejectable, returnRefund];
  };

  test('ADR-0647 ① 요청과 도착 확인 직후에는 거절할 수 있고, 환급을 만들면 못 하며, 거절은 까닭을 말한다', async () => {
    const s = shop();
    await s.ask([0]);
    expect(await rowOf(s)).toEqual(['RETURN_REQUESTED', true, null]);
    await s.arrive(0);
    expect(await rowOf(s)).toEqual(['RETURN_RECEIVED', true, null]);
    await s.settle('REFUND_ACCOUNT_REQUIRED');
    await s.settle('REFUND_ACCOUNT_REQUIRED');
    expect(await rowOf(s)).toEqual(['RETURN_RECEIVED', false, 'WAITING_ACCOUNT']);
    await expect(s.reject(0)).rejects.toMatchObject({ status: 409, type: 'merch-return-refund-started' });
  });

  test('ADR-0647 ② 환급의 모습: 처리 중, 결제사 거절, 끝남, 다시 만든 환급은 마지막 것으로 본다', () => {
    const r = (status: 'REQUESTED' | 'CANCEL_PENDING' | 'CANCELLED' | 'REJECTED', failReason: string | null = null, kind: 'RETURN' | 'USER_CANCEL' = 'RETURN') => ({ kind, status, failReason });
    expect(returnRefundOf([])).toBeNull();
    expect(returnRefundOf([r('CANCEL_PENDING')])).toBe('IN_PROGRESS');
    expect(returnRefundOf([r('REJECTED', 'PG_REJECTED')])).toBe('FAILED');
    expect(returnRefundOf([r('REJECTED', 'REFUND_ACCOUNT_REQUIRED'), r('REQUESTED')])).toBe('IN_PROGRESS');
    expect(returnRefundOf([r('CANCELLED')])).toBeNull();
    expect(returnRefundOf([r('REQUESTED', null, 'USER_CANCEL')])).toBeNull();
  });
});
