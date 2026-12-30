// 상품 사진 올리기·지우기 HTTP 시험(ADR-0674 결정 9, SCR-023). 그림 처리는 공연 이미지와 같은 길을 쓴다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryImageObjectStore } from '../src/modules/catalog/adapters/image-store.js';
import { derivativeNames, stagingKey } from '../src/modules/catalog/domain/production-image.js';
import { MemoryCatalogRepository } from '../src/modules/catalog/index.js';
import { FixedCommissionRate, MemoryMerchStock, MemoryProductEventDirectory, MemoryProductStore, MemoryProductTypeDirectory, MemorySellerReadiness } from '../src/modules/shop/index.js';
import { multipart } from '../test-int/media-support.js';
import { seedImages } from './production-images.js';
import { FakeIdentity, IMAGE_ORIGIN_TEST, NOW_MS, quiet, testMedia } from './support.js';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
const AVIF = Uint8Array.from([0, 0, 0, 0x14, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0, 0, 0, 0, 0x61, 0x76, 0x69, 0x66]);
const [TENANT, OTHER, PRODUCTION] = [randomUUID(), randomUUID(), randomUUID()];
const identity = new FakeIdentity();
const objects = new MemoryImageObjectStore();
const store = new MemoryProductStore();
const repo = new MemoryCatalogRepository();
let svc: Awaited<ReturnType<typeof createService>>;
/** 그림을 처리하는 사이에 끼어드는 일 */
let during: () => Promise<void> = async () => undefined;

beforeAll(async () => {
  repo.productions.set(PRODUCTION, { id: PRODUCTION, promoterId: TENANT, placeId: null, title: '공연', genre: '콘서트', saleReview: 'DRAFT', saleApprovedAt: null });
  const processing = {
    process: async ({ sourceKey }: { sourceKey: string }) => {
      const id = sourceKey.split('/').at(-1)!;
      const keys = derivativeNames(1280).map((n) => stagingKey(id, n));
      for (const k of keys) objects.staging.set(k, k.endsWith('.webp') ? WEBP : AVIF);
      await during();
      return { status: 'ACCEPTED' as const, width: 1280, height: 1280, derivativeKeys: keys };
    },
  };
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({
      memory: true,
      catalog: repo,
      media: testMedia({ store: objects, processing }),
      shop: { store, directory: new MemoryProductEventDirectory(), commission: new FixedCommissionRate(1000), types: new MemoryProductTypeDirectory(), stock: new MemoryMerchStock(), sellers: new MemorySellerReadiness() },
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

const json = (tenant = TENANT) => ({ ...identity.partner(tenant), 'content-type': 'application/json' });
const BODY = { type: 'MERCH', name: '응원봉', price: 45000, shippingFee: 3000, returnShippingFee: 3000, returnAddress: '서울', ticketLinked: false, linkedEventId: null, limitedQty: 10, fulfillments: ['DELIVERY'], transferable: false, status: 'PUBLISHED' };
const post = (attributes: Record<string, unknown> = {}) =>
  svc.http.inject({ method: 'POST', url: '/v1/partner/products', headers: { ...json(), 'idempotency-key': randomUUID() }, payload: JSON.stringify({ ...BODY, attributes }) });
const made = async (): Promise<string> => JSON.parse((await post({ descriptionText: '설명' })).payload).productId;
async function put(id: string, version: number | undefined, o: { tenant?: string; file?: Uint8Array; alt?: string; headers?: Record<string, string> } = {}) {
  const { payload, contentType } = await multipart({ alt: o.alt ?? '파란 응원봉' }, [{ name: 'a.png', type: 'image/png', bytes: o.file ?? PNG }]);
  const headers = { ...identity.partner(o.tenant ?? TENANT), 'content-type': contentType, 'x-requested-with': 'XMLHttpRequest', ...(version === undefined ? {} : { 'if-match': `"${version}"` }), ...o.headers };
  return svc.http.inject({ method: 'PUT', url: `/v1/partner/products/${id}/image`, headers, payload });
}
const remove = (id: string, version: number, tenant = TENANT) =>
  svc.http.inject({ method: 'DELETE', url: `/v1/partner/products/${id}/image`, headers: { ...identity.partner(tenant), 'if-match': `"${version}"` } });
const typeOf = (r: { payload: string }) => String(JSON.parse(r.payload).type).split('/').at(-1);
const filesOf = (url: string) => [...objects.published.keys()].filter((k) => k.startsWith(url.slice(IMAGE_ORIGIN_TEST.length + 1)));

describe('상품 사진(ADR-0674 결정 9)', () => {
  test('V-T46 ADR-0674 ⑧ 올리면 파생본의 기준 주소가 상품에 실리고, 바꾸면 옛 파일을, 지우면 마지막 파일을 치운다', async () => {
    const id = await made();
    const first = await put(id, 1);
    expect(first.statusCode, first.payload).toBe(200);
    expect(first.headers['etag']).toBe('"2"');
    const one = JSON.parse(first.payload);
    expect(one).toMatchObject({ version: 2, imageUrl: expect.stringMatching(/\/production\/[0-9a-f-]{36}$/), attributes: { descriptionText: '설명', imageAlt: '파란 응원봉' } });
    expect(filesOf(one.imageUrl)).toHaveLength(derivativeNames(1280).length);

    const two = JSON.parse((await put(id, 2, { alt: '빨간 응원봉' })).payload);
    expect(two.imageUrl).not.toBe(one.imageUrl);
    await expect.poll(() => filesOf(one.imageUrl)).toEqual([]);
    expect(filesOf(two.imageUrl).length).toBeGreaterThan(0);

    const gone = JSON.parse((await remove(id, 3)).payload);
    expect(gone).toMatchObject({ version: 4, imageUrl: null, attributes: { descriptionText: '설명' } });
    expect(gone.attributes).not.toHaveProperty('imageAlt');
    await expect.poll(() => filesOf(two.imageUrl)).toEqual([]);
    // 사진이 없으면 그대로다
    expect(JSON.parse((await remove(id, 4)).payload).version).toBe(4);
  });

  test('V-T46 ADR-0674 ⑨ 그림을 처리하는 사이 상품이 바뀌면 412이고 새 그림을 남기지 않는다', async () => {
    const id = await made();
    const before = objects.published.size;
    during = async () => {
      store.rows.set(id, { ...store.rows.get(id)!, version: 2, name: '그사이 고친 이름' });
    };
    const r = await put(id, 1);
    during = async () => undefined;
    expect([r.statusCode, typeOf(r)]).toEqual([412, 'precondition-failed']);
    expect(objects.published.size).toBe(before);
    expect(store.rows.get(id)).toMatchObject({ version: 2, name: '그사이 고친 이름' });
  });

  test('[ASVS v5.0.0-8.2.2] V-T46 ADR-0674 ⑩ 남의 상품은 없는 상품과 같은 404이고 그림을 처리하지 않는다', async () => {
    const id = await made();
    const before = objects.published.size;
    expect((await put(id, 1, { tenant: OTHER })).statusCode).toBe(404);
    expect((await put(randomUUID(), 1)).statusCode).toBe(404);
    expect((await remove(id, 1, OTHER)).statusCode).toBe(404);
    expect(objects.published.size).toBe(before);
  });

  test('[ASVS v5.0.0-5.2.2] V-T46 ADR-0674 ⑪ 형식이 다른 파일, 빈 설명, 판이나 머리말이 없는 요청은 거절한다', async () => {
    const id = await made();
    const text = await put(id, 1, { file: new TextEncoder().encode('<svg onload=alert(1)>') });
    expect([text.statusCode, typeOf(text)]).toEqual([415, 'image-type-unsupported']);
    expect((await put(id, 1, { alt: ' ' })).statusCode).toBe(422);
    expect((await put(id, undefined)).statusCode).toBe(428);
    expect((await put(id, 1, { headers: { 'x-requested-with': '' } })).statusCode).toBeGreaterThanOrEqual(400);
    expect(store.rows.get(id)!.version).toBe(1);
  });

  test('[ASVS v5.0.0-8.2.2] V-T46 ADR-0674 ⑫ 만들기와 고치기로는 사진 주소를 정하거나 바꾸지 못한다', async () => {
    const imageUrl = `${IMAGE_ORIGIN_TEST}/production/${randomUUID()}`;
    const refused = await post({ imageUrl });
    expect([refused.statusCode, typeOf(refused)]).toEqual([422, 'product-attributes-invalid']);
    const id = await made();
    const patch = (attributes: Record<string, unknown>, version: number) =>
      svc.http.inject({ method: 'PATCH', url: `/v1/partner/products/${id}`, headers: { ...json(), 'if-match': `"${version}"` }, payload: JSON.stringify({ attributes }) });
    expect((await patch({ imageUrl }, 1)).statusCode).toBe(422);
    const { attributes } = JSON.parse((await put(id, 1)).payload);
    expect((await patch({}, 2)).statusCode).toBe(422);
    // 주소가 그대로면 설명은 고칠 수 있다
    expect((await patch({ ...attributes, imageAlt: '새 설명' }, 2)).statusCode).toBe(200);
  });

  test('V-T46 ADR-0674 ⑬ 공연 이미지의 주소를 적어 둔 옛 상품에서 사진을 지워도 공연의 그림은 남는다', async () => {
    const [detail] = seedImages(repo, PRODUCTION).details;
    const imageUrl = `${IMAGE_ORIGIN_TEST}/production/${detail}`;
    await objects.putPublic(`production/${detail}/320.webp`, WEBP, 'image/webp');
    const id = await made();
    store.rows.set(id, { ...store.rows.get(id)!, attributes: { imageUrl } });
    expect(JSON.parse((await remove(id, 1)).payload).imageUrl).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(filesOf(imageUrl)).toHaveLength(1);
  });
});
