// 답을 잃은 파트너 쓰기 넷을 다시 보냈을 때 한 번만 처리하는지 본다(ADR-0616): 웹훅 등록·비밀 재발급, 공연 이미지 올리기, 판매 승인 요청.
// 메모리 저장소로 순서대로 온 요청을 본다. 실제 PostgreSQL의 동시 요청과 행 보안은 test-int/partner-write-idempotency.int.test.ts가 본다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { derivativeNames, stagingKey } from '../src/modules/catalog/domain/production-image.js';
import { MemorySaleStore } from '../src/modules/catalog/adapters/memory-sale-store.js';
import type { RequestOnce } from '../src/modules/catalog/domain/ports.js';
import { MemoryCatalogRepository, MemoryImageObjectStore, RequestSaleReview } from '../src/modules/catalog/index.js';
import { MemoryWebhookStore } from '../src/modules/notify/index.js';
import { multipart } from '../test-int/media-support.js';
import { RecordingPayoutRegistration } from './payout-registration-double.js';
import { seedProducer } from './producer.js';
import { seedImages } from './production-images.js';
import { publishLayout } from './published-layout.js';
import { FakeIdentity, NOW_MS, onceOf, quiet, testMedia } from './support.js';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
const OTHER_PNG = Uint8Array.from([...PNG, 1]);
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
const AVIF = Uint8Array.from([0, 0, 0, 0x14, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0, 0, 0, 0, 0x61, 0x76, 0x69, 0x66]);

const [TENANT, PLACE] = [randomUUID(), randomUUID()];
const identity = new FakeIdentity();
const clock = fakeClock({ now: NOW_MS });
const repo = new MemoryCatalogRepository();
const webhooks = new MemoryWebhookStore();
const objects = new MemoryImageObjectStore();
const payout = new RecordingPayoutRegistration();
/** 이름을 풀지 못하게 한다 */
let dnsDown = false;
let processed = 0;
let svc: Awaited<ReturnType<typeof createService>>;
/** 한 사람이 다시 보낸다. 멱등 키의 범위는 계정이다 */
let me: Record<string, string>;

beforeAll(async () => {
  repo.places.add(PLACE);
  repo.sellerNames.set(TENANT, '(주)피켓공연');
  repo.promoters.set(TENANT, { promoterId: TENANT, legalName: '(주)피켓공연', representative: '대표자', address: '서울', phone: '02-0000-0000', email: 'seller@example.test', businessRegNo: '123-45-67890', mailOrderReportNo: '2026-서울-0001', exemptionBasis: null, verifiedAt: null, commissionRateBp: 1000, pendingContractApprovalId: null });
  const processing = {
    process: async ({ sourceKey }: { sourceKey: string }) => {
      processed += 1;
      const id = sourceKey.split('/').at(-1)!;
      const keys = derivativeNames(1280).map((n) => stagingKey(id, n));
      for (const k of keys) objects.staging.set(k, k.endsWith('.webp') ? WEBP : AVIF);
      return { status: 'ACCEPTED' as const, width: 1280, height: 1600, derivativeKeys: keys };
    },
  };
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({
      memory: true,
      catalog: repo,
      payoutRegistration: payout,
      media: testMedia({ store: objects, processing }),
      notify: { store: webhooks, fanNotify: { lookup: async () => (dnsDown ? [] : [{ address: '93.184.216.34', family: 4 }]) } },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
});
beforeEach(() => {
  me = identity.partner(TENANT);
  dnsDown = false;
  processed = 0;
  payout.reset();
  webhooks.endpoints.clear();
});

const post = (url: string, key: string | undefined, body?: unknown, who = me) =>
  svc.http.inject({ method: 'POST', url, headers: { ...who, ...(key ? { 'idempotency-key': key } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
const read = (r: { statusCode: number; payload: string }) => [r.statusCode, JSON.parse(r.payload)] as [number, Record<string, unknown>];
const refused = (r: { statusCode: number; payload: string }) => [r.statusCode, String((JSON.parse(r.payload) as { type: string }).type).split('/').pop()];

describe('웹훅 등록', () => {
  const URL = '/v1/partner/webhooks';
  const BODY = { url: 'https://partner.example.com/hook', eventTypes: ['order.confirmed'] };

  test('ADR-0616 ① 같은 키로 다시 보내면 하나만 등록되고 처음과 같은 비밀을 준다. 그 사이 주소의 이름이 풀리지 않아도 같다', async () => {
    const key = randomUUID();
    const first = await post(URL, key, BODY);
    expect(first.statusCode).toBe(201);
    dnsDown = true;
    expect(read(await post(URL, key, BODY))).toEqual(read(first));
    expect(webhooks.endpoints.size).toBe(1);
  });

  test('ADR-0616 ② 키가 없으면 400, 같은 키에 다른 주소면 422이고 더 등록되지 않는다. 다른 사람의 같은 키는 따로다', async () => {
    expect(refused(await post(URL, undefined, BODY))).toEqual([400, 'idempotency-key-invalid']);
    const key = randomUUID();
    await post(URL, key, BODY);
    expect(refused(await post(URL, key, { ...BODY, url: 'https://other.example.com/hook' }))).toEqual([422, 'idempotency-key-reused']);
    expect(webhooks.endpoints.size).toBe(1);
    expect((await post(URL, key, BODY, identity.partner(TENANT))).statusCode).toBe(201);
    expect(webhooks.endpoints.size).toBe(2);
  });

  test('ADR-0616 ③ 거절된 등록은 기록하지 않아 같은 키로 다시 할 수 있고, 비밀을 바꾼 뒤의 재전송은 새 비밀을 처음 것처럼 주지 않고 409다', async () => {
    const key = randomUUID();
    dnsDown = true;
    expect((await post(URL, key, BODY)).statusCode).toBe(400);
    dnsDown = false;
    const [status, made] = read(await post(URL, key, BODY));
    expect(status).toBe(201);
    webhooks.endpoints.get(String(made.endpointId))!.secretIssuedAt = new Date(NOW_MS - 120_000);
    expect((await post(`${URL}/${String(made.endpointId)}/secret-rotations`, randomUUID())).statusCode).toBe(201);
    expect(refused(await post(URL, key, BODY))).toEqual([409, 'idempotent-result-superseded']);
  });
});

describe('웹훅 비밀 재발급', () => {
  async function endpoint(): Promise<{ url: string; id: string; secret: string }> {
    const [, made] = read(await post('/v1/partner/webhooks', randomUUID(), { url: 'https://partner.example.com/hook' }));
    const id = String(made.endpointId);
    webhooks.endpoints.get(id)!.secretIssuedAt = new Date(NOW_MS - 120_000);
    return { id, url: `/v1/partner/webhooks/${id}/secret-rotations`, secret: String(made.secret) };
  }

  test('ADR-0616 ④ 같은 키로 다시 보내면 한 번만 바뀌어 받는 서버가 쓰던 옛 비밀이 24시간 그대로 유효하다', async () => {
    const { id, url, secret } = await endpoint();
    const key = randomUUID();
    const first = await post(url, key);
    expect(first.statusCode).toBe(201);
    // 1분이 지난 뒤의 재전송도 다시 바꾸지 않는다
    webhooks.endpoints.get(id)!.secretIssuedAt = new Date(NOW_MS);
    expect(read(await post(url, key))).toEqual(read(first));
    expect(webhooks.endpoints.get(id)).toMatchObject({ previousSecret: secret, secret: read(first)[1].secret });
  });

  test('ADR-0616 ⑤ 그 뒤 또 바꿨으면 앞 요청의 재전송은 409이고, 다른 키는 지금처럼 1분에 한 번이다', async () => {
    const { id, url } = await endpoint();
    const key = randomUUID();
    await post(url, key);
    expect(refused(await post(url, randomUUID()))).toEqual([409, 'rotation-too-soon']);
    webhooks.endpoints.get(id)!.secretIssuedAt = new Date(NOW_MS - 60_000);
    expect((await post(url, randomUUID())).statusCode).toBe(201);
    webhooks.endpoints.get(id)!.secretIssuedAt = new Date(NOW_MS + 1);
    expect(refused(await post(url, key))).toEqual([409, 'idempotent-result-superseded']);
  });
});

function production(saleReview: 'DRAFT' | 'APPROVED' = 'DRAFT'): string {
  const id = randomUUID();
  repo.productions.set(id, { id, promoterId: TENANT, placeId: PLACE, title: '겨울 콘서트', genre: '콘서트', saleReview, saleApprovedAt: null, saleSubmittedAt: null, rejectionReason: null });
  const eventId = randomUUID();
  repo.events.set(eventId, { id: eventId, productionId: id, venueId: null, openAt: new Date('2026-11-20T11:00:00Z'), startsAt: new Date('2026-12-24T10:00:00Z'), status: 'SCHEDULED' });
  return id;
}

describe('공연 이미지 올리기', () => {
  const upload = async (productionId: string, key: string | undefined, o: { alt?: string; order?: string; bytes?: Uint8Array } = {}) => {
    const { payload, contentType } = await multipart({ kind: 'DETAIL', alt: o.alt ?? '출연진', ...(o.order ? { order: o.order } : {}) }, [{ name: 'a.png', type: 'image/png', bytes: o.bytes ?? PNG }]);
    return svc.http.inject({ method: 'POST', url: `/v1/partner/productions/${productionId}/images`, headers: { ...me, ...(key ? { 'idempotency-key': key } : {}), 'content-type': contentType, 'x-requested-with': 'peaket-partner' }, payload });
  };
  const imagesOf = (productionId: string) => [...repo.images.values()].filter((i) => i.productionId === productionId);

  test('ADR-0616 ⑥ 같은 키로 다시 올리면(본문 구분 글자와 자리가 달라도) 처리하지 않고 처음 이미지를 준다', async () => {
    const id = production();
    const key = randomUUID();
    const first = await upload(id, key, { order: '0' });
    expect(first.statusCode).toBe(201);
    const again = await upload(id, key, { order: '1' });
    expect(read(again)).toEqual(read(first));
    expect(again.headers.etag).toBe(first.headers.etag);
    expect(imagesOf(id)).toHaveLength(1);
    expect(processed).toBe(1);
  });

  test('ADR-0616 ⑦ 키가 없으면 400, 같은 키에 다른 파일이나 대체 텍스트면 422, 올린 뒤 지운 이미지의 재전송은 409이고 이미지가 늘지 않는다', async () => {
    const id = production();
    expect(refused(await upload(id, undefined))).toEqual([400, 'idempotency-key-invalid']);
    const key = randomUUID();
    const [, made] = read(await upload(id, key));
    for (const other of [{ bytes: OTHER_PNG }, { alt: '무대' }]) expect(refused(await upload(id, key, other))).toEqual([422, 'idempotency-key-reused']);
    repo.images.delete(String(made.imageId));
    expect(refused(await upload(id, key))).toEqual([409, 'idempotent-result-superseded']);
    expect(imagesOf(id)).toHaveLength(0);
  });

  test('ADR-0616 ⑧ 같은 요청 둘이 함께 처리돼도 이미지는 하나이고 진 쪽이 게시한 파일은 남지 않는다', async () => {
    const id = production();
    const key = randomUUID();
    const before = objects.published.size;
    const [a, b] = await Promise.all([upload(id, key), upload(id, key)]);
    expect([a.statusCode, b.statusCode]).toEqual([201, 201]);
    expect(read(a)).toEqual(read(b));
    expect(imagesOf(id)).toHaveLength(1);
    expect(objects.published.size - before).toBe(derivativeNames(1280).length);
  });

  test('ADR-0616 ⑨ 처리하는 사이 열 장이 차서 거절된 올리기는 기록하지 않는다. 자리가 나면 같은 키로 올라간다', async () => {
    const id = production();
    seedImages(repo, id, { poster: 0, detail: 9 });
    const [key, other] = [randomUUID(), randomUUID()];
    const both = await Promise.all([upload(id, key), upload(id, other, { alt: '무대' })]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    const lost = both[0]!.statusCode === 409 ? { key, alt: '출연진' } : { key: other, alt: '무대' };
    repo.images.delete(imagesOf(id)[0]!.id);
    expect((await upload(id, lost.key, { alt: lost.alt })).statusCode).toBe(201);
  });
});

describe('판매 승인 요청', () => {
  const BODY = {
    seller: { legalName: '(주)피켓공연', representative: '대표자', address: '서울 어딘가 1', phone: '02-0000-0000', email: 'seller@example.test', businessRegNo: '123-45-67890', mailOrderReportNo: '2026-서울-0001' },
    payoutAccount: { bankCode: '88', accountNumber: '1002-345-678901', holderName: '홍길동' },
    accessibleSeating: { confirmed: true as const },
  };
  const urlOf = (id: string) => `/v1/partner/productions/${id}/sale-review`;
  const submittable = () => {
    const id = production();
    seedImages(repo, id);
    seedProducer(repo, id);
    publishLayout(repo, id);
    return id;
  };

  test('ADR-0616 ⑩ 같은 키로 다시 보내면 같은 202이고 지급대행 등록을 다시 부르지 않는다', async () => {
    const id = submittable();
    const key = randomUUID();
    expect(read(await post(urlOf(id), key, BODY))).toEqual([202, { status: 'SUBMITTED' }]);
    expect(read(await post(urlOf(id), key, BODY))).toEqual([202, { status: 'SUBMITTED' }]);
    expect(payout.registers).toHaveLength(1);
  });

  test('ADR-0616 ⑪ 심사 중에 고쳐 보낸 내용은 받은 척하지 않고 409 sale-review-already-submitted이며 판매자 정보와 정산 계좌가 그대로다', async () => {
    const id = submittable();
    await post(urlOf(id), randomUUID(), BODY);
    const changed = { ...BODY, seller: { ...BODY.seller, representative: '새 대표' } };
    expect(refused(await post(urlOf(id), randomUUID(), changed))).toEqual([409, 'sale-review-already-submitted']);
    expect(repo.promoters.get(TENANT)?.representative).toBe('대표자');
    expect(payout.registers).toHaveLength(1);
  });

  test('ADR-0616 ⑫ 반려된 뒤에 온 앞 요청의 재전송은 접수됐다고 하지 않고 409이고, 새 키로는 다시 접수된다', async () => {
    const id = submittable();
    const key = randomUUID();
    await post(urlOf(id), key, BODY);
    repo.productions.set(id, { ...repo.productions.get(id)!, saleReview: 'REJECTED', rejectionReason: '포스터를 바꿔 주세요' });
    expect(refused(await post(urlOf(id), key, BODY))).toEqual([409, 'idempotent-result-superseded']);
    expect((await post(urlOf(id), randomUUID(), BODY)).statusCode).toBe(202);
  });

  test('ADR-0616 ⑬ 키가 없으면 400, 같은 키에 다른 판매자 정보면 422다. 거절된 요청은 기록하지 않아 고친 뒤 같은 키로 접수된다', async () => {
    const id = production();
    expect(refused(await post(urlOf(id), undefined, BODY))).toEqual([400, 'idempotency-key-invalid']);
    const key = randomUUID();
    expect(refused(await post(urlOf(id), key, BODY))).toEqual([422, 'sale-review-images-missing']);
    seedImages(repo, id);
    seedProducer(repo, id);
    publishLayout(repo, id);
    expect((await post(urlOf(id), key, BODY)).statusCode).toBe(202);
    expect(refused(await post(urlOf(id), key, { ...BODY, seller: { ...BODY.seller, phone: '02-1111-1111' } }))).toEqual([422, 'idempotency-key-reused']);
  });

  test('ADR-0616 ⑯ 심사 상태를 읽은 바로 뒤에 앞의 같은 요청이 접수를 마쳐도, 재전송은 지난 답이라고 하지 않고 같은 202다', async () => {
    const id = submittable();
    /** 멱등 기록을 찾기 바로 전에 끼어드는 일 */
    let beforeLookup: (() => Promise<unknown>) | undefined;
    class InterruptedStore extends MemorySaleStore {
      override async wasSent(once: RequestOnce): Promise<boolean> {
        const interrupt = beforeLookup;
        beforeLookup = undefined;
        await interrupt?.();
        return super.wasSent(once);
      }
    }
    const reviews = new RequestSaleReview(new InterruptedStore(repo), clock, payout);
    const send = () => reviews.request({ productionId: id, tenantId: TENANT, body: BODY, once });
    const once = onceOf('REQUEST_SALE_REVIEW');
    beforeLookup = send;
    expect(await send()).toEqual({ status: 'SUBMITTED' });
    expect(payout.registers).toHaveLength(1);
  });

  test('ADR-0616 ⑭ 멱등 기록에 남는 지문에는 계좌번호가 들어가지 않는다', async () => {
    const seen: { requestHash: Uint8Array }[] = [];
    const { MemoryIdempotency } = await import('../src/modules/catalog/index.js');
    const find = MemoryIdempotency.prototype.find;
    MemoryIdempotency.prototype.find = function (once) {
      seen.push(once);
      return find.call(this, once);
    };
    try {
      for (const accountNumber of ['1002-345-678901', '1002-345-678902']) {
        const id = submittable();
        await post(urlOf(id), randomUUID(), { ...BODY, payoutAccount: { ...BODY.payoutAccount, accountNumber } });
        const hashes = new Set(seen.splice(0).map((o) => Buffer.from(o.requestHash).toString('hex')));
        const { seller, accessibleSeating } = BODY;
        expect(hashes).toEqual(new Set([createHash('sha256').update(JSON.stringify([id, seller, { bankCode: '88', holderName: '홍길동' }, accessibleSeating])).digest('hex')]));
      }
    } finally {
      MemoryIdempotency.prototype.find = find;
    }
  });
});

describe('core 0152·0153 멱등 작업', () => {
  const sql = (tag: string) => readFileSync(fileURLToPath(new URL(`../migrations/${tag}.sql`, import.meta.url)), 'utf8').replace(/--[^\n]*/g, '');
  const names = (s: string) => [...s.matchAll(/'([A-Z][A-Z_]+)'/g)].map((m) => m[1]!);
  const NEW = ['CREATE_PARTNER_WEBHOOK', 'ROTATE_PARTNER_WEBHOOK_SECRET', 'UPLOAD_PRODUCTION_IMAGE', 'REQUEST_SALE_REVIEW'];
  const lists = (s: string) => [...s.matchAll(/\b(?:IN|in) \(([^)]*)\)/g)].map((m) => names(m[1]!));

  test('ADR-0616 ⑮ CHECK와 core_partner 정책의 작업 목록은 0093의 것에 넷만 더한 것이고, 다른 역할은 건드리지 않으며 검증은 따로 한다', () => {
    const [before, after] = [sql('0093_partner_product_idempotency'), sql('0152_partner_write_idempotency')];
    expect(lists(after)).toEqual(lists(before).map((l) => [...l, ...NEW]));
    expect(lists(after)).toHaveLength(5);
    expect(after).toMatch(/NOT VALID/);
    expect(after).not.toMatch(/\bTO core_(app|ops|maintenance)\b|\b(GRANT|REVOKE)\b/);
    expect(sql('0153_partner_write_idempotency_validate').trim()).toBe('ALTER TABLE "idempotency_record" VALIDATE CONSTRAINT "idempotency_record_operation_check";');
  });
});
