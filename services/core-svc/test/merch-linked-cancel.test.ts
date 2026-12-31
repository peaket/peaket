// 공연·표 취소와 판매자 공급 곤란으로 시작하는 굿즈 환급(ADR-0674 결정 4~7, docs/planning/03 §1.4·§2.13 I2).
// 진짜 MerchLinkedCancel·MerchSellerCancel·SystemRefunds·TicketEndedHandler와 메모리 저장소를 쓰고 결제사만 대역이다.
// PostgreSQL의 조건부 쓰기와 겹침은 test-int/shop-linked-cancel.int.test.ts가 본다.
import { fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, test } from 'vitest';
import {
  MemoryMerchPayments,
  MemoryProductStore,
  MemoryShopOrderStore,
  MerchLinkedCancel,
  MerchSellerCancel,
  type ShopOrder,
  type ShopOrderItem,
  SystemRefunds,
  TicketEndedHandler,
} from '../src/modules/shop/index.js';

const NOW = Date.parse('2026-11-20T03:00:00.000Z');
const HOUR = 3_600_000;
const EVENT = randomUUID();
const PROMOTER = randomUUID();
const ENTRY_OPENS = new Date(NOW + 48 * HOUR);

let clock: ReturnType<typeof fakeClock>;
let store: MemoryShopOrderStore;
let payments: MemoryMerchPayments;
let refunds: SystemRefunds;
let linked: MerchLinkedCancel;
let logs: Record<string, unknown>[];

beforeEach(() => {
  clock = fakeClock({ now: NOW });
  store = new MemoryShopOrderStore(new MemoryProductStore());
  store.eventEntries.set(EVENT, ENTRY_OPENS);
  payments = new MemoryMerchPayments();
  logs = [];
  const line = (o: object) => void logs.push(o as Record<string, unknown>);
  refunds = new SystemRefunds({ store, payments, clock, logger: { info: line, warn: line, error: line } });
  linked = new MerchLinkedCancel({ store, refunds });
});

type OrderOptions = Partial<Pick<ShopOrder, 'fulfillment' | 'eventId' | 'shippingFee' | 'status' | 'escrow'>> & { items?: Partial<Pick<ShopOrderItem, 'quantity' | 'unitAmount' | 'status' | 'linkedTicketId' | 'cancelReason'>>[] };

function placed({ items = [{}], fulfillment = 'WALLET', eventId = EVENT, shippingFee = 0, status = 'PAID', escrow = false }: OrderOptions = {}) {
  const orderId = randomUUID();
  const rows = items.map(
    (i): ShopOrderItem => ({
      itemId: randomUUID(),
      orderId,
      promoterId: PROMOTER,
      eventId,
      productId: randomUUID(),
      productName: '주차권',
      quantity: 1,
      unitAmount: 20_000,
      commissionRateBp: 1000,
      status: 'READY',
      fulfillment,
      ticketLinked: fulfillment === 'WALLET',
      limited: false,
      optionSnapshot: { options: {}, name: '주차권', type: 'PARKING', schemaVersion: 1 },
      linkedTicketId: null,
      cancelReason: null,
      refundedAmount: 0,
      pickedUpAt: null,
      eventEndsAt: null,
      ...i,
    }),
  );
  const order: ShopOrder = {
    orderId,
    orderNumber: 'M261120000001',
    accountId: randomUUID(),
    promoterId: PROMOTER,
    eventId,
    fulfillment,
    status,
    amount: rows.reduce((sum, i) => sum + i.quantity * i.unitAmount, 0) + shippingFee,
    shippingFee,
    pgStore: escrow ? 'ESCROW' : 'STANDARD',
    pg: 'SIMULATOR',
    paymentId: randomUUID(),
    stockReservedUntil: new Date(NOW),
    consentVersion: null,
    recipientName: null,
    recipientPhone: null,
    deliveryAddress: null,
    pickupSlotId: null,
    escrow,
    orderedAt: new Date(NOW - 24 * HOUR),
    paidAt: new Date(NOW - 24 * HOUR),
    purchaseConfirmedAt: null,
  };
  store.orders.set(orderId, order);
  for (const i of rows) store.items.set(i.itemId, i);
  return { orderId, paymentId: order.paymentId!, itemIds: rows.map((i) => i.itemId) };
}
const states = (itemIds: readonly string[]) => itemIds.map((id) => [store.items.get(id)!.status, store.items.get(id)!.cancelReason, store.items.get(id)!.refundedAmount]);
const paid = () => payments.calls.cancel.map((c) => [c.paymentId, c.amount, c.reason]);

describe('P-T58 ADR-0674 회차가 취소되면', () => {
  test('P-T58 ADR-0674 그 회차의 부가 상품과 현장 수령 굿즈를 전액 환급하고, 다른 회차와 택배는 그대로 둔다', async () => {
    const addon = placed();
    const pickup = placed({ fulfillment: 'PICKUP', items: [{ quantity: 2 }] });
    const other = placed({ eventId: randomUUID() });
    const delivery = placed({ fulfillment: 'DELIVERY', eventId: null, shippingFee: 3_000 });
    expect(await linked.cancelledEvents()).toEqual({ orders: 0 });

    store.cancelledEvents.add(EVENT);
    expect(await linked.cancelledEvents()).toEqual({ orders: 2 });
    expect(states([...addon.itemIds, ...pickup.itemIds])).toEqual([
      ['REFUNDED', 'EVENT_CANCELLED', 20_000],
      ['REFUNDED', 'EVENT_CANCELLED', 40_000],
    ]);
    expect(states([...other.itemIds, ...delivery.itemIds]).map(([s]) => s)).toEqual(['READY', 'READY']);
    expect(paid().sort()).toEqual([[addon.paymentId, 20_000, 'EVENT_CANCELLED'], [pickup.paymentId, 40_000, 'EVENT_CANCELLED']].sort());
    expect(await linked.cancelledEvents()).toEqual({ orders: 0 });
  });

  test('P-T58 ADR-0674 이미 받은 굿즈와 결제가 끝나지 않은 주문은 건드리지 않는다', async () => {
    const received = placed({ fulfillment: 'PICKUP', items: [{ status: 'PICKED_UP' }] });
    const unpaid = placed({ status: 'CREATED' });
    store.cancelledEvents.add(EVENT);
    expect(await linked.cancelledEvents()).toEqual({ orders: 0 });
    expect(states([...received.itemIds, ...unpaid.itemIds]).map(([s]) => s)).toEqual(['PICKED_UP', 'READY']);
    expect(paid()).toEqual([]);
  });

  test('P-T58 ADR-0674 결제사가 답하지 않으면 항목은 취소로 두고, 10분 뒤 같은 취소 번호로 다시 불러 끝낸다', async () => {
    const { itemIds } = placed();
    store.cancelledEvents.add(EVENT);
    payments.cancelOutcomes.push('UNKNOWN');
    await linked.cancelledEvents();
    expect(states(itemIds)).toEqual([['CANCELLED', 'EVENT_CANCELLED', 0]]);

    clock.advance(10 * 60_000 - 1);
    expect(await refunds.retry()).toEqual({ retried: 0 });
    clock.advance(1);
    expect(await refunds.retry()).toEqual({ retried: 1 });
    expect(states(itemIds)).toEqual([['REFUNDED', 'EVENT_CANCELLED', 20_000]]);
    expect(new Set(payments.calls.cancel.map((c) => c.cancellationId)).size).toBe(1);
  });
});

describe('V-T35 ADR-0674 표가 취소되면', () => {
  const TICKET = randomUUID();

  test('V-T35 ADR-0674 그 표의 부가 상품만 환급하고, 같은 사건을 다시 받아도 한 번이다', async () => {
    const mine = placed({ items: [{ linkedTicketId: TICKET }, { linkedTicketId: TICKET, quantity: 2 }] });
    const others = placed({ items: [{ linkedTicketId: randomUUID() }] });
    await linked.ticketCancelled(TICKET, NOW);
    await linked.ticketCancelled(TICKET, NOW);
    expect(states(mine.itemIds)).toEqual([
      ['REFUNDED', 'TICKET_CANCELLED', 20_000],
      ['REFUNDED', 'TICKET_CANCELLED', 40_000],
    ]);
    expect(states(others.itemIds).map(([s]) => s)).toEqual(['READY']);
    expect(paid()).toEqual([[mine.paymentId, 60_000, 'TICKET_CANCELLED']]);
  });

  test.each([
    ['입장 시작 1밀리초 전', -1, 'REFUNDED'],
    ['입장 시작 시각', 0, 'READY'],
  ])('V-T35 ADR-0674 %s의 취소면 %s', async (_name, offset, status) => {
    const { itemIds } = placed({ items: [{ linkedTicketId: TICKET }] });
    await linked.ticketCancelled(TICKET, ENTRY_OPENS.getTime() + offset);
    expect(states(itemIds).map(([s]) => s)).toEqual([status]);
  });

  test('V-T35 P-T58 ADR-0674 표를 취소한 뒤에 입금된 부가 상품도 다음 바퀴에 전액 환급하고, 다른 표의 상품은 그대로 둔다', async () => {
    const waiting = placed({ status: 'AWAITING_DEPOSIT', items: [{ linkedTicketId: TICKET }] });
    const others = placed({ items: [{ linkedTicketId: randomUUID() }] });
    await linked.ticketCancelled(TICKET, NOW);
    expect(await linked.endedTickets()).toEqual({ orders: 0 });
    expect(paid()).toEqual([]);

    await store.applyPaid(waiting.orderId, { paymentId: waiting.paymentId, pg: 'SIMULATOR', approvedAtMs: NOW + HOUR });
    expect(await linked.endedTickets()).toEqual({ orders: 1 });
    expect(await linked.endedTickets()).toEqual({ orders: 0 });
    expect(states(waiting.itemIds)).toEqual([['REFUNDED', 'TICKET_CANCELLED', 20_000]]);
    expect(states(others.itemIds).map(([s]) => s)).toEqual(['READY']);
    expect(paid()).toEqual([[waiting.paymentId, 20_000, 'TICKET_CANCELLED']]);
  });

  test('V-T35 ADR-0674 입장이 시작된 뒤 취소한 표의 주문은 나중에 입금돼도 환급하지 않는다', async () => {
    const waiting = placed({ status: 'AWAITING_DEPOSIT', items: [{ linkedTicketId: TICKET }] });
    await linked.ticketCancelled(TICKET, ENTRY_OPENS.getTime());
    await store.applyPaid(waiting.orderId, { paymentId: waiting.paymentId, pg: 'SIMULATOR', approvedAtMs: ENTRY_OPENS.getTime() + 1 });
    expect(await linked.endedTickets()).toEqual({ orders: 0 });
    expect(states(waiting.itemIds).map(([s]) => s)).toEqual(['READY']);
  });

  test('V-T35 ADR-0674 소비자는 취소·무효 사건만 처리하고, 발권·입장 사건은 건너뛰며, 모양이 틀리면 던진다', async () => {
    const calls: unknown[] = [];
    const values = new Map<string, Record<string, unknown>>();
    const handler = new TicketEndedHandler({ ticketCancelled: async (...args) => void calls.push(args) }, { read: async (v: Uint8Array) => values.get(Buffer.from(v).toString())! } as never);
    const receive = async (name: string, value: Record<string, unknown>) => {
      values.set(name, value);
      const record = await handler.decode({ topic: 'trade.tickets', partition: 0, offset: '0', key: EVENT, value: Buffer.from(name), headers: {}, timestamp: '0' } as never);
      await handler.handle(record);
      return record;
    };
    const occurredAt = '2026-11-20T03:00:00.000Z';
    for (const type of ['REFUNDED', 'VOIDED']) await receive(type, { ticketId: TICKET, type, occurredAt, eventKey: randomUUID() });
    for (const type of ['ISSUED', 'ENTRY_SCANNED']) expect((await receive(type, { ticketId: TICKET, type, occurredAt, eventKey: randomUUID() })).kind).toBe('skip');
    expect(calls).toEqual([
      [TICKET, NOW],
      [TICKET, NOW],
    ]);
    await expect(receive('broken', { type: 'REFUNDED' })).rejects.toThrow(RangeError);
  });
});

describe('P-T61 ADR-0674 판매자가 보낼 수 없으면', () => {
  const seller = () => new MerchSellerCancel({ store, refunds });

  test('P-T61 ADR-0674 남은 상품을 모두 취소하면 처음 배송비까지, 일부만 취소하면 그 상품 값만 돌려준다', async () => {
    const o = placed({ fulfillment: 'DELIVERY', eventId: null, shippingFee: 3_000, items: [{ unitAmount: 12_000 }, { unitAmount: 5_000, quantity: 2 }] });
    const [first, second] = o.itemIds as [string, string];
    expect(await seller().run(PROMOTER, o.orderId, [first])).toEqual({ itemIds: [first], refundAmount: 12_000, status: 'REFUNDED' });
    expect(await seller().run(PROMOTER, o.orderId)).toEqual({ itemIds: [second], refundAmount: 13_000, status: 'REFUNDED' });
    expect(payments.calls.cancel.reduce((sum, c) => sum + c.amount, 0)).toBe(25_000);
  });

  test('P-T61 ADR-0674 답을 잃고 다시 보내면 지금 상태를 주고 두 번 환급하지 않는다', async () => {
    const o = placed({ fulfillment: 'DELIVERY', eventId: null });
    payments.cancelOutcomes.push('CANCEL_PENDING');
    expect(await seller().run(PROMOTER, o.orderId, o.itemIds)).toMatchObject({ refundAmount: 20_000, status: 'REFUND_PENDING' });
    expect(await seller().run(PROMOTER, o.orderId, o.itemIds)).toEqual({ itemIds: o.itemIds, refundAmount: 0, status: 'REFUND_PENDING' });
    expect(payments.calls.cancel).toHaveLength(1);
  });

  test.each([
    ['다른 파트너의 주문', { promoter: randomUUID() }, 404],
    ['이미 보낸 상품', { items: [{ status: 'SHIPPED' as const }] }, 409],
    ['팬이 먼저 취소한 상품', { items: [{ status: 'REFUNDED' as const, cancelReason: 'USER_CANCEL' }] }, 409],
    ['결제대금예치 주문의 일부', { escrow: true, items: [{}, {}], onlyFirst: true }, 409],
  ])('[ASVS v5.0.0-8.2.2] P-T61 ADR-0674 %s은 거절하고 환급하지 않는다', async (_name, o, status) => {
    const { promoter = PROMOTER, onlyFirst = false, ...order } = o as OrderOptions & { promoter?: string; onlyFirst?: boolean };
    const made = placed({ fulfillment: 'DELIVERY', eventId: null, ...order });
    await expect(seller().run(promoter, made.orderId, onlyFirst ? made.itemIds.slice(0, 1) : made.itemIds)).rejects.toMatchObject({ status });
    expect(payments.calls.cancel).toEqual([]);
  });
});
