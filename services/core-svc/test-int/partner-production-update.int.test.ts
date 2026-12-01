// 실제 PostgreSQL 통합 시험: 공연 등록 정보 고치기(openapi PATCH /v1/partner/productions/{productionId} updatePartnerProduction,
// FR-022, SCR-021 1단계, ADR-0198 결정 1, ADR-0261 결정 1).
// 0060 권한으로 core_partner가 등록 칸을 바로 쓰는지, 승인 이력이 있어도 재승인 대기 없이 공개본·production_artist·search_alias가
// 즉시 바뀌는지, 공개 중인 공연이면 커밋 뒤 검색 읽기 모델(search_document)이 core_ops 연결로 다시 계산되는지,
// 공연장 변경 409와 판 불일치 412를 본다. 단위 시험은 test/partner-production-update.http.test.ts가 맡는다.
import 'reflect-metadata';
import { createDatabase, createService, type Database, ensureOutboxPartitions, fakeClock, systemClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { DrizzleSearchReadModel } from '../src/modules/catalog/adapters/db/drizzle-search-read-model.js';
import { artist, event, place, production, productionArtist, promoter, searchAlias } from '../src/modules/catalog/adapters/db/schema.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const NOW = Date.parse('2026-11-15T00:00:00.000Z');
const A = randomUUID();
const B = randomUUID();
const PLACE = randomUUID();
const OTHER_PLACE = randomUUID();
const DRAFT = randomUUID();
const APPROVED = randomUUID();
const EVENT = randomUUID();
const ARTIST_OLD = randomUUID();
const ARTIST_NEW = randomUUID();
const OPERATOR_ALIAS = randomUUID();
const P = 'https://peaket.example/problems/';

let pg: PostgresContainer;
let admin: Database;
let app: Database;
let partner: Database;
let ops: Database;
let svc: Awaited<ReturnType<typeof createService>>;
const identity = new FakeIdentity();

const rows = <T>(r: unknown) => (r as { rows: T[] }).rows;
const patch = (productionId: string, body: unknown, ifMatch: string | null = '"1"', h = identity.partner(A)) =>
  svc.http.inject({
    method: 'PATCH',
    url: `/v1/partner/productions/${productionId}`,
    headers: { ...h, 'content-type': 'application/json', ...(ifMatch ? { 'if-match': ifMatch } : {}) },
    payload: JSON.stringify(body),
  });
const problem = (r: { payload: string }) => JSON.parse(r.payload) as { type: string };
const liveAliases = async (productionId: string) =>
  (await admin.db.select({ alias: searchAlias.alias, source: searchAlias.source }).from(searchAlias).where(and(eq(searchAlias.targetId, productionId), isNull(searchAlias.removedAt)))).map((r) => r.alias);

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-test', max: 4 });
  await ensureOutboxPartitions(admin, systemClock);
  app = await loginFor(admin, pg, 'core_app_login', 'core_app', 2);
  partner = await loginFor(admin, pg, 'core_partner_login', 'core_partner', 2);
  ops = await loginFor(admin, pg, 'core_ops_login', 'core_ops', 2);

  await admin.db.insert(promoter).values([
    { id: A, legalName: '(주)피켓공연', representative: '김대표', address: '서울시 마포구 어딘가 1', phone: '02-0000-0001', email: 'seller-a@example.test', businessRegNo: '123-45-67890', mailOrderReportNo: '2026-서울-0001' },
    { id: B, legalName: '(주)다른공연', representative: '이대표', address: '부산시 해운대구 어딘가 2', phone: '051-000-0002', email: 'seller-b@example.test', businessRegNo: '987-65-43210', mailOrderReportNo: '2026-부산-0002' },
  ]);
  await admin.db.insert(place).values([
    { id: PLACE, name: '피켓홀', address: '서울 어딘가 1', region: '서울', createdBy: randomUUID() },
    { id: OTHER_PLACE, name: '새 홀', address: '서울 어딘가 2', region: '서울', createdBy: randomUUID() },
  ]);
  await admin.db.insert(artist).values([
    { id: ARTIST_OLD, name: '루멘밴드', createdBy: randomUUID() },
    { id: ARTIST_NEW, name: '새 밴드', createdBy: randomUUID() },
  ]);
  await admin.db.insert(production).values([
    { id: DRAFT, promoterId: A, placeId: PLACE, title: '초안 공연', genre: '연극', saleReview: 'DRAFT' },
    { id: APPROVED, promoterId: A, placeId: PLACE, title: '겨울 콘서트', genre: '콘서트', saleReview: 'APPROVED', saleApprovedAt: new Date('2026-10-01T00:00:00Z'), version: 4 },
  ]);
  await admin.db.insert(event).values({ id: EVENT, productionId: APPROVED, promoterId: A, venueId: null, openAt: new Date('2026-12-01T11:00:00Z'), startsAt: new Date('2026-12-20T10:00:00Z'), endsAt: new Date('2026-12-20T12:00:00Z') });
  await admin.db.insert(productionArtist).values([
    { productionId: APPROVED, artistId: ARTIST_OLD, sortOrder: 0 },
    { productionId: DRAFT, artistId: ARTIST_OLD, sortOrder: 0 },
  ]);
  await admin.db.insert(searchAlias).values([
    { id: randomUUID(), targetKind: 'PRODUCTION', targetId: APPROVED, alias: '옛 이름', source: 'PARTNER', createdBy: randomUUID() },
    // 운영자가 고친 다른 이름은 이 경로가 건드리지 않는다(ADR-0177)
    { id: OPERATOR_ALIAS, targetKind: 'PRODUCTION', targetId: APPROVED, alias: '운영자 이름', source: 'OPERATOR', createdBy: randomUUID() },
  ]);
  // 승인된 공연은 이미 검색 읽기 모델에 있다(공개 공연). 이 상태에서 고쳐 그 줄이 다시 계산되는지 본다
  const sync = new DrizzleSearchReadModel(admin);
  await admin.transaction((tx) => sync.sync(tx, [APPROVED], new Date(NOW)));

  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ database: app, notifyDatabase: app, partnerDatabase: partner, opsDatabase: ops, media: testMedia() }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
}, 180_000);

afterAll(async () => {
  await svc?.close();
  await app?.close();
  await partner?.close();
  await ops?.close();
  await admin?.close();
  pg?.stop();
});

describe('공연 등록 정보 고치기 실제 PostgreSQL(0060)', () => {
  test('S-T43 ① 초안은 core_partner 권한으로 공개본을 바로 고치고 아티스트·다른 이름도 바뀐다', async () => {
    const r = await patch(DRAFT, { title: '고친 초안', genre: '뮤지컬', ageRating: '만 12세 이상', runningMinutes: 100, aliases: ['새 다른 이름'] });
    expect(r.statusCode, r.payload).toBe(200);
    expect(r.headers['etag']).toBe('"2"');
    const [p] = await admin.db.select().from(production).where(eq(production.id, DRAFT));
    expect(p).toMatchObject({ title: '고친 초안', genre: '뮤지컬', ageRating: '만 12세 이상', runningMinutes: 100, version: 2, saleReview: 'DRAFT' });
    expect(await liveAliases(DRAFT)).toEqual(['새 다른 이름']);
  });

  test('S-T43 ② 승인된 공연도 재승인 대기 없이 제목·출연진·다른 이름이 공개본과 검색 읽기 모델에 즉시 반영된다', async () => {
    const [{ version: before }] = rows<{ version: string | number }>(await admin.db.execute(sql`select version from search_version where id = 1`));
    const r = await patch(APPROVED, { title: '새 제목', artists: [{ artistId: ARTIST_NEW }], aliases: ['새 이름'] }, '"4"');
    expect(r.statusCode, r.payload).toBe(200);
    expect(r.headers['etag']).toBe('"5"');
    const out = JSON.parse(r.payload) as Record<string, unknown>;
    // 재승인 대상이 아니므로 상태·대기 표시가 그대로이고 응답이 바뀐 값을 싣는다(planning/03 §2.14 T7)
    expect(out).toMatchObject({ title: '새 제목', aliases: expect.arrayContaining(['새 이름']), saleReview: 'APPROVED', hasPendingRevision: false, version: 5 });
    expect(out.artists).toEqual([{ artistId: ARTIST_NEW, name: '새 밴드' }]);

    // 공개본(공연 행·아티스트 연결·다른 이름)이 즉시 바뀐다
    const [p] = await admin.db.select().from(production).where(eq(production.id, APPROVED));
    expect(p).toMatchObject({ title: '새 제목', genre: '콘서트', placeId: PLACE, saleReview: 'APPROVED', version: 5 });
    expect((await admin.db.select({ artistId: productionArtist.artistId }).from(productionArtist).where(eq(productionArtist.productionId, APPROVED))).map((x) => x.artistId)).toEqual([ARTIST_NEW]);
    // 파트너가 적은 다른 이름만 갈린다(운영자 이름은 남는다). 지운 행은 removed_at으로 남는다
    expect((await liveAliases(APPROVED)).sort()).toEqual(['새 이름', '운영자 이름'].sort());
    const removed = await admin.db.select({ removedAt: searchAlias.removedAt }).from(searchAlias).where(and(eq(searchAlias.targetId, APPROVED), eq(searchAlias.alias, '옛 이름')));
    expect(removed[0]?.removedAt).not.toBeNull();

    // 커밋 뒤 검색 읽기 모델이 다시 계산된다(docs/features/search.md §2.3 '공연 정보 변경')
    const [doc] = rows<{ title: string; aliases: string[]; artists: { artistId: string; name: string }[] }>(await admin.db.execute(sql`select title, aliases, artists from search_document where production_id = ${APPROVED}::uuid`));
    expect(doc?.title).toBe('새 제목');
    expect(doc?.aliases).toEqual(expect.arrayContaining(['새 이름']));
    expect(doc?.artists).toEqual([{ artistId: ARTIST_NEW, name: '새 밴드' }]);
    const [{ version: after }] = rows<{ version: string | number }>(await admin.db.execute(sql`select version from search_version where id = 1`));
    expect(Number(after)).toBeGreaterThan(Number(before));
  });

  test('S-T43 ③ 승인 이력이 있는 공연의 공연장 변경은 409 sale-setting-locked이고 공연 행이 그대로다', async () => {
    const r = await patch(APPROVED, { placeId: OTHER_PLACE }, '"5"');
    expect(r.statusCode).toBe(409);
    expect(problem(r).type).toBe(`${P}sale-setting-locked`);
    const [p] = await admin.db.select().from(production).where(eq(production.id, APPROVED));
    expect(p).toMatchObject({ placeId: PLACE, version: 5 });
    expect((await patch(APPROVED, { newPlace: { name: '새 홀', address: '서울 어딘가 2' } }, '"5"')).statusCode).toBe(409);
  });

  test('S-T43 ④ 판이 다르면 412 precondition-failed, If-Match가 없으면 428이고 아무것도 바뀌지 않는다', async () => {
    const stale = await patch(APPROVED, { title: '바뀌면 안 됨' }, '"3"');
    expect(stale.statusCode).toBe(412);
    expect(problem(stale).type).toBe(`${P}precondition-failed`);
    const none = await patch(APPROVED, { title: '바뀌면 안 됨' }, null);
    expect(none.statusCode).toBe(428);
    const [p] = await admin.db.select().from(production).where(eq(production.id, APPROVED));
    expect(p).toMatchObject({ title: '새 제목', version: 5 });
  });

  test('S-T43 ⑤ 다른 테넌트의 공연은 없는 공연과 같은 404이고 행이 바뀌지 않는다 [ASVS v5.0.0-8.2.2]', async () => {
    const r = await patch(APPROVED, { title: '남의 공연' }, '"5"', identity.partner(B));
    expect(r.statusCode).toBe(404);
    expect(problem(r).type).toBe(`${P}not-found`);
    const [p] = await admin.db.select().from(production).where(eq(production.id, APPROVED));
    expect(p?.title).toBe('새 제목');
  });
});
