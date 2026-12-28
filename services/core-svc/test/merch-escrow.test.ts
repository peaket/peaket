// 결제대금예치 맞추기: 송장 알리기, 배송 완료와 구매 확정 반영(P-T92, J-T53, ADR-0632, POL-014, settlement §4.5). SQL은 실제 DB에서 본다.
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import {
  awaitsPurchaseConfirmation,
  type EscrowShipment,
  type EscrowSnapshot,
  MemoryMerchEscrowStore,
  MemoryProductStore,
  MemoryShopOrderStore,
  MerchEscrow,
  type MerchOrderItemRecord,
  type MerchOrderRecord,
  resolveCancelItems,
  resolveReturnItems,
  settlementBasisDate,
  type ShopOrder,
  type ShopOrderItem,
} from '../src/modules/shop/index.js';

const NOW = Date.parse('2026-12-28T10:00:00+09:00');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PROMOTER = randomUUID();

function setup(statuses: ShopOrderItem['status'][] = ['SHIPPED', 'READY'], more: Partial<ShopOrder> = {}) {
  const clock = fakeClock({ now: NOW });
  const orders = new MemoryShopOrderStore(new MemoryProductStore());
  const order: ShopOrder = {
    orderId: randomUUID(), orderNumber: 'M261228000001', accountId: randomUUID(), promoterId: PROMOTER, eventId: null, fulfillment: 'DELIVERY', status: 'PAID', amount: 22_500, shippingFee: 2_500, pgStore: 'ESCROW', pg: 'TOSS',
    paymentId: randomUUID(), stockReservedUntil: new Date(NOW), consentVersion: 'v1', recipientName: '김피켓', recipientPhone: '01012345678', deliveryAddress: '서울', pickupSlotId: null, escrow: false, orderedAt: new Date(NOW), paidAt: new Date(NOW), purchaseConfirmedAt: null,
    ...more,
  };
  orders.orders.set(order.orderId, order);
  const items = statuses.map((status, n): ShopOrderItem => {
    const isSent = status !== 'READY';
    const item: ShopOrderItem = {
      itemId: `0000000${n}-0000-7000-8000-${randomUUID().slice(24)}`, orderId: order.orderId, promoterId: PROMOTER, eventId: null, productId: randomUUID(), productName: `상품 ${n}`, quantity: 1, unitAmount: 10_000, commissionRateBp: 1_000,
      status, fulfillment: 'DELIVERY', ticketLinked: false, limited: false, optionSnapshot: { options: {}, name: '상품', type: 'MERCH', schemaVersion: 1 }, linkedTicketId: null, cancelReason: null, refundedAmount: 0, pickedUpAt: null, eventEndsAt: null,
      shippedAt: isSent ? new Date(NOW - DAY) : null, deliveredAt: null, trackingNo: isSent ? `CJ:12345678901${n}` : null,
    };
    orders.items.set(item.itemId, item);
    return item;
  });
  const calls: { orderId: string; shipments: readonly EscrowShipment[] }[] = [];
  const pg = { answer: { state: 'IN_PROGRESS', shipments: [] } as EscrowSnapshot | Error };
  const logs: string[] = [];
  const escrow = {
    sync: async (orderId: string, shipments: readonly EscrowShipment[]) => {
      calls.push({ orderId, shipments });
      if (pg.answer instanceof Error) throw pg.answer;
      return pg.answer;
    },
  };
  const loop = new MerchEscrow({ store: new MemoryMerchEscrowStore(orders), escrow, clock, logger: { warn: (x: object) => void logs.push(String((x as { kind: string }).kind)) } });
  const detail = () => ({ order: orders.orders.get(order.orderId)!, items: items.map((i) => orders.items.get(i.itemId)!) });
  return { clock, items, calls, pg, logs, loop, detail };
}

describe('P-T92 결제대금예치 맞추기', () => {
  test('P-T92 ① 보낸 상품의 송장만 알리고, 배송이 끝난 상품은 그때를 받은 때로 적는다. 진행 중이면 한 시간 뒤에 다시 본다', async () => {
    const s = setup();
    expect(await s.loop.tick()).toEqual({ synced: 1, failed: 0 });
    expect(s.calls[0]!.shipments).toEqual([{ itemId: s.items[0]!.itemId, productId: s.items[0]!.productId, carrier: 'CJ', trackingNumber: '123456789010', shippedAtMs: NOW - DAY }]);
    expect(s.detail().order).toMatchObject({ escrow: true, purchaseConfirmedAt: null });
    s.clock.advance(HOUR - 1);
    expect(await s.loop.tick()).toEqual({ synced: 0, failed: 0 });
    s.clock.advance(1);
    s.pg.answer = { state: 'IN_PROGRESS', shipments: [{ itemId: s.items[0]!.itemId, completedAtMs: NOW }] };
    await s.loop.tick();
    expect(s.detail().items.map((i) => [i.status, i.deliveredAt])).toEqual([['DELIVERED', new Date(NOW)], ['READY', null]]);
  });

  test('P-T92 ② 구매를 확정하면 더 보지 않고, 배송 기록이 없던 상품은 확정한 때 받은 것으로 본다. 반품 중인 상품의 상태는 그대로 둔다', async () => {
    const s = setup(['SHIPPED', 'RETURN_REQUESTED']);
    s.pg.answer = { state: 'CONFIRMED', confirmedAtMs: NOW - HOUR, shipments: [] };
    await s.loop.tick();
    expect(s.detail().order).toMatchObject({ escrow: true, purchaseConfirmedAt: new Date(NOW - HOUR) });
    expect(s.detail().items.map((i) => [i.status, i.deliveredAt])).toEqual([['DELIVERED', new Date(NOW - HOUR)], ['RETURN_REQUESTED', new Date(NOW - HOUR)]]);
    s.clock.advance(30 * DAY);
    expect(await s.loop.tick()).toEqual({ synced: 0, failed: 0 });
  });

  test('P-T92 ③ 예치를 고르지 않은 주문은 한 번만 묻고, 그 뒤로 일부만 취소·반품할 수 있다. 묻기 전과 예치를 고른 주문은 전체만 된다', async () => {
    const s = setup();
    const cancelOne = () => resolveCancelItems(s.detail(), [s.items[1]!.itemId], undefined, NOW);
    const returnOne = () => resolveReturnItems(s.detail(), [s.items[0]!.itemId], 'CHANGE_OF_MIND', undefined, NOW);
    expect(cancelOne).toThrow(expect.objectContaining({ type: 'escrow-partial-not-allowed' }));
    s.pg.answer = { state: 'NOT_USED', shipments: [] };
    await s.loop.tick();
    expect(cancelOne().amount).toBe(10_000);
    expect(returnOne()).toHaveLength(1);
    s.clock.advance(30 * DAY);
    expect(await s.loop.tick()).toEqual({ synced: 0, failed: 0 });
    const chosen = setup();
    await chosen.loop.tick();
    expect(awaitsPurchaseConfirmation(chosen.detail().order)).toBe(true);
  });

  test('P-T92 ④ 답을 못 들으면 아무것도 바꾸지 않고 10분 뒤에 다시 한다. 결제 전이거나 모두 취소한 주문은 묻지 않는다', async () => {
    const s = setup();
    s.pg.answer = new Error('결제사 멈춤');
    expect(await s.loop.tick()).toEqual({ synced: 0, failed: 1 });
    expect(s.detail().order.escrowCheckedAt).toBeUndefined();
    s.clock.advance(10 * 60_000 - 1);
    expect((await s.loop.tick()).failed).toBe(0);
    s.clock.advance(1);
    expect((await s.loop.tick()).failed).toBe(1);
    for (const none of [setup(['READY'], { status: 'CREATED' }), setup(['CANCELLED', 'REFUNDED']), setup(['SHIPPED'], { pgStore: 'STANDARD' })]) expect(await none.loop.tick()).toEqual({ synced: 0, failed: 0 });
  });

  test('P-T92 ⑤ 결제사가 송장을 받지 않거나, 구매자가 취소를 신청했거나, 모르는 취소가 있으면 사람이 볼 기록을 남긴다', async () => {
    for (const [answer, kind] of [
      [{ state: 'IN_PROGRESS', shipments: [{ itemId: 'x', rejectedCode: 'INVALID_CARRIER_CODE' }] }, 'merch-escrow-shipment-rejected'],
      [{ state: 'CANCEL_REQUESTED', shipments: [] }, 'merch-escrow-cancel-requested'],
      [{ state: 'CANCELED', shipments: [] }, 'merch-escrow-canceled'],
    ] as [EscrowSnapshot, string][]) {
      const s = setup();
      s.pg.answer = answer;
      await s.loop.tick();
      expect(s.logs).toEqual([kind]);
    }
  });
});

describe('J-T53 택배 굿즈의 정산 기준일', () => {
  // type-escape: 기준일 계산이 보는 칸만 채운다
  const item = { ticketLinked: false, fulfillment: 'DELIVERY', status: 'SHIPPED', shippedAt: new Date('2026-12-01T03:00:00Z'), deliveredAt: null, returnResolvedAt: null } as unknown as MerchOrderItemRecord;
  const order = { status: 'PAID', pg: 'TOSS', pgStore: 'ESCROW', purchaseConfirmedAt: null, escrow: false, escrowCheckedAt: new Date() } as unknown as MerchOrderRecord;

  test('J-T53 ① 예치를 고른 주문은 구매 확정일이고, 확정 전이거나 골랐는지 모르면 정산하지 않는다', () => {
    expect(settlementBasisDate(item, { ...order, escrow: true })).toBeNull();
    expect(settlementBasisDate(item, { ...order, escrowCheckedAt: null })).toBeNull();
    expect(settlementBasisDate(item, { ...order, escrow: true, purchaseConfirmedAt: new Date('2026-12-07T16:00:00Z') })).toBe('2026-12-08');
  });

  test('J-T53 ② 예치를 고르지 않은 주문은 받은 날부터 7일이 지난 다음 날, 배송 기록이 없으면 보낸 날부터 15일째에 정산한다', () => {
    expect(settlementBasisDate({ ...item, deliveredAt: new Date('2026-12-03T03:00:00Z') }, order)).toBe('2026-12-11');
    expect(settlementBasisDate(item, order)).toBe('2026-12-16');
  });
});
