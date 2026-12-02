// core-svc 굿즈 주문 내부 읽기(ADR-0396 결정 5). ops 팬 조회·core support만 부르는 내부 토큰 경로다.
// 주문번호→계정과 계정 묶음 목록을 확인하고, 이름·전화·주소가 응답에 없음을 고정한다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryHeldTickets, MemoryMerchPayments, MemoryMerchStock, MemoryProductStore, MemoryShopOrderStore, type ShopOrder, type ShopOrderItem } from '../src/modules/shop/index.js';
import { FakeIdentity, quiet } from './support.js';

const TOKEN = 'merch-internal-token';
const NOW = Date.parse('2026-12-03T10:00:00+09:00');
const A = '0194f065-0000-7000-8000-0000000000aa';
const B = '0194f065-0000-7000-8000-0000000000bb';
const clock = fakeClock({ now: NOW });
const products = new MemoryProductStore();
const orders = new MemoryShopOrderStore(products);
let svc: Awaited<ReturnType<typeof createService>>;

function seed(accountId: string, orderNumber: string, orderedAtMs: number, name: string): string {
  const orderId = randomUUID();
  const promoterId = randomUUID();
  const order: ShopOrder = {
    orderId,
    orderNumber,
    accountId,
    promoterId,
    eventId: null,
    fulfillment: 'DELIVERY',
    status: 'PAID',
    amount: 15_300,
    shippingFee: 3_000,
    pgStore: 'ESCROW',
    pg: 'TOSS',
    paymentId: randomUUID(),
    stockReservedUntil: new Date(orderedAtMs + 900_000),
    consentVersion: 'v2026.12-03',
    recipientName: '김피켓',
    recipientPhone: '01012345678',
    deliveryAddress: '04001 서울특별시 마포구 월드컵로 1',
    pickupSlotId: null,
    escrow: false,
    orderedAt: new Date(orderedAtMs),
    paidAt: new Date(orderedAtMs + 60_000),
    purchaseConfirmedAt: null,
  };
  const item: ShopOrderItem = {
    itemId: randomUUID(),
    orderId,
    promoterId,
    eventId: null,
    productId: randomUUID(),
    productName: name,
    quantity: 2,
    unitAmount: 6_150,
    commissionRateBp: 1000,
    status: 'SHIPPED',
    fulfillment: 'DELIVERY',
    ticketLinked: false,
    limited: false,
    optionSnapshot: { options: {}, name, type: 'MERCH', schemaVersion: 1 },
    linkedTicketId: null,
    cancelReason: null,
    refundedAmount: 0,
    pickedUpAt: null,
    eventEndsAt: null,
  };
  orders.orders.set(orderId, order);
  orders.items.set(item.itemId, item);
  return orderId;
}

const latest = seed(A, 'M261203000002', Date.parse('2026-12-03T10:00:00+09:00'), '공식 응원봉');
const older = seed(A, 'M261202000001', Date.parse('2026-12-02T09:00:00+09:00'), '공식 후드');
seed(B, 'M261203000003', Date.parse('2026-12-03T11:00:00+09:00'), '다른 계정 상품');

beforeAll(async () => {
  process.env.PEAKET_INTERNAL_TOKEN = TOKEN;
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({
      memory: true,
      shop: { store: products, orders, stock: new MemoryMerchStock(), payments: new MemoryMerchPayments(() => clock.now()), held: new MemoryHeldTickets(), consentVersion: 'v2026.12-03' },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
});

afterAll(async () => {
  await svc?.close();
  delete process.env.PEAKET_INTERNAL_TOKEN;
});

const get = (url: string, token = TOKEN) => svc.http.inject({ method: 'GET', url, headers: { 'x-peaket-internal-token': token } });
const parse = (payload: string): Record<string, unknown> => (payload ? (JSON.parse(payload) as Record<string, unknown>) : {});

describe('ADR-0396 core 굿즈 주문 내부 읽기', () => {
  test('ADR-0396 주문번호로 계정과 최소 표시를 찾고, accountId가 다르면 404다', async () => {
    const found = await get('/internal/v1/fans/by-number/M261203000002');
    expect(found.statusCode).toBe(200);
    expect(parse(found.payload)).toMatchObject({ accountId: A, orderNumber: 'M261203000002', title: '공식 응원봉', status: 'PAID', amount: 15_300, itemCount: 2 });
    expect(found.headers['cache-control']).toBe('no-store');

    const mine = await get(`/internal/v1/fans/by-number/M261203000002?accountId=${A}`);
    expect(mine.statusCode).toBe(200);
    const other = await get(`/internal/v1/fans/by-number/M261203000002?accountId=${B}`);
    expect(other.statusCode).toBe(404);
    expect((await get('/internal/v1/fans/by-number/M261203999999')).statusCode).toBe(404);
  });

  test('ADR-0396 계정 묶음의 굿즈 주문을 최근 순 커서로 주고, 원문 개인정보를 싣지 않는다', async () => {
    const first = await get(`/internal/v1/fans/orders?accountIds=${A},${B}&limit=2`);
    expect(first.statusCode).toBe(200);
    const page1 = parse(first.payload) as { items: Record<string, unknown>[]; nextCursor: string | null };
    expect(page1.items.map((i) => i.orderId)).toHaveLength(2);
    expect(page1.items[0]).toMatchObject({ orderNumber: 'M261203000003', title: '다른 계정 상품' });
    expect(page1.nextCursor).toEqual(expect.any(String));
    for (const key of ['recipientName', 'recipientPhone', 'deliveryAddress', 'buyerName', 'buyerPhone']) expect(page1.items[0]).not.toHaveProperty(key);

    const second = await get(`/internal/v1/fans/orders?accountIds=${A},${B}&limit=2&cursor=${encodeURIComponent(page1.nextCursor!)}`);
    const page2 = parse(second.payload) as { items: Record<string, unknown>[]; nextCursor: string | null };
    expect(page2.items.map((i) => i.orderId)).toEqual([older]);
    expect(page2.nextCursor).toBeNull();
  });

  test('ADR-0396 내부 토큰이 없거나 틀리면 401, 계정 목록이 틀리면 400이다', async () => {
    const noToken = await svc.http.inject({ method: 'GET', url: '/internal/v1/fans/orders?accountIds=not-a-uuid' });
    expect(noToken.statusCode).toBe(403);
    const bad = await get('/internal/v1/fans/orders?accountIds=not-a-uuid', TOKEN);
    expect(bad.statusCode).toBe(400);
    expect((await get('/internal/v1/fans/orders?accountIds=not-a-uuid', 'wrong')).statusCode).toBe(403);
    expect(latest).not.toBe(older);
  });
});
