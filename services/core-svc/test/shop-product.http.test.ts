// shop 상품 HTTP 시험(BUILD_ORDER BAT-610 서버 잔여, FR-024, SCR-023).
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { FixedCommissionRate, MemoryMerchStock, MemoryProductEventDirectory, MemoryProductStore, MemoryProductTypeDirectory, MemorySellerReadiness } from '../src/modules/shop/index.js';
import { FakeIdentity, NOW_MS, quiet } from './support.js';

const TENANT = randomUUID();
const OTHER = randomUUID();
const store = new MemoryProductStore();
const directory = new MemoryProductEventDirectory();
const identity = new FakeIdentity();
const types = new MemoryProductTypeDirectory();
const stock = new MemoryMerchStock();
const sellers = new MemorySellerReadiness();
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, shop: { store, directory, commission: new FixedCommissionRate(1000), types, stock, sellers } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW_MS }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
});

const headers = (tenant = TENANT) => ({ ...identity.partner(tenant), 'content-type': 'application/json' });
const body = (over: Record<string, unknown> = {}) => ({
  type: 'MERCH',
  name: 'LUMEN 공식 응원봉',
  price: 45000,
  shippingFee: 3000,
  returnShippingFee: 3000,
  returnAddress: '서울특별시 마포구',
  ticketLinked: false,
  linkedEventId: null,
  limitedQty: 10,
  fulfillments: ['DELIVERY'],
  transferable: false,
  status: 'PUBLISHED',
  // MERCH 판 1 스키마 모양(ADR-0300 결정 1: options는 이름과 고를 값의 목록)
  attributes: { options: [{ name: '색상', values: ['인디고'] }] },
  ...over,
});
const create = (tenant = TENANT, over: Record<string, unknown> = {}) =>
  svc.http.inject({ method: 'POST', url: '/v1/partner/products', headers: { ...headers(tenant), 'idempotency-key': randomUUID() }, payload: JSON.stringify(body(over)) });
const list = (tenant = TENANT, qs = '') => svc.http.inject({ method: 'GET', url: `/v1/partner/products${qs}`, headers: headers(tenant) });
const get = (id: string, tenant = TENANT) => svc.http.inject({ method: 'GET', url: `/v1/partner/products/${id}`, headers: headers(tenant) });
const patch = (id: string, over: Record<string, unknown>, ifMatch?: string, tenant = TENANT) =>
  svc.http.inject({
    method: 'PATCH',
    url: `/v1/partner/products/${id}`,
    headers: { ...headers(tenant), ...(ifMatch ? { 'if-match': ifMatch } : {}) },
    payload: JSON.stringify(over),
  });

describe('파트너 상품', () => {
  test('만들기→목록→하나 보기→고치기, ETag 판이 오른다', async () => {
    const created = await create();
    expect(created.statusCode).toBe(201);
    const p = JSON.parse(created.payload);
    expect(p).toMatchObject({ name: 'LUMEN 공식 응원봉', status: 'ON_SALE', stockRemaining: 10, stockTotal: 10, version: 1 });
    expect(created.headers.etag).toBe('"1"');

    const page = JSON.parse((await list()).payload);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ productId: p.productId, status: 'ON_SALE' });

    const one = await get(p.productId);
    expect(one.statusCode).toBe(200);
    expect(one.headers.etag).toBe('"1"');

    const updated = await patch(p.productId, { price: 39000, status: 'HIDDEN' }, '"1"');
    expect(updated.statusCode).toBe(200);
    expect(JSON.parse(updated.payload)).toMatchObject({ price: 39000, status: 'HIDDEN', version: 2 });
    expect(updated.headers.etag).toBe('"2"');
  });

  test('한정 수량 0은 품절이고, 티켓 연동은 연결 회차가 필요하다', async () => {
    const sold = await create(TENANT, { name: '품절 상품', limitedQty: 0 });
    expect(sold.statusCode).toBe(201);
    expect(JSON.parse(sold.payload).status).toBe('SOLD_OUT');

    const bad = await create(TENANT, { name: '잘못된 부가 상품', ticketLinked: true, linkedEventId: null, fulfillments: ['PICKUP'] });
    expect(bad.statusCode).toBe(422);
    expect(JSON.parse(bad.payload).type).toContain('product-ticket-link-invalid');
  });

  test('판매 기간으로 판매 전·판매 끝을 계산한다', async () => {
    const scheduled = await create(TENANT, { name: '판매 전 상품', saleStartsAt: '2027-01-01T00:00:00.000Z' });
    expect(scheduled.statusCode).toBe(201);
    expect(JSON.parse(scheduled.payload).status).toBe('NOT_STARTED');
    const ended = await create(TENANT, { name: '판매 끝 상품', saleEndsAt: '2020-01-01T00:00:00.000Z' });
    expect(ended.statusCode).toBe(201);
    expect(JSON.parse(ended.payload).status).toBe('ENDED');
  });

  test('고치기도 저장 전 검증을 다시 본다', async () => {
    const created = await create();
    const p = JSON.parse(created.payload);
    const invalid = await patch(p.productId, { ticketLinked: true, linkedEventId: null }, '"1"');
    expect(invalid.statusCode).toBe(422);
    expect(JSON.parse(invalid.payload).type).toContain('product-ticket-link-invalid');
  });

  test('AZ-T2 다른 테넌트 상품은 404이고, If-Match가 없거나 다르면 428·412다', async () => {
    const created = await create();
    const p = JSON.parse(created.payload);
    expect((await get(p.productId, OTHER)).statusCode).toBe(404);
    expect((await patch(p.productId, { name: '몰래' }, undefined, OTHER)).statusCode).toBe(428);
    expect((await patch(p.productId, { name: '몰래' }, '"9"')).statusCode).toBe(412);
  });

  test('상품 상태로 거르고 이름을 찾는다', async () => {
    const page = JSON.parse((await list(TENANT, '?status=HIDDEN&q=응원봉')).payload);
    expect(page.items.every((p: { status: string }) => p.status === 'HIDDEN')).toBe(true);
    expect(page.items.some((p: { name: string }) => p.name.includes('응원봉'))).toBe(true);
  });

  test('판매 승인 전 초안은 목록에서 DRAFT다', async () => {
    const draft = await create(TENANT, { name: '초안 상품', status: 'DRAFT' });
    expect(draft.statusCode).toBe(201);
    expect(JSON.parse(draft.payload).status).toBe('DRAFT');
  });
});

// ---- 상품 만들기를 다시 보낼 때(계획 FEAT-partner-merch-money-2026-12-23 MV-11, ADR-0525 결정 5) ----
// 정본: docs/api/guidelines.md §4(키 규칙·오류 이름·돌려주는 응답). 동시에 두 번 온 요청과 실제 DB는 test-int/shop-product-idempotency.int.test.ts가 본다.
describe('MV-11 상품 만들기의 멱등 키', () => {
  /** 한 사람의 한 번 누르기. 다시 보내도 신원과 키와 본문이 같다 */
  const attempt = (tenant = randomUUID()) => {
    const who = headers(tenant);
    const key = randomUUID();
    const send = (over: Record<string, unknown> = {}, extra: Record<string, string> = {}) =>
      svc.http.inject({ method: 'POST', url: '/v1/partner/products', headers: { ...who, 'idempotency-key': key, ...extra }, payload: JSON.stringify(body({ name: '한 번만 만든 상품', ...over })) });
    return { tenant, who, key, send };
  };
  const madeBy = (tenant: string) => [...store.rows.values()].filter((p) => p.promoterId === tenant).length;
  const typeOf = (res: { payload: string }) => String(JSON.parse(res.payload).type).split('/').pop();

  test('[ASVS v5.0.0-2.3.4] MV-11 ① 같은 키와 같은 내용이면 상품은 하나이고, 그사이 상품이 바뀌었어도 처음 답(201, 같은 ID와 ETag)이다', async () => {
    const a = attempt();
    const first = await a.send();
    expect(first.statusCode).toBe(201);
    const made = JSON.parse(first.payload) as { productId: string };
    const again = await a.send();
    expect([again.statusCode, again.headers.etag, JSON.parse(again.payload)]).toEqual([201, '"1"', made]);
    expect((await patch(made.productId, { name: '그사이 고친 이름' }, '"1"', a.tenant)).statusCode).toBe(200);
    const late = await a.send();
    expect([late.statusCode, late.headers.etag, JSON.parse(late.payload)]).toEqual([201, '"1"', made]);
    expect(madeBy(a.tenant)).toBe(1);
    expect(store.rows.get(made.productId)).toMatchObject({ name: '그사이 고친 이름', version: 2 });
  });

  test('MV-11 ② 같은 키에 다른 내용이면 422 idempotency-key-reused이고 상품이 늘지 않는다. 다른 키면 새 상품이다', async () => {
    const a = attempt();
    await a.send();
    const other = await a.send({ price: 46_000 });
    expect([other.statusCode, typeOf(other)]).toEqual([422, 'idempotency-key-reused']);
    expect(madeBy(a.tenant)).toBe(1);
    expect((await a.send({}, { 'idempotency-key': randomUUID() })).statusCode).toBe(201);
    expect(madeBy(a.tenant)).toBe(2);
  });

  test('MV-11 ③ 키가 없거나 UUID v4가 아니면 400 idempotency-key-invalid이고 만들지 않는다', async () => {
    const a = attempt();
    const refused = [await svc.http.inject({ method: 'POST', url: '/v1/partner/products', headers: a.who, payload: JSON.stringify(body()) })];
    for (const key of ['', 'abc', `"${randomUUID()}"`, '01a1bcf5-fc80-7ddc-85f2-de3db300c745']) refused.push(await a.send({}, { 'idempotency-key': key }));
    expect(refused.map((r) => [r.statusCode, typeOf(r)])).toEqual(Array(5).fill([400, 'idempotency-key-invalid']));
    expect(madeBy(a.tenant)).toBe(0);
  });

  test('MV-11 ④ 422로 거절된 요청은 만들지 않은 것이다. 고쳐서 새 키로 보내면 만들어진다', async () => {
    const a = attempt();
    const refused = await a.send({ ticketLinked: true, linkedEventId: null });
    expect([refused.statusCode, typeOf(refused)]).toEqual([422, 'product-ticket-link-invalid']);
    expect(madeBy(a.tenant)).toBe(0);
    expect((await a.send({}, { 'idempotency-key': randomUUID() })).statusCode).toBe(201);
    expect(madeBy(a.tenant)).toBe(1);
  });

  test('[ASVS v5.0.0-8.2.2] MV-11 ⑤ 남이 같은 키를 보내면 처음 답을 주지 않고 그 사람의 상품을 따로 만든다', async () => {
    const [a, b] = [attempt(), attempt()];
    const mine = JSON.parse((await a.send()).payload) as { productId: string };
    const theirs = await b.send({}, { 'idempotency-key': a.key });
    expect(theirs.statusCode).toBe(201);
    expect((JSON.parse(theirs.payload) as { productId: string }).productId).not.toBe(mine.productId);
    expect([madeBy(a.tenant), madeBy(b.tenant)]).toEqual([1, 1]);
  });
});

// ---- BAT-600: 상품 유형 표·유형 스키마(V-T46 ①②, ADR-0300 결정 1)와 한정 수량 고치기(P-T57 ⑧, ADR-0300 결정 3) ----
// 단언 값은 정본에서: 422 type 이름(product-type-invalid·product-attributes-invalid·product-limited-qty-invalid), 남은 수 = 남은 수 + (새 수량 − 옛 수량)
describe('상품 유형과 속성 검사(BAT-600)', () => {
  const typeOf = (res: { payload: string }) => String(JSON.parse(res.payload).type);
  const row = (id: string) => store.rows.get(id)!;

  test('V-T46 ① MERCH·PARKING 판 1 스키마에 맞는 속성이면 만들어지고 schema_version이 1이다', async () => {
    const merch = await create(TENANT, { name: 'V-T46 굿즈', attributes: { perAccountLimit: 2, options: [{ name: '사이즈', values: ['S', 'M'] }] } });
    expect(merch.statusCode).toBe(201);
    expect(row(JSON.parse(merch.payload).productId).schemaVersion).toBe(1);
    const parking = await create(TENANT, { name: 'V-T46 주차권', type: 'PARKING', fulfillments: ['WALLET'], attributes: { vehicleNotice: '경차는 지하 2층' } });
    expect(parking.statusCode).toBe(201);
    const p = row(JSON.parse(parking.payload).productId);
    expect(p.schemaVersion).toBe(1);
    expect(p.type).toBe('PARKING');
  });

  test('V-T46 ① 표에 없는 유형과 꺼진 유형은 422 product-type-invalid이고 행이 생기지 않는다', async () => {
    types.rows.set('FAST_LANE', { code: 'FAST_LANE', latestSchemaVersion: 1, enabled: false });
    const before = store.rows.size;
    for (const type of ['FAST_LANE', 'FOOD', 'merch']) {
      const res = await create(TENANT, { name: `유형 ${type}`, type, attributes: {} });
      expect(res.statusCode, type).toBe(422);
      expect(typeOf(res), type).toContain('product-type-invalid');
    }
    expect(store.rows.size).toBe(before);
  });

  test('V-T46 ① 모르는 칸·옵션 11개·perAccountLimit 0과 100은 422 product-attributes-invalid이고 경계 1·99와 옵션 10개는 통과한다', async () => {
    const before = store.rows.size;
    const opt = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `옵션${i + 1}`, values: ['가'] }));
    const bad: Record<string, unknown>[] = [{ color: '인디고' }, { options: opt(11) }, { perAccountLimit: 0 }, { perAccountLimit: 100 }, { options: '인디고' }, { vehicleNotice: '안내' }];
    for (const attributes of bad) {
      const res = await create(TENANT, { name: '속성 틀림', attributes });
      expect(res.statusCode, JSON.stringify(attributes)).toBe(422);
      expect(typeOf(res)).toContain('product-attributes-invalid');
    }
    expect(store.rows.size).toBe(before);
    for (const attributes of [{ perAccountLimit: 1 }, { perAccountLimit: 99 }, { options: opt(10) }, { perAccountLimit: null }]) {
      const res = await create(TENANT, { name: '경계 통과', attributes });
      expect(res.statusCode, JSON.stringify(attributes)).toBe(201);
    }
  });

  test('V-T46 ① 유형 표의 최신 판이 스키마 묶음에 없으면(판 10) 422 product-attributes-invalid다', async () => {
    types.rows.set('PARKING', { code: 'PARKING', latestSchemaVersion: 10, enabled: true });
    try {
      const res = await create(TENANT, { name: '판 10 주차권', type: 'PARKING', fulfillments: ['WALLET'], attributes: {} });
      expect(res.statusCode).toBe(422);
      expect(typeOf(res)).toContain('product-attributes-invalid');
    } finally {
      types.rows.set('PARKING', { code: 'PARKING', latestSchemaVersion: 1, enabled: true });
    }
  });

  test('V-T46 ② 맞게 만든 상품을 고쳐 속성을 깨면 422이고 행이 그대로다', async () => {
    const p = JSON.parse((await create(TENANT, { name: '고치기 전', attributes: { perAccountLimit: 2 } })).payload);
    const before = structuredClone(row(p.productId));
    for (const attributes of [{ perAccountLimit: 100 }, { unknown: 1 }]) {
      const res = await patch(p.productId, { attributes, name: '고친 이름' }, '"1"');
      expect(res.statusCode, JSON.stringify(attributes)).toBe(422);
      expect(typeOf(res)).toContain('product-attributes-invalid');
    }
    expect(row(p.productId)).toEqual(before);
  });

  test('V-T46 ② 고치기는 합친 속성을 통째로 다시 검사한다(속성을 건드리지 않고 이름만 고쳐도 옛 행의 틀린 속성이면 422)', async () => {
    const p = JSON.parse((await create(TENANT, { name: '옛 행' })).payload);
    // 스키마 전에 저장된 행처럼 틀린 속성을 직접 넣는다
    store.rows.set(p.productId, { ...row(p.productId), attributes: { options: '인디고' } });
    const before = structuredClone(row(p.productId));
    const res = await patch(p.productId, { name: '이름만 고침' }, '"1"');
    expect(res.statusCode).toBe(422);
    expect(typeOf(res)).toContain('product-attributes-invalid');
    expect(row(p.productId)).toEqual(before);
  });

  test('V-T46 ② 맞게 고치면 200이고 schema_version을 최신 판으로 적는다', async () => {
    const p = JSON.parse((await create(TENANT, { name: '판 다시 적기' })).payload);
    store.rows.set(p.productId, { ...row(p.productId), schemaVersion: 0 });
    const res = await patch(p.productId, { attributes: { perAccountLimit: 3 } }, '"1"');
    expect(res.statusCode).toBe(200);
    expect(row(p.productId).schemaVersion).toBe(1);
    expect(row(p.productId).attributes).toEqual({ perAccountLimit: 3 });
  });

  test('P-T57 ⑧ 1개 팔린 뒤 한정 수량을 3에서 2로 고치면 남은 수가 1이고 재고 카운터 키가 지워진다', async () => {
    const p = JSON.parse((await create(TENANT, { name: '한정 3', limitedQty: 3 })).payload);
    store.rows.get(p.productId)!.stock = 2; // 1개 팔림
    stock.setCounter(p.productId, 2);
    const res = await patch(p.productId, { limitedQty: 2 }, '"1"');
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.payload)).toMatchObject({ stockRemaining: 1, stockTotal: 2 });
    expect(row(p.productId).stock).toBe(1);
    expect(stock.slots.get(p.productId)?.stock).toBeUndefined();
  });

  test('P-T57 ⑧ 남은 수 식의 결과가 0이면 통과한다(경계)', async () => {
    const p = JSON.parse((await create(TENANT, { name: '한정 3 경계 0', limitedQty: 3 })).payload);
    store.rows.get(p.productId)!.stock = 2;
    const res = await patch(p.productId, { limitedQty: 1 }, '"1"');
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.payload)).toMatchObject({ stockRemaining: 0, stockTotal: 1 });
  });

  test('P-T57 ⑧ 2개 팔린 뒤 0으로(결과 −2), 1개 팔린 뒤 0으로(결과 −1) 고치면 422 product-limited-qty-invalid이고 남은 수·카운터가 그대로다', async () => {
    for (const [sold, remaining] of [
      [2, 1],
      [1, 2],
    ] as const) {
      const p = JSON.parse((await create(TENANT, { name: `한정 3 ${sold}개 팔림`, limitedQty: 3 })).payload);
      store.rows.get(p.productId)!.stock = remaining;
      stock.setCounter(p.productId, remaining);
      const before = structuredClone(row(p.productId));
      const res = await patch(p.productId, { limitedQty: 0 }, '"1"');
      expect(res.statusCode, `${sold}개 팔림`).toBe(422);
      expect(typeOf(res)).toContain('product-limited-qty-invalid');
      expect(row(p.productId)).toEqual(before);
      expect(stock.slots.get(p.productId)?.stock).toBe(remaining);
    }
  });

  test('P-T57 ⑧ 한정 수량을 늘리면 남은 수에 늘린 만큼 더한다(덮어쓰지 않는다)', async () => {
    const p = JSON.parse((await create(TENANT, { name: '한정 3 늘리기', limitedQty: 3 })).payload);
    store.rows.get(p.productId)!.stock = 1; // 2개 팔림
    const res = await patch(p.productId, { limitedQty: 5 }, '"1"');
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.payload)).toMatchObject({ stockRemaining: 3, stockTotal: 5 });
  });
});

// ---- 현장 수령 시간대(ADR-0646). 규칙 하나하나는 pickup-slot.test.ts가 본다 ----
describe('현장 수령 시간대(ADR-0646)', () => {
  const EVENT = randomUUID();
  const day = (h: number) => new Date(NOW_MS + 30 * 86_400_000 - ((NOW_MS + 9 * 3_600_000) % 86_400_000) + h * 3_600_000).toISOString();
  const slot = (over: Record<string, unknown> = {}) => ({ eventId: EVENT, startsAt: day(17), endsAt: day(19), ...over });
  const typeOf = (res: { payload: string }) => String(JSON.parse(res.payload).type).split('/').pop();
  beforeAll(() => {
    directory.events.set(EVENT, { promoterId: TENANT, productionId: randomUUID(), title: '겨울 공연', startsAt: new Date(day(19)), endsAt: new Date(day(21)), isCancelled: false });
  });

  test('ADR-0646 ⑩ 상품과 함께 시간대를 만들고, 다시 읽으면 공연 이름과 함께 보인다. 목록에는 싣지 않는다', async () => {
    const made = await create(TENANT, { fulfillments: ['PICKUP'], pickupSlots: [slot({ ticketHoldersOnly: true })] });
    expect(made.statusCode, made.payload).toBe(201);
    const p = JSON.parse(made.payload);
    expect(p.pickupSlots).toEqual([{ pickupSlotId: expect.any(String), eventId: EVENT, productionId: expect.any(String), productionTitle: '겨울 공연', startsAt: day(17), endsAt: day(19), ticketHoldersOnly: true, hasOrders: false }]);
    expect(JSON.parse((await get(p.productId)).payload).pickupSlots).toEqual(p.pickupSlots);
    expect(JSON.parse((await list()).payload).items[0]).not.toHaveProperty('pickupSlots');
  });

  test('ADR-0646 ⑪ 시간대 없이 현장 수령을 게시하면 422이고 상품이 생기지 않는다. 남의 회차도 422다', async () => {
    const before = store.rows.size;
    const none = await create(TENANT, { fulfillments: ['DELIVERY', 'PICKUP'] });
    expect([none.statusCode, typeOf(none)]).toEqual([422, 'product-pickup-slots-required']);
    const foreign = await create(OTHER, { fulfillments: ['PICKUP'], pickupSlots: [slot()] });
    expect([foreign.statusCode, typeOf(foreign)]).toEqual([422, 'product-pickup-slot-invalid']);
    expect(store.rows.size).toBe(before);
  });

  test('ADR-0646 ⑫ 고칠 때 보내지 않으면 그대로 두고, 보내면 그 목록이 된다. 주문이 있으면 409이고 아무것도 바뀌지 않는다', async () => {
    const p = JSON.parse((await create(TENANT, { fulfillments: ['PICKUP'], pickupSlots: [slot()] })).payload);
    const id = p.pickupSlots[0].pickupSlotId;
    expect(JSON.parse((await patch(p.productId, { price: 1 }, '"1"')).payload).pickupSlots).toEqual(p.pickupSlots);
    const two = await patch(p.productId, { pickupSlots: [slot({ pickupSlotId: id }), slot({ startsAt: day(20), endsAt: day(21) })] }, '"2"');
    expect(JSON.parse(two.payload).pickupSlots.map((s: { startsAt: string }) => s.startsAt)).toEqual([day(17), day(20)]);

    // 그사이 팬이 첫 시간대로 주문했다
    const row = store.rows.get(p.productId)!;
    store.rows.set(p.productId, { ...row, pickupSlots: row.pickupSlots!.map((s) => ({ ...s, hasOrders: s.slotId === id })) });
    const removed = await patch(p.productId, { price: 2, pickupSlots: [] }, '"3"');
    expect([removed.statusCode, typeOf(removed)]).toEqual([409, 'product-pickup-slot-in-use']);
    expect(JSON.parse((await get(p.productId)).payload)).toMatchObject({ price: 1, version: 3, pickupSlots: [{ hasOrders: true }, { hasOrders: false }] });
  });

  test('FR-024 팬 화면이 읽는 상품 설명 칸은 저장된다', async () => {
    const made = await create(TENANT, { attributes: { descriptionText: '공식 응원봉입니다', imageAlt: '응원봉' } });
    expect(made.statusCode, made.payload).toBe(201);
    expect((await create(TENANT, { attributes: { descriptionText: '가'.repeat(2_001) } })).statusCode).toBe(422);
  });
});

describe('처음 게시할 때의 판매자 준비(POL-037, ADR-0674 결정 1)', () => {
  test('V-T46 ADR-0674 갖추지 못하면 게시는 409이고 없는 것을 알리며, 초안은 저장된다. 갖춘 뒤에는 게시된다', async () => {
    sellers.missing.set(TENANT, ['BUSINESS_VERIFICATION', 'PAYOUT_ACCOUNT']);
    const refused = await create();
    expect(refused.statusCode).toBe(409);
    expect(JSON.parse(refused.payload)).toMatchObject({ type: expect.stringContaining('product-seller-not-ready'), missing: ['BUSINESS_VERIFICATION', 'PAYOUT_ACCOUNT'] });
    const draft = JSON.parse((await create(TENANT, { status: 'DRAFT' })).payload);
    expect(draft.status).toBe('DRAFT');
    expect((await patch(draft.productId, { status: 'PUBLISHED' }, '"1"')).statusCode).toBe(409);
    expect(JSON.parse((await get(draft.productId)).payload)).toMatchObject({ status: 'DRAFT', version: 1 });

    sellers.missing.delete(TENANT);
    expect((await patch(draft.productId, { status: 'PUBLISHED' }, '"1"')).statusCode).toBe(200);
    // 이미 게시한 상품은 고칠 때마다 다시 보지 않는다
    sellers.missing.set(TENANT, ['PAYOUT_ACCOUNT']);
    expect((await patch(draft.productId, { name: '새 이름' }, '"2"')).statusCode).toBe(200);
    sellers.missing.delete(TENANT);
  });

  test('V-T46 ADR-0674 VIP 패키지는 표에 딸린 부가 상품으로 만든다', async () => {
    const made = await create(TENANT, { type: 'VIP', name: 'VIP 패키지', ticketLinked: true, linkedEventId: randomUUID(), fulfillments: ['WALLET'], shippingFee: null, returnShippingFee: null, returnAddress: null, attributes: {} });
    expect(made.statusCode, made.payload).toBe(201);
  });
});
