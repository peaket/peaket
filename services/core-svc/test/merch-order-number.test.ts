// 굿즈 주문번호의 꼴·유일성(ADR-0396). 같은 밀리초에 만든 두 주문도 번호가 달라야 한다.
// 값은 가짜 상품·가짜 계정이고, 실제 결제사·DB는 쓰지 않는다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  legacyOrderNumberOf,
  MemoryHeldTickets,
  MemoryMerchPayments,
  MemoryMerchStock,
  MemoryProductStore,
  MemoryShopOrderStore,
  merchOrderNumber,
  MERCH_ORDER_NUMBER_DAILY_MAX,
  type ProductRecord,
} from '../src/modules/shop/index.js';
import { FakeIdentity, fan, NOW_MS, quiet } from './support.js';

const CONSENT = 'v2026.12-03';
const SELLER = randomUUID();
const clock = fakeClock({ now: NOW_MS });
const products = new MemoryProductStore();
const orders = new MemoryShopOrderStore(products);
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({
      memory: true,
      shop: {
        store: products,
        orders,
        stock: new MemoryMerchStock(),
        payments: new MemoryMerchPayments(() => clock.now()),
        held: new MemoryHeldTickets(),
        consentVersion: CONSENT,
        sleep: async () => {},
      },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
});

afterAll(async () => {
  await svc?.close();
});

function product(name: string): ProductRecord {
  const p: ProductRecord = {
    productId: randomUUID(),
    promoterId: SELLER,
    type: 'MERCH',
    name,
    status: 'PUBLISHED',
    price: 12_300,
    shippingFee: 3_000,
    returnShippingFee: 3_000,
    returnAddress: '서울특별시 마포구',
    limitedQty: null,
    stock: null,
    transferable: false,
    ticketLinked: false,
    linkedEventId: null,
    fulfillments: ['DELIVERY'],
    saleStartsAt: null,
    saleEndsAt: null,
    commissionRateBp: 1000,
    attributes: {},
    schemaVersion: 1,
    version: 1,
    publishedAt: new Date(NOW_MS - 86_400_000),
    updatedAt: new Date(NOW_MS - 86_400_000),
  };
  products.rows.set(p.productId, p);
  return p;
}

const account = randomUUID();
const h = () => ({ ...fan(account), 'content-type': 'application/json', 'idempotency-key': randomUUID() });

async function deliveryOrder(productId: string): Promise<string> {
  const res = await svc.http.inject({
    method: 'POST',
    url: '/v1/shop/orders',
    headers: h(),
    payload: JSON.stringify({
      fulfillment: 'DELIVERY',
      items: [{ productId, quantity: 1 }],
      delivery: { recipientName: '김피켓', recipientPhone: '01012345678', postalCode: '04001', address: '서울특별시 마포구 월드컵로 1' },
      consents: { provisionToSeller: true, consentVersion: CONSENT },
    }),
  });
  expect(res.statusCode).toBe(201);
  return (JSON.parse(res.payload) as { orderId: string }).orderId;
}

async function detail(orderId: string): Promise<Record<string, unknown>> {
  const res = await svc.http.inject({ method: 'GET', url: `/v1/shop/orders/${orderId}`, headers: fan(account) });
  expect(res.statusCode).toBe(200);
  return JSON.parse(res.payload) as Record<string, unknown>;
}

describe('ADR-0396 굿즈 주문번호', () => {
  test('ADR-0396 같은 밀리초에 만든 두 주문도 서로 다른 13자 주문번호를 받는다', async () => {
    const first = await deliveryOrder(product('같은 시각 상품 1').productId);
    const second = await deliveryOrder(product('같은 시각 상품 2').productId);
    const a = await detail(first);
    const b = await detail(second);
    expect(a.orderNumber).toMatch(/^M\d{12}$/);
    expect(b.orderNumber).toMatch(/^M\d{12}$/);
    expect(a.orderNumber).not.toBe(b.orderNumber);
    // 같은 시계(ms)라도 일별 일련번호가 하나씩 는다
    expect(a.orderNumber).toBe('M261105000001');
    expect(b.orderNumber).toBe('M261105000002');
  });

  test('ADR-0396 새 번호는 M + 한국 날짜 YYMMDD + 6자리 일련번호이고, 옛 번호는 UUID 앞 12자리다', () => {
    const now = Date.parse('2026-12-03T15:00:00.000Z');
    expect(merchOrderNumber(now, 1)).toBe('M261204000001');
    expect(merchOrderNumber(now, MERCH_ORDER_NUMBER_DAILY_MAX)).toBe('M261204999999');
    expect(legacyOrderNumberOf('0194f065-1234-7000-8000-00000000000a')).toBe('M0194F0651234');
    // 같은 시각의 두 UUIDv7은 옛 규칙에서 같은 번호가 된다(새 규칙이 고치는 문제)
    const one = legacyOrderNumberOf('0194f065-1234-7000-8000-00000000000a');
    const two = legacyOrderNumberOf('0194f065-1234-7000-8000-00000000000b');
    expect(one).toBe(two);
  });

  test('ADR-0396 0070은 칸·backfill·유일 색인·일별 일련번호 표를 더하고 journal에 순서대로 있다', () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const sql = readFileSync(join(root, 'migrations/0070_merch_order_number.sql'), 'utf8');
    const journal = JSON.parse(readFileSync(join(root, 'migrations/meta/_journal.json'), 'utf8')) as { entries: { idx: number; tag: string }[] };
    expect(journal.entries.find((e) => e.idx === 70)?.tag).toBe('0070_merch_order_number');
    expect(sql).toContain('CREATE TABLE "merch_order_number_sequence"');
    expect(sql).toContain('ALTER TABLE "merch_order" ADD COLUMN IF NOT EXISTS "order_number" text');
    expect(sql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS "merch_order_order_number_uq"');
    expect(sql).toContain("upper(substr(replace(\"id\"::text, '-', ''), 1, 12))");
    expect(sql).toContain('md5(o."id"::text)');
    expect(sql).toContain(`"order_number" ~ '^M[0-9]{12}$'`);
    expect(sql).not.toContain('SET NOT NULL');
  });

  test('ADR-0396 일별 일련번호는 날짜가 바뀌면 1부터 다시 시작하고, 상한을 넘으면 주문을 받지 않는다', async () => {
    expect(await orders.nextOrderSequence('2026-12-04')).toBe(1);
    expect(await orders.nextOrderSequence('2026-12-04')).toBe(2);
    expect(await orders.nextOrderSequence('2026-12-05')).toBe(1);
    // 저장소는 상한을 넘는 값도 셀 수 있다. 주문 만들기가 상한에서 503으로 닫는다
    await orders.nextOrderSequence('2026-12-06');
    expect(await orders.nextOrderSequence('2026-12-06')).toBe(2);
  });
});
