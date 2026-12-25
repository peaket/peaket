// 공연 그림을 내리고 되돌리기와 법적 요청 중지 때의 그림(ADR-0582 결정 5·6, D25-17·18, POL-044) [PostgreSQL·실제 HTTP].
// 운영과 같은 DB 역할로 띄운 서비스를 부르고, 파일은 메모리 저장소로 본다(S3 자리의 공개 여부는 image-store-s3.int가 본다).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, type Database, fakeClock } from '@peaket/platform';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { CORE_MAINTENANCE_TASK_NAMES } from '../src/maintenance-tasks.js';
import { DrizzleSaleStore } from '../src/modules/catalog/adapters/db/drizzle-sale-store.js';
import { event, place, production, productionImage, promoter } from '../src/modules/catalog/adapters/db/schema.js';
import { DrizzleProductionImagePlacement, DrizzleSearchReadModel, MemoryCdnInvalidation, MemoryImageObjectStore, PlaceProductionImages } from '../src/modules/catalog/index.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const H = 3_600_000;
const NOW = Date.parse('2026-12-25T03:00:00.000Z');
const clock = fakeClock({ now: NOW });
const TOKEN = 'int-test-token-image-moderation';
const TENANT = randomUUID();
const PLACE = randomUUID();
const identity = new FakeIdentity();
const objects = new MemoryImageObjectStore();
const cdn = new MemoryCdnInvalidation();

let pg: PostgresContainer;
let admin: Database;
let app: Database;
let partner: Database;
let ops: Database;
let maintenance: Database;
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-image-moderation-it', max: 4 });
  app = await loginFor(admin, pg, 'core_app_img', 'core_app', 4);
  partner = await loginFor(admin, pg, 'core_partner_img', 'core_partner', 4);
  ops = await loginFor(admin, pg, 'core_ops_img', 'core_ops', 4);
  maintenance = await loginFor(admin, pg, 'core_maintenance_img', 'core_maintenance', 2);
  await admin.db.insert(promoter).values({ id: TENANT, legalName: '(주)피켓공연' });
  await admin.db.insert(place).values({ id: PLACE, name: '피켓홀', address: '서울 어딘가 1', region: '서울', createdBy: randomUUID() });
  process.env.PEAKET_INTERNAL_TOKEN = TOKEN;
  svc = await createService({
    name: 'core-svc-image-moderation',
    module: AppModule.register({ database: app, notifyDatabase: app, partnerDatabase: partner, opsDatabase: ops, media: testMedia({ cdn, store: objects }) }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
}, 240_000);
afterAll(async () => {
  delete process.env.PEAKET_INTERNAL_TOKEN;
  await svc?.close().catch(() => undefined);
  await Promise.allSettled([app?.close(), partner?.close(), ops?.close(), maintenance?.close(), admin?.close()]);
  pg?.stop();
});

const rows = async (text: string, values: unknown[] = []) => (await admin.pool.query(text, values)).rows as Record<string, unknown>[];
const keysOf = (id: string) => [`production/${id}/320.avif`, `production/${id}/640.webp`];
const publicOf = (id: string) => [...objects.published.keys()].filter((k) => k.includes(id)).sort();
const hiddenOf = (id: string) => [...objects.hidden.keys()].filter((k) => k.includes(id)).sort();
const hiddenKeys = (id: string) => keysOf(id).map((k) => `hidden/${k}`);

interface Seeded {
  productionId: string;
  eventId: string;
  poster: string;
  detail: string;
}
async function seeded(title: string, o: { approved?: boolean } = {}): Promise<Seeded> {
  const [productionId, eventId, poster, detail] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const approved = o.approved ?? true;
  await admin.db.transaction(async (tx) => {
    await tx.insert(production).values({ id: productionId, promoterId: TENANT, placeId: PLACE, title, genre: '콘서트', ...(approved ? { saleReview: 'APPROVED' as const, saleApprovedAt: new Date(NOW - 24 * H) } : {}) });
    await tx.insert(event).values({ id: eventId, productionId, promoterId: TENANT, venueId: null, openAt: new Date(NOW - 2 * H), startsAt: new Date(NOW + 30 * 24 * H), endsAt: new Date(NOW + 30 * 24 * H + 2 * H), perPersonLimit: 4, version: 1 });
    for (const [id, kind] of [[poster, 'POSTER'], [detail, 'DETAIL']] as const) {
      await tx.insert(productionImage).values({ id, productionId, promoterId: TENANT, kind, alt: `${title} ${kind}`, displayOrder: 0, width: 1200, height: 1600, createdAt: new Date(NOW), updatedAt: new Date(NOW) });
    }
  });
  await admin.transaction((tx) => new DrizzleSearchReadModel(admin).sync(tx, [productionId], new Date(NOW)));
  for (const key of [poster, detail].flatMap(keysOf)) await objects.putPublic(key, new TextEncoder().encode(key), 'image/webp');
  return { productionId, eventId, poster, detail };
}

const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, any>;
const post = (imageId: string, what: 'takedown' | 'restoration', body: Record<string, unknown>, headers = identity.ops('cs_agent')) =>
  svc.http.inject({ method: 'POST', url: `/v1/ops/production-images/${imageId}/${what}`, headers: { ...headers, 'content-type': 'application/json' }, payload: JSON.stringify(body) });
const list = (p: Seeded, headers = identity.ops('cs_agent')) => svc.http.inject({ method: 'GET', url: `/v1/ops/productions/${p.productionId}/images`, headers });
const summary = async (p: Seeded) => svc.http.inject({ method: 'GET', url: `/v1/events/${p.eventId}` });
const suspend = (p: Seeded, body: Record<string, unknown>) =>
  svc.http.inject({ method: 'POST', url: `/internal/v1/events/${p.eventId}/sale-review-result`, headers: { 'content-type': 'application/json', 'x-peaket-internal-token': TOKEN }, payload: JSON.stringify(body) });
const inbox = (p: Seeded) => rows('select kind, vars from partner_inbox where target_id = $1 order by created_at, kind', [p.productionId]);
const searchPoster = async (p: Seeded) => (await rows('select poster_image_id from search_document where production_id = $1', [p.productionId]))[0]!.poster_image_id;
const placer = (store = objects) => new PlaceProductionImages(new DrizzleProductionImagePlacement(maintenance), store, cdn);

describe('관제가 공연 그림 한 장을 내리고 되돌린다', () => {
  test('IMG-31 포스터를 내리면 공연 상세·검색·공개 주소에서 빠지고, 기록과 파트너 알림이 남으며, 판매는 이어진다', async () => {
    const p = await seeded('그림 내림');
    expect(json(await summary(p)).posterUrl).toContain(p.poster);
    const cs = identity.ops('cs_agent');
    const paths = cdn.pathCalls.length;
    const r = await post(p.poster, 'takedown', { basis: 'RIGHTS', reason: ' 사진 사용 허락 없음 ' }, cs);
    expect([r.statusCode, json(r)]).toEqual([200, { takenDown: true }]);

    const after = await summary(p);
    expect(after.statusCode).toBe(200);
    expect(json(after).posterUrl).toBeUndefined();
    expect(json(after).detailImages.map((i: { url: string }) => i.url)).toEqual([expect.stringContaining(p.detail)]);
    expect(await searchPoster(p)).toBeNull();
    expect([publicOf(p.poster), hiddenOf(p.poster), publicOf(p.detail)]).toEqual([[], hiddenKeys(p.poster), keysOf(p.detail)]);
    expect(cdn.pathCalls.slice(paths)).toEqual([[`/production/${p.poster}/*`], ['/v1/search*']]);
    // 표시 판본은 닫히고 내린 그림이 없는 새 판본이 생긴다. 내린 그림은 앞 판본이 가리킨다
    expect((await rows("select shown_to is null as open, content->'images' as images from production_revision where production_id = $1 order by revision_no", [p.productionId])).map((x) => [x.open, (x.images as { imageId: string }[]).map((i) => i.imageId).sort()])).toEqual([
      [false, [p.poster, p.detail].sort()],
      [true, [p.detail]],
    ]);

    const seen = json(await list(p, identity.ops('operator')));
    expect(seen.images.map((i: Record<string, unknown>) => [i.kind, i.takenDownAt !== null])).toEqual([['POSTER', true], ['DETAIL', false]]);
    // 내려간 그림은 목록에 싣지 않는다
    expect(seen.images.map((i: Record<string, unknown>) => i.hidden)).toEqual([true, false]);
    expect(seen.images[0].preview).toBeNull();
    expect(seen.images[1].preview).toContain(`/production/${p.detail}/320.webp`);
    expect(seen.images[0].takedowns).toEqual([expect.objectContaining({ basis: 'RIGHTS', reason: '사진 사용 허락 없음', takenDownAt: new Date(NOW).toISOString(), takenDownBy: cs['x-user-id'], restoredAt: null, restoredBy: null, restoreReason: null })]);
    expect(await inbox(p)).toEqual([{ kind: 'PRODUCTION_IMAGE_TAKEN_DOWN', vars: { productionTitle: '그림 내림', imageKind: 'POSTER', basis: 'RIGHTS', reason: '사진 사용 허락 없음' } }]);

    const mine = await svc.http.inject({ method: 'GET', url: `/v1/partner/productions/${p.productionId}`, headers: identity.partner(TENANT) });
    expect(json(mine).images.find((i: { imageId: string }) => i.imageId === p.poster)).toMatchObject({ takenDownAt: new Date(NOW).toISOString(), derivatives: {} });

    // 같은 조치를 다시 보내면 기록도 알림도 늘지 않는다
    expect((await post(p.poster, 'takedown', { basis: 'POLICY', reason: '다시' })).statusCode).toBe(200);
    expect(await inbox(p)).toHaveLength(1);
    expect(await rows('select 1 from production_image_takedown where image_id = $1', [p.poster])).toHaveLength(1);
  });

  test('IMG-32 되돌리면 같은 공개 주소로 다시 보이고 기록에 되돌린 사람과 까닭이 남는다. 내린 적이 없는 그림은 409다', async () => {
    const p = await seeded('그림 되돌림');
    const never = await post(p.detail, 'restoration', { reason: '실수' });
    expect([never.statusCode, json(never).type]).toEqual([409, 'https://peaket.example/problems/production-image-not-taken-down']);
    await post(p.poster, 'takedown', { basis: 'POLICY', reason: '확인 필요' });
    const lead = identity.ops('cs_lead');
    expect(json(await post(p.poster, 'restoration', { reason: '문제 없음' }, lead))).toEqual({ takenDown: false });
    expect(json(await summary(p)).posterUrl).toContain(p.poster);
    expect(await searchPoster(p)).toBe(p.poster);
    expect(publicOf(p.poster)).toEqual(keysOf(p.poster));
    expect(new TextDecoder().decode(objects.published.get(keysOf(p.poster)[0]!)!.bytes)).toBe(keysOf(p.poster)[0]);
    expect(objects.published.get(keysOf(p.poster)[0]!)!.contentType).toBe('image/avif');
    expect(json(await list(p)).images[0].takedowns).toEqual([expect.objectContaining({ restoredBy: lead['x-user-id'], restoreReason: '문제 없음', restoredAt: new Date(NOW).toISOString() })]);
    expect((await inbox(p)).map((x) => x.kind).sort()).toEqual(['PRODUCTION_IMAGE_RESTORED', 'PRODUCTION_IMAGE_TAKEN_DOWN']);
    expect((await post(p.poster, 'restoration', { reason: '다시' })).statusCode).toBe(200);
    expect(await inbox(p)).toHaveLength(2);
  });

  test('IMG-33 CS 담당자만 조치하고, 근거와 까닭이 없거나 없는 그림이면 거절한다 [ASVS v5.0.0-8.2.1] [ASVS v5.0.0-8.2.2]', async () => {
    const p = await seeded('권한');
    const body = { basis: 'POLICY', reason: '까닭' };
    for (const role of ['viewer', 'operator', 'commander'] as const) {
      expect((await post(p.poster, 'takedown', body, identity.ops(role))).statusCode, role).toBe(403);
      expect((await post(p.poster, 'restoration', { reason: '까닭' }, identity.ops(role))).statusCode, role).toBe(403);
    }
    expect((await list(p, identity.ops('viewer'))).statusCode).toBe(403);
    expect((await post(p.poster, 'takedown', body, identity.partner(TENANT))).statusCode).toBeGreaterThanOrEqual(401);
    for (const bad of [{ reason: '까닭' }, { basis: 'POLICY' }, { basis: 'POLICY', reason: '   ' }, { basis: 'OTHER', reason: '까닭' }, { ...body, reason: '가'.repeat(501) }]) {
      expect((await post(p.poster, 'takedown', bad)).statusCode, JSON.stringify(bad).slice(0, 60)).toBe(400);
    }
    for (const missing of [randomUUID(), 'not-a-uuid']) expect((await post(missing, 'takedown', body)).statusCode, missing).toBe(404);
    expect((await list({ ...p, productionId: randomUUID() })).statusCode).toBe(404);
    expect(await rows('select 1 from production_image_takedown where production_id = $1', [p.productionId])).toEqual([]);
    // 파트너 역할은 내린 표시를 풀거나 기록을 읽지 못한다
    await expect(partner.pool.query('update production_image set taken_down_at = null')).rejects.toMatchObject({ code: '42501' });
    await expect(partner.pool.query('select 1 from production_image_takedown')).rejects.toMatchObject({ code: '42501' });
  });

  test('IMG-34 파일을 옮기지 못해도 화면에서는 빠지고, 정비 일이 나중에 옮긴다', async () => {
    const p = await seeded('옮기기 실패');
    const put = objects.putHidden.bind(objects);
    objects.putHidden = () => Promise.reject(new Error('s3'));
    try {
      expect((await post(p.poster, 'takedown', { basis: 'LEGAL_REPORT', reason: '신고' })).statusCode).toBe(200);
      expect(await placer().run()).toEqual({ moved: 0, failed: 1 });
    } finally {
      objects.putHidden = put;
    }
    expect(json(await summary(p)).posterUrl).toBeUndefined();
    expect(publicOf(p.poster)).toEqual(keysOf(p.poster));
    expect(await placer().run()).toEqual({ moved: 1, failed: 0 });
    expect([publicOf(p.poster), hiddenOf(p.poster)]).toEqual([[], hiddenKeys(p.poster)]);
    expect(await placer().run()).toEqual({ moved: 0, failed: 0 });
    expect(CORE_MAINTENANCE_TASK_NAMES).toContain('production-image-place');
  });

  test('IMG-35 내려간 포스터는 판매 승인에 필요한 그림으로 세지 않고, 새 포스터를 올리면 다시 센다', async () => {
    const p = await seeded('승인 조건', { approved: false });
    const [asPartner, asOps] = [new DrizzleSaleStore(partner), new DrizzleSaleStore(ops)];
    const kinds = async () => [...(await asPartner.imageKinds(p.productionId, TENANT))].sort();
    const down = () => asOps.withLockedProduction(p.productionId, TENANT, async (tx) => [...(await tx.takenDownImageKinds())]);
    expect([await kinds(), await down()]).toEqual([['DETAIL', 'POSTER'], []]);
    await post(p.poster, 'takedown', { basis: 'POLICY', reason: '까닭' });
    expect([await kinds(), await down()]).toEqual([['DETAIL'], ['POSTER']]);
    await admin.db.transaction(async (tx) => {
      await tx.delete(productionImage).where(eq(productionImage.id, p.poster));
      await tx.insert(productionImage).values({ id: randomUUID(), productionId: p.productionId, promoterId: TENANT, kind: 'POSTER', alt: '새 포스터', displayOrder: 0, width: 1200, height: 1600, createdAt: new Date(NOW), updatedAt: new Date(NOW) });
    });
    expect([await kinds(), await down()]).toEqual([['DETAIL', 'POSTER'], []]);
    // 조치 기록은 그림을 지워도 남고, 되돌릴 수 없게 된 때부터 3년을 센다
    expect(await rows('select restored_at, image_removed_at is not null as removed from production_image_takedown where image_id = $1', [p.poster])).toEqual([{ restored_at: null, removed: true }]);
  });

  test('IMG-36 요청 뒤 포스터가 내려갔으면 판매 승인이 422 sale-review-images-missing이다', async () => {
    const p = await seeded('승인 거절');
    await admin.pool.query("update production set sale_review = 'SUBMITTED' where id = $1", [p.productionId]);
    await admin.pool.query('update event set open_at = $2 where production_id = $1', [p.productionId, new Date(NOW + 24 * H)]);
    await post(p.poster, 'takedown', { basis: 'POLICY', reason: '까닭' });
    const r = await svc.http.inject({ method: 'POST', url: `/v1/ops/sale-reviews/${p.productionId}/approvals`, headers: { ...identity.ops('operator'), 'content-type': 'application/json' }, payload: JSON.stringify({ scales: [{ eventId: p.eventId, scale: 'SMALL' }] }) });
    expect([r.statusCode, json(r)]).toEqual([422, expect.objectContaining({ type: 'https://peaket.example/problems/sale-review-images-missing', missing: ['POSTER'] })]);
    expect((await rows('select sale_review from production where id = $1', [p.productionId]))[0]!.sale_review).toBe('SUBMITTED');
  });
});

describe('공연 찾기와 비공개 그림 열어 보기', () => {
  const find = (q: string, headers = identity.ops('cs_agent')) => svc.http.inject({ method: 'GET', url: `/v1/ops/productions?q=${encodeURIComponent(q)}`, headers });
  const open = (imageId: string, headers = identity.ops('cs_agent')) => svc.http.inject({ method: 'POST', url: `/v1/ops/production-images/${imageId}/views`, headers });

  test('IMG-41 이름의 일부나 공연·회차·그림의 ID와 주소로 찾고, 찾기 글의 %는 글자로 본다', async () => {
    const p = await seeded('별빛 100% 콘서트');
    const other = await seeded('별빛 1000 콘서트', { approved: false });
    await post(p.poster, 'takedown', { basis: 'POLICY', reason: '까닭' });
    const row = { productionId: p.productionId, title: '별빛 100% 콘서트', promoterName: '(주)피켓공연', saleReview: 'APPROVED', takenDownCount: 1 };
    for (const q of [' 100%콘 ', p.productionId, p.eventId.toUpperCase(), `https://img.peaket.test/production/${p.detail}/640.webp`]) expect(json(await find(q)), q).toEqual({ items: [row], hasMore: false });
    expect(json(await find('별빛 100')).items.map((x: { productionId: string }) => x.productionId).sort()).toEqual([p.productionId, other.productionId].sort());
    expect(json(await find(randomUUID()))).toEqual({ items: [], hasMore: false });
    for (const bad of ['', '   ', '가'.repeat(201)]) expect((await find(bad)).statusCode, bad.slice(0, 5)).toBe(400);
    expect((await find('별빛', identity.ops('viewer'))).statusCode).toBe(403);
  });

  test('IMG-42 [ASVS v5.0.0-16.2.1] 비공개 그림은 열 때마다 누가 언제 열었는지 남기고, 기록하지 못하면 주지 않으며, 공개 중인 그림은 열람으로 치지 않는다', async () => {
    const p = await seeded('열람 기록');
    await post(p.poster, 'takedown', { basis: 'LEGAL_REPORT', reason: '신고' });
    const viewer = identity.ops('operator');
    const views = () => rows('select viewed_by, viewed_at from production_image_view where production_id = $1', [p.productionId]);
    const r = await open(p.poster, viewer);
    expect([r.statusCode, r.headers['cache-control'], json(r)]).toEqual([200, 'no-store', { image: `data:image/webp;base64,${Buffer.from(keysOf(p.poster)[1]!).toString('base64')}` }]);
    expect(await views()).toEqual([{ viewed_by: viewer['x-user-id'], viewed_at: new Date(NOW) }]);
    expect((await open(p.detail)).statusCode).toBe(404);
    expect((await open(p.poster, identity.ops('viewer'))).statusCode).toBe(403);
    expect(await views()).toHaveLength(1);
    await admin.pool.query('alter table production_image_view add constraint block_it check (false) not valid');
    try {
      const failed = await open(p.poster);
      expect(failed.statusCode).toBeGreaterThanOrEqual(500);
      expect(failed.payload).not.toContain('base64');
    } finally {
      await admin.pool.query('alter table production_image_view drop constraint block_it');
    }
    // 열람 기록은 관제 역할도 고치거나 지우지 못한다
    for (const text of ['delete from production_image_view', 'update production_image_view set viewed_at = now()']) await expect(ops.pool.query(text)).rejects.toMatchObject({ code: '42501' });
  });
});

describe('법적 요청으로 판매를 중지한 공연의 그림', () => {
  test('IMG-37 법적 요청이면 그림을 비공개 자리로 옮기고, 다시 팔면 같은 주소로 되돌리되 따로 내린 그림은 그대로 둔다', async () => {
    const p = await seeded('법적 중지');
    await post(p.detail, 'takedown', { basis: 'RIGHTS', reason: '까닭' });
    expect((await suspend(p, { kind: 'SUSPENDED', approvalId: 'AP-IMG-1', reasonCode: 'LEGAL_REQUEST', reason: '법원 요청' })).statusCode).toBe(200);
    expect([publicOf(p.poster), hiddenOf(p.poster), publicOf(p.detail)]).toEqual([[], hiddenKeys(p.poster), []]);
    expect((await summary(p)).statusCode).toBe(410);
    expect((await suspend(p, { kind: 'RESUMED', approvalId: 'AP-IMG-2' })).statusCode).toBe(200);
    expect([publicOf(p.poster), publicOf(p.detail)]).toEqual([keysOf(p.poster), []]);
    expect(json(await summary(p)).posterUrl).toContain(p.poster);
    expect(json(await summary(p)).detailImages).toEqual([]);
  });

  test('IMG-38 사기 의심(D25-27)을 비롯한 다른 까닭의 중지는 그림을 옮기지 않는다', async () => {
    for (const reasonCode of ['SELLER_IDENTITY', 'FRAUD_SUSPECTED', 'OTHER']) {
      const p = await seeded(`중지 ${reasonCode}`);
      expect((await suspend(p, { kind: 'SUSPENDED', approvalId: `AP-${reasonCode}`, reasonCode, reason: '일정 변경' })).statusCode).toBe(200);
      expect([publicOf(p.poster), hiddenOf(p.poster)], reasonCode).toEqual([keysOf(p.poster), []]);
    }
    expect(await placer().run()).toEqual({ moved: 0, failed: 0 });
  });

  test('IMG-39 옮기는 사이 다시 팔기 시작하면 그림이 비공개 자리에 남지 않는다', async () => {
    const p = await seeded('겹친 재개');
    await admin.pool.query("update production set sale_review = 'SUSPENDED', suspension_reason_code = 'LEGAL_REQUEST' where id = $1", [p.productionId]);
    const put = objects.putHidden.bind(objects);
    let resumed = false;
    objects.putHidden = async (key, bytes) => {
      if (!resumed) {
        resumed = true;
        await admin.pool.query("update production set sale_review = 'APPROVED', suspension_reason_code = null where id = $1", [p.productionId]);
      }
      return put(key, bytes);
    };
    try {
      expect((await placer().run({ productionId: p.productionId })).failed).toBe(0);
    } finally {
      objects.putHidden = put;
    }
    expect([publicOf(p.poster), publicOf(p.detail)]).toEqual([keysOf(p.poster), keysOf(p.detail)]);
    expect(await rows("select 1 from production_image where production_id = $1 and location <> 'PUBLIC'", [p.productionId])).toEqual([]);
  });
});
