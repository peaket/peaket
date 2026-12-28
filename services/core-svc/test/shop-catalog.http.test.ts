// 팬 굿즈 상품 목록·상세 HTTP 시험(openapi listShopProducts·getShopProduct, LCH-010, FR-015, SCR-015).
// 계약: 커서·type·linkedEventId, 판매 상태 계산, 상세 200/404, 재고 원문·판매자 내부 값 미노출, 계약 밖 쿼리 400.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  FixedCommissionRate,
  MemoryMerchStock,
  MemoryProductEventDirectory,
  MemoryProductStore,
  MemoryProductTypeDirectory,
  MemoryPublicProductStore,
  MemoryShopOrderStore,
} from '../src/modules/shop/index.js';
import { FakeIdentity, NOW_MS, quiet } from './support.js';

const TENANT = randomUUID();
const OTHER = randomUUID();
const EVENT = randomUUID();
const store = new MemoryProductStore();
const publicStore = new MemoryPublicProductStore(store);
const orders = new MemoryShopOrderStore(store);
const directory = new MemoryProductEventDirectory();
const identity = new FakeIdentity();
const types = new MemoryProductTypeDirectory();
const stock = new MemoryMerchStock();
let svc: Awaited<ReturnType<typeof createService>>;

const seller = (promoterId: string, legalName: string, over: Record<string, unknown> = {}) => ({
  promoterId,
  legalName,
  representative: '김대표',
  address: '서울특별시 마포구 월드컵로 1',
  phone: '02-1234-5678',
  email: 'seller@example.com',
  businessRegNo: '123-45-67890',
  mailOrderReportNo: '2026-서울-1234',
  exemptionBasis: null,
  ...over,
});

beforeAll(async () => {
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({
      memory: true,
      shop: { store, publicStore, orders, directory, commission: new FixedCommissionRate(1000), types, stock },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW_MS }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
});

beforeEach(() => {
  store.rows.clear();
  orders.slots.clear();
  directory.rows.clear();
  directory.events.set(EVENT, { promoterId: TENANT, productionId: EVENT, title: '공연', startsAt: new Date('2026-12-24T10:00:00.000Z'), endsAt: new Date('2026-12-24T12:00:00.000Z'), isCancelled: false });
  publicStore.sellers.clear();
  publicStore.eventStarts.clear();
  publicStore.sellers.set(TENANT, seller(TENANT, '(주)피켓공연'));
  publicStore.sellers.set(OTHER, seller(OTHER, '(주)다른공연'));
  publicStore.eventStarts.set(EVENT, new Date('2026-12-24T10:00:00.000Z'));
});

const headers = (tenant = TENANT) => ({ ...identity.partner(tenant), 'content-type': 'application/json' });
const body = (over: Record<string, unknown> = {}) => ({
  type: 'MERCH',
  name: 'LUMEN 공식 응원봉',
  price: 45000,
  shippingFee: 3000,
  returnShippingFee: 3000,
  returnAddress: '서울특별시 마포구 반품창고 99',
  ticketLinked: false,
  linkedEventId: null,
  limitedQty: null,
  fulfillments: ['DELIVERY', 'PICKUP'],
  transferable: false,
  status: 'PUBLISHED',
  pickupSlots: [{ eventId: EVENT, startsAt: '2026-12-24T08:00:00.000Z', endsAt: '2026-12-24T10:00:00.000Z' }],
  attributes: { perAccountLimit: 2, options: [{ name: '색상', values: ['인디고', '화이트'] }] },
  ...over,
});
const create = (over: Record<string, unknown> = {}, tenant = TENANT) =>
  svc.http.inject({ method: 'POST', url: '/v1/partner/products', headers: { ...headers(tenant), 'idempotency-key': randomUUID() }, payload: JSON.stringify(body(over)) });
const createId = async (over: Record<string, unknown> = {}) => {
  const res = await create(over);
  expect(res.statusCode, res.payload).toBe(201);
  return String(JSON.parse(res.payload).productId);
};
const list = (qs = '') => svc.http.inject({ method: 'GET', url: `/v1/shop/products${qs}` });
const get = (id: string) => svc.http.inject({ method: 'GET', url: `/v1/shop/products/${id}` });

describe('팬 굿즈 상품(LCH-010)', () => {
  test('① 목록 기본·커서: 게시 상품만 커서로 나누고 nextCursor로 이어 읽는다', async () => {
    for (const name of ['가 상품', '나 상품', '다 상품']) await createId({ name });

    const first = await list('?limit=2');
    expect(first.statusCode).toBe(200);
    const page1 = JSON.parse(first.payload) as { items: { productId: string }[]; nextCursor: string | null };
    expect(page1.items).toHaveLength(2);
    expect(typeof page1.nextCursor).toBe('string');

    const second = await list(`?limit=2&cursor=${encodeURIComponent(page1.nextCursor!)}`);
    expect(second.statusCode).toBe(200);
    const page2 = JSON.parse(second.payload) as { items: { productId: string }[]; nextCursor: string | null };
    expect(page2.items).toHaveLength(1);
    expect(page2.nextCursor).toBeNull();
    expect(new Set([...page1.items, ...page2.items].map((i) => i.productId)).size).toBe(3);

    // 계약의 기본 limit은 20이다. 세 건은 한 장에 다 온다.
    const all = JSON.parse((await list()).payload) as { items: { productId: string }[] };
    expect(all.items).toHaveLength(3);

    // 모양이 틀린 커서는 500이 아니라 처음부터 읽는다(불투명 커서, guidelines §3).
    for (const raw of ['9000000000000000:not-a-uuid', '1700000000000:not-a-uuid']) {
      const forged = await list(`?limit=2&cursor=${Buffer.from(raw).toString('base64url')}`);
      expect(forged.statusCode, raw).toBe(200);
      expect((JSON.parse(forged.payload) as { items: unknown[] }).items, raw).toHaveLength(2);
    }
  });

  test('② type 필터: 그 유형의 상품만 주고, 택배를 받지 않으면 shippingFee는 null이다', async () => {
    await createId({ name: '굿즈', type: 'MERCH' });
    await createId({ name: '주차권', type: 'PARKING', fulfillments: ['WALLET'], attributes: { vehicleNotice: '경차는 지하 2층' } });

    const merch = JSON.parse((await list('?type=MERCH')).payload) as { items: { name: string; type: string }[] };
    expect(merch.items.map((i) => i.name)).toEqual(['굿즈']);

    const parking = JSON.parse((await list('?type=PARKING')).payload) as { items: Record<string, unknown>[] };
    expect(parking.items).toHaveLength(1);
    expect(parking.items[0]).toMatchObject({ name: '주차권', type: 'PARKING', shippingFee: null, fulfillments: ['WALLET'] });
  });

  test('③ linkedEventId 필터: 그 회차에 연동된 부가 상품만 주고 회차 시작을 싣는다', async () => {
    const linkedId = await createId({ name: '회차 부가 상품', ticketLinked: true, linkedEventId: EVENT, fulfillments: ['WALLET'], attributes: {} });
    await createId({ name: '일반 상품' });

    const page = JSON.parse((await list(`?linkedEventId=${EVENT}`)).payload) as { items: Record<string, unknown>[] };
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ productId: linkedId, linkedEventId: EVENT, linkedEventStartsAt: '2026-12-24T10:00:00.000Z' });

    const none = JSON.parse((await list(`?linkedEventId=${randomUUID()}`)).payload) as { items: unknown[] };
    expect(none.items).toEqual([]);

    // UUID가 아닌 값은 어떤 상품과도 같지 않다(500이 아니라 빈 쪽)
    const malformed = await list('?linkedEventId=not-a-uuid');
    expect(malformed.statusCode).toBe(200);
    expect((JSON.parse(malformed.payload) as { items: unknown[] }).items).toEqual([]);
  });

  test('④ 상태 계산: 판매 전=UPCOMING, 판매 중=ON_SALE, 판매 끝=ENDED, 품절=SOLD_OUT', async () => {
    await createId({ name: '판매 전', saleStartsAt: '2027-01-01T00:00:00.000Z' });
    await createId({ name: '판매 중' });
    await createId({ name: '판매 끝', saleEndsAt: '2020-01-01T00:00:00.000Z' });
    const soldOutId = await createId({ name: '품절', limitedQty: 0 });

    const page = JSON.parse((await list()).payload) as { items: { name: string; saleStatus: string }[] };
    const byName = new Map(page.items.map((i) => [i.name, i.saleStatus]));
    expect(byName.get('판매 전')).toBe('UPCOMING');
    expect(byName.get('판매 중')).toBe('ON_SALE');
    expect(byName.get('판매 끝')).toBe('ENDED');
    expect(byName.get('품절')).toBe('SOLD_OUT');

    const detail = JSON.parse((await get(soldOutId)).payload) as { saleStatus: string };
    expect(detail.saleStatus).toBe('SOLD_OUT');
  });

  test('⑤ 상세 200: 옵션·수령 방식·수령 시간대·판매 기간·한도·교환/환불 안내·판매자 정보', async () => {
    const id = await createId({
      name: 'LUMEN 공식 응원봉',
      limitedQty: 10,
      transferable: true,
      saleStartsAt: '2026-11-01T00:00:00.000Z',
      saleEndsAt: '2026-12-31T00:00:00.000Z',
    });
    // 유형 스키마 밖이지만 계약이 attributes에 둔다고 적은 공개 키와, 공개하면 안 되는 내부 키를 함께 둔다.
    store.rows.get(id)!.attributes = {
      ...store.rows.get(id)!.attributes,
      imageUrl: 'https://img.peaket.test/lumen.png',
      imageAlt: 'LUMEN 응원봉',
      ticketHoldersOnly: true,
      queueRequired: true,
      descriptionText: '공식 응원봉입니다',
    };
    const future = randomUUID();
    orders.slots.set(future, { slotId: future, productId: id, eventId: EVENT, startsAt: new Date('2026-12-24T10:00:00.000Z'), endsAt: new Date('2026-12-24T12:00:00.000Z'), ticketHoldersOnly: false });
    const ended = randomUUID();
    orders.slots.set(ended, { slotId: ended, productId: id, eventId: EVENT, startsAt: new Date('2026-10-01T10:00:00.000Z'), endsAt: new Date('2026-10-01T12:00:00.000Z'), ticketHoldersOnly: false });

    const res = await get(id);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=0, s-maxage=5');
    const d = JSON.parse(res.payload) as Record<string, unknown>;
    expect(d).toMatchObject({
      productId: id,
      type: 'MERCH',
      name: 'LUMEN 공식 응원봉',
      imageUrl: 'https://img.peaket.test/lumen.png',
      imageAlt: 'LUMEN 응원봉',
      price: 45000,
      shippingFee: 3000,
      fulfillments: ['DELIVERY', 'PICKUP'],
      sellerName: '(주)피켓공연',
      saleStatus: 'ON_SALE',
      limitedQuantity: 10,
      remainingQuantity: 10,
      perAccountLimit: 2,
      ticketHoldersOnly: true,
      linkedEventId: null,
      linkedEventStartsAt: null,
      queueRequired: true,
      descriptionText: '공식 응원봉입니다',
      schemaVersion: 1,
      saleStartsAt: '2026-11-01T00:00:00.000Z',
      saleEndsAt: '2026-12-31T00:00:00.000Z',
      returnShippingFee: 3000,
      transferable: true,
      pickupSlots: [{ pickupSlotId: future, eventId: EVENT, startsAt: '2026-12-24T10:00:00.000Z', endsAt: '2026-12-24T12:00:00.000Z', ticketHoldersOnly: false }],
      seller: {
        legalName: '(주)피켓공연',
        representative: '김대표',
        address: '서울특별시 마포구 월드컵로 1',
        phone: '02-1234-5678',
        email: 'seller@example.com',
        businessRegNo: '123-45-67890',
        mailOrderReportNo: '2026-서울-1234',
      },
    });
    expect(d.options).toEqual([{ name: '색상', values: ['인디고', '화이트'] }]);
    expect(d.attributes).toMatchObject({ perAccountLimit: 2, imageUrl: 'https://img.peaket.test/lumen.png', ticketHoldersOnly: true });
    // 끝난 시간대는 빼고 시작이 이른 순서로 준다(여기서는 미래 하나만 남는다)
    expect(d.pickupSlots).toEqual([expect.objectContaining({ pickupSlotId: future })]);
  });

  test('⑥ 없는 상품·초안·숨김은 같은 404 not-found다', async () => {
    const draftId = await createId({ name: '초안', status: 'DRAFT' });
    const hiddenId = await createId({ name: '숨김' });
    const hidden = await svc.http.inject({
      method: 'PATCH',
      url: `/v1/partner/products/${hiddenId}`,
      headers: { ...headers(), 'if-match': '"1"' },
      payload: JSON.stringify({ status: 'HIDDEN' }),
    });
    expect(hidden.statusCode).toBe(200);
    const missing = await get(randomUUID());
    expect(missing.statusCode).toBe(404);
    expect(String(JSON.parse(missing.payload).type)).toContain('not-found');
    expect((await get('not-a-uuid')).statusCode).toBe(404);
    expect((await get(draftId)).statusCode).toBe(404);
    expect((await get(hiddenId)).statusCode).toBe(404);

    const page = JSON.parse((await list()).payload) as { items: { productId: string }[] };
    expect(page.items).toEqual([]);
  });

  test('⑦ 응답에 재고 원문·판매자 내부 값이 없다', async () => {
    const id = await createId({ name: '내부 값 확인', limitedQty: 5 });
    const row = store.rows.get(id)!;
    row.attributes = { ...row.attributes, internalNote: '판매자 내부 메모', costPrice: 12000, stock: 999 };

    const item = (JSON.parse((await list()).payload) as { items: Record<string, unknown>[] }).items[0]!;
    const detail = JSON.parse((await get(id)).payload) as Record<string, unknown>;
    const forbidden = ['promoterId', 'commissionRateBp', 'returnAddress', 'stock', 'stockRemaining', 'stockTotal', 'version', 'publishedAt', 'updatedAt', 'status'];
    for (const body of [item, detail]) {
      for (const key of forbidden) expect(body, key).not.toHaveProperty(key);
    }

    const summaryKeys = [
      'productId', 'type', 'name', 'imageUrl', 'imageAlt', 'price', 'shippingFee', 'fulfillments', 'sellerName', 'saleStatus',
      'limitedQuantity', 'remainingQuantity', 'perAccountLimit', 'linkedEventId', 'linkedEventStartsAt',
    ];
    for (const key of summaryKeys) expect(item, key).toHaveProperty(key);
    expect(detail).not.toHaveProperty('pickupSlots');
    expect(detail.attributes).not.toHaveProperty('internalNote');
    expect(detail.attributes).not.toHaveProperty('costPrice');
    expect(detail.attributes).not.toHaveProperty('stock');

    const text = JSON.stringify([item, detail]);
    expect(text).not.toContain('판매자 내부 메모');
    expect(text).not.toContain('12000');
    expect(text).not.toContain('서울특별시 마포구 반품창고 99');
    expect(text).not.toContain('promoterId');
  });

  test('⑧ 계약 밖 쿼리는 400이다(type·linkedEventId·cursor·limit만 받는다)', async () => {
    for (const qs of ['?status=ON_SALE', '?sort=price', '?page=2', '?fields=name', '?q=응원봉', '?limit=0', '?limit=101', '?limit=abc', `?type=${'x'.repeat(33)}`]) {
      const res = await list(qs);
      expect(res.statusCode, qs).toBe(400);
    }
  });
});
