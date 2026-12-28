// 반품의 환급·분쟁·지연과 반품 배송비(P-T86, ADR-0628, ADR-0539, planning/03 §2.13 I11~I15, POL-016 §1.4). SQL은 test-int/shop-returns.int.test.ts가 본다.
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import {
  type CancelOutcome,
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
  type ReturnUpdate,
  type ShopOrder,
  type ShopOrderItem,
} from '../src/modules/shop/index.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-28T10:07:13.417+09:00');
const FEE = 3_000;
const SHIPPING = 2_500;
const PROMOTER = randomUUID();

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
  const read = new MerchOrdersRead({ store: orders, payments, clock, refunds: store });
  const once = (operation: string) => ({ accountRef: order.accountId, operation, key: randomUUID(), requestHash: Buffer.alloc(32) }) as never;
  const retry = new MerchRefundRetry({ store: orders, payments, clock, logger });
  return {
    clock, order, items, orders, payments, store, returns, partnerStore, warnings,
    ask: (n: number[], reason: 'CHANGE_OF_MIND' | 'DEFECT_OR_MISMATCH' = 'CHANGE_OF_MIND') => new MerchReturn({ store: orders, read, clock }).run(order.accountId, order.orderId, { itemIds: n.map((i) => items[i]!.itemId), reason }, once('RETURN_MERCH_ORDER')),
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
    await expect(s.reject(0)).rejects.toMatchObject({ status: 409, type: 'merch-item-state-conflict' });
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
