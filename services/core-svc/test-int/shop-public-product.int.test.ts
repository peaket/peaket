// 팬 상품 공개 저장소의 Drizzle 어댑터 통합 시험(openapi listShopProducts·getShopProduct, LCH-010, FR-015).
// 실제 PostgreSQL 18에서 core_app 역할로 product·product_stock·promoter·event를 한 번에 읽는지, 게시(PUBLISHED)한 행만 주는지 본다.
import { createDatabase, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { event, place, production, promoter } from '../src/modules/catalog/adapters/db/schema.js';
import { DrizzlePublicProductStore } from '../src/modules/shop/adapters/db/drizzle-public-product-store.js';
import { product, productStock } from '../src/modules/shop/adapters/db/schema.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

let pg: PostgresContainer;
let admin: Database;
let appDb: Database;
let store: DrizzlePublicProductStore;

const PROMOTER = randomUUID();
const PLACE = randomUUID();
const PRODUCTION = randomUUID();
const EVENT = randomUUID();
const ON_SALE = randomUUID();
const LINKED = randomUUID();
const DRAFT = randomUUID();
const HIDDEN = randomUUID();

const at = (iso: string) => new Date(iso);

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-shop-public-int', max: 2 });
  appDb = await loginFor(admin, pg, 'core_app_shop_public', 'core_app', 2);
  store = new DrizzlePublicProductStore(appDb);

  await admin.db.insert(promoter).values({
    id: PROMOTER,
    legalName: '(주)피켓공연',
    representative: '김대표',
    address: '서울특별시 마포구 월드컵로 1',
    phone: '02-1234-5678',
    email: 'seller@example.com',
    businessRegNo: '123-45-67890',
    mailOrderReportNo: '2026-서울-1234',
  });
  await admin.db.insert(place).values({ id: PLACE, name: '피켓홀', address: '서울 어딘가 1', region: '서울', createdBy: PROMOTER });
  await admin.db.insert(production).values({
    id: PRODUCTION,
    promoterId: PROMOTER,
    placeId: PLACE,
    title: '겨울 콘서트',
    genre: '콘서트',
    saleReview: 'APPROVED',
    saleApprovedAt: at('2026-11-20T00:00:00.000Z'),
  });
  await admin.db.insert(event).values({
    id: EVENT,
    productionId: PRODUCTION,
    promoterId: PROMOTER,
    venueId: null,
    openAt: at('2026-12-01T03:00:00.000Z'),
    startsAt: at('2026-12-24T10:00:00.000Z'),
    endsAt: at('2026-12-24T12:30:00.000Z'),
  });

  const row = (id: string, o: Partial<typeof product.$inferInsert> = {}): typeof product.$inferInsert => ({
    id,
    promoterId: PROMOTER,
    type: 'MERCH',
    schemaVersion: 1,
    name: 'LUMEN 공식 응원봉',
    status: 'PUBLISHED',
    price: 45000,
    shippingFee: 3000,
    returnShippingFee: 3000,
    returnAddress: '서울특별시 마포구 반품창고 99',
    limitedQty: null,
    transferable: false,
    ticketLinked: false,
    linkedEventId: null,
    fulfillments: ['DELIVERY', 'PICKUP'],
    saleStartsAt: null,
    saleEndsAt: null,
    commissionRateBp: 1000,
    attributes: { perAccountLimit: 2 },
    version: 1,
    publishedAt: at('2026-11-01T00:00:00.000Z'),
    updatedAt: at('2026-11-04T00:00:00.000Z'),
    ...o,
  });
  await admin.db.insert(product).values([
    row(ON_SALE, { limitedQty: 5 }),
    row(LINKED, { type: 'PARKING', name: '주차권', fulfillments: ['WALLET'], ticketLinked: true, linkedEventId: EVENT, updatedAt: at('2026-11-05T00:00:00.000Z') }),
    row(DRAFT, { status: 'DRAFT', updatedAt: at('2026-11-06T00:00:00.000Z') }),
    row(HIDDEN, { status: 'HIDDEN', updatedAt: at('2026-11-07T00:00:00.000Z') }),
  ]);
  await admin.db.insert(productStock).values({ productId: ON_SALE, stock: 4, updatedAt: at('2026-11-04T00:00:00.000Z') });
});
afterAll(async () => {
  await appDb?.close();
  await admin?.close();
  pg?.stop();
});

describe('DrizzlePublicProductStore', () => {
  test('게시한 상품만 수정 시각 최신 순으로 주고 판매자 상호·연결 회차 시작을 함께 읽는다', async () => {
    const page = await store.listPublic({ limit: 10 });
    expect(page.items.map((r) => r.product.productId)).toEqual([LINKED, ON_SALE]);
    expect(page.nextCursor).toBeNull();
    expect(page.items[0]).toMatchObject({
      seller: { promoterId: PROMOTER, legalName: '(주)피켓공연', representative: '김대표', email: 'seller@example.com' },
      linkedEventStartsAt: at('2026-12-24T10:00:00.000Z'),
    });
    expect(page.items[1]?.linkedEventStartsAt).toBeNull();
  });

  test('type·linkedEventId로 거르고, UUID가 아닌 연결 회차는 빈 쪽이다', async () => {
    expect((await store.listPublic({ limit: 10, type: 'PARKING' })).items.map((r) => r.product.productId)).toEqual([LINKED]);
    expect((await store.listPublic({ limit: 10, linkedEventId: EVENT })).items.map((r) => r.product.productId)).toEqual([LINKED]);
    expect((await store.listPublic({ limit: 10, linkedEventId: randomUUID() })).items).toEqual([]);
    expect((await store.listPublic({ limit: 10, linkedEventId: 'not-a-uuid' })).items).toEqual([]);
  });

  test('커서로 다음 장을 이어 읽고 같은 상품을 다시 주지 않는다', async () => {
    const first = await store.listPublic({ limit: 1 });
    expect(first.items).toHaveLength(1);
    expect(typeof first.nextCursor).toBe('string');
    const second = await store.listPublic({ limit: 1, cursor: first.nextCursor! });
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    expect(second.items[0]!.product.productId).not.toBe(first.items[0]!.product.productId);
  });

  test('상세는 게시한 행만 주고 남은 수량·판매자 신원정보를 읽는다. 초안·숨김·모양이 틀린 ID는 없다', async () => {
    const found = await store.findPublic(ON_SALE.toUpperCase());
    expect(found?.product).toMatchObject({ productId: ON_SALE, status: 'PUBLISHED', limitedQty: 5, stock: 4 });
    expect(found?.seller).toMatchObject({ legalName: '(주)피켓공연', businessRegNo: '123-45-67890', mailOrderReportNo: '2026-서울-1234' });
    expect(await store.findPublic(DRAFT)).toBeUndefined();
    expect(await store.findPublic(HIDDEN)).toBeUndefined();
    expect(await store.findPublic('not-a-uuid')).toBeUndefined();
    expect(await store.findPublic(randomUUID())).toBeUndefined();
  });
});
