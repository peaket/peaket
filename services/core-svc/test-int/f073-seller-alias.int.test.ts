// F-07-3 남은 T1의 실제 PostgreSQL 통합 시험: 판매자 정보 변경 요청과 관제 다른 이름·공연장 고치기.
// 0066 적용, core_partner 행 보안, core_ops 쓰기 권한, If-Match 판, search_alias 교체를 본다. 단위 시험은 test/가 맡는다.
import 'reflect-metadata';
import { createDatabase, createService, ensureOutboxPartitions, fakeClock, systemClock, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { artist, place, production, promoter, searchAlias, sellerProfileChange } from '../src/modules/catalog/adapters/db/schema.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const NOW = Date.parse('2026-12-01T00:00:00.000Z');
const A = randomUUID();
const B = randomUUID();
const ARTIST = randomUUID();
const PLACE = randomUUID();
const PRODUCTION = randomUUID();

let pg: PostgresContainer;
let admin: Database;
let app: Database;
let partner: Database;
let ops: Database;
let svc: Awaited<ReturnType<typeof createService>>;
const identity = new FakeIdentity();

const body = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;
const rows = <T>(r: unknown) => (r as { rows: T[] }).rows;
const problem = (r: { payload: string }) => JSON.parse(r.payload) as { type: string; status: number };

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-test', max: 4 });
  await ensureOutboxPartitions(admin, systemClock);
  app = await loginFor(admin, pg, 'core_app_login', 'core_app', 2);
  partner = await loginFor(admin, pg, 'core_partner_login', 'core_partner', 2);
  ops = await loginFor(admin, pg, 'core_ops_login', 'core_ops', 2);

  await admin.db.insert(promoter).values([
    {
      id: A,
      legalName: '(주)피켓공연',
      representative: '김대표',
      address: '서울시 마포구 어딘가 1',
      phone: '02-0000-0001',
      email: 'seller-a@example.test',
      businessRegNo: '123-45-67890',
      mailOrderReportNo: '2026-서울-0001',
      exemptionBasis: null,
      verifiedAt: new Date('2026-10-01T00:00:00Z'),
    },
    {
      id: B,
      legalName: '(주)다른공연',
      representative: '이대표',
      address: '부산시 해운대구 어딘가 2',
      phone: '051-000-0002',
      email: 'seller-b@example.test',
      businessRegNo: '987-65-43210',
      mailOrderReportNo: '2026-부산-0002',
      exemptionBasis: null,
      verifiedAt: new Date('2026-10-02T00:00:00Z'),
    },
  ]);
  await admin.db.insert(artist).values({ id: ARTIST, name: '루멘밴드', createdBy: randomUUID() });
  await admin.db.insert(place).values({ id: PLACE, name: '피켓 아레나', address: '서울 송파구 올림픽로 1', region: '서울', createdBy: randomUUID() });
  await admin.db.insert(production).values({ id: PRODUCTION, promoterId: A, placeId: PLACE, title: '통합 공연', genre: '콘서트', saleReview: 'DRAFT', version: 3 });
  await admin.db.insert(searchAlias).values({ id: randomUUID(), targetKind: 'PLACE', targetId: PLACE, alias: '피켓홀', source: 'OPERATOR', createdBy: randomUUID() });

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

describe('F-07-3 실제 PostgreSQL', () => {
  test('LCH-080 ㉦ 판매자 정보 변경 요청을 core_partner로 저장하고 검토 중 요청·멱등·RLS를 지킨다 [ASVS v5.0.0-8.2.3]', async () => {
    const partnerA = identity.partner(A);
    const partnerB = identity.partner(B);
    const key = randomUUID();
    const post = (headers: Record<string, string>, payload: unknown, idempotencyKey = key) =>
      svc.http.inject({ method: 'POST', url: '/v1/partner/seller-profile/change-requests', headers: { ...headers, 'content-type': 'application/json', 'idempotency-key': idempotencyKey }, payload: JSON.stringify(payload) });

    const accepted = await post(partnerA, { changes: [{ field: 'representative', newValue: '새 대표자' }], evidenceRef: '사업자등록증 2026-1' });
    expect(accepted.statusCode).toBe(202);
    const state = body(accepted) as { requestId: string; identityReviewRequired: boolean; fields: string[] };
    expect(state).toMatchObject({ identityReviewRequired: true, fields: ['representative'] });

    const saved = await admin.db.select().from(sellerProfileChange).where(eq(sellerProfileChange.promoterId, A));
    expect(saved).toHaveLength(1);
    expect(saved[0]?.id).toBe(state.requestId);
    expect(saved[0]?.changes).toMatchObject({ items: [{ field: 'representative', newValue: '새 대표자' }], evidenceRef: '사업자등록증 2026-1' });

    const profile = await svc.http.inject({ method: 'GET', url: '/v1/partner/seller-profile', headers: partnerA });
    expect(profile.statusCode).toBe(200);
    expect((body(profile).pendingChange as Record<string, unknown>)).toMatchObject({ requestId: state.requestId, status: 'IN_REVIEW', fields: ['representative'], identityReviewRequired: true });
    const other = await svc.http.inject({ method: 'GET', url: '/v1/partner/seller-profile', headers: partnerB });
    expect(body(other).pendingChange).toBeNull();

    const replay = await post(partnerA, { changes: [{ field: 'representative', newValue: '새 대표자' }], evidenceRef: '사업자등록증 2026-1' });
    expect(replay.statusCode).toBe(202);
    expect((body(replay) as { requestId: string }).requestId).toBe(state.requestId);
    expect(await admin.db.select().from(sellerProfileChange).where(eq(sellerProfileChange.promoterId, A))).toHaveLength(1);

    const duplicate = await post(partnerA, { changes: [{ field: 'address', newValue: '서울 새 주소 2' }] }, randomUUID());
    expect(duplicate.statusCode).toBe(409);
    expect(problem(duplicate).type).toBe('https://peaket.example/problems/seller-change-pending');

    const member = identity.partner(A, 'partner_member');
    expect((await post(member, { changes: [{ field: 'address', newValue: '서울 새 주소 3' }] }, randomUUID())).statusCode).toBe(403);

    // 팬 경로(core_app)는 이 표를 읽지 못한다. 파트너(core_partner)는 자기 테넌트 행만 본다.
    await expect(app.db.select().from(sellerProfileChange)).rejects.toMatchObject({ cause: { code: '42501' } });
    const mine = await partner.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', ${A}, true)`);
      return rows<{ promoter_id: string }>(await tx.execute(sql`select promoter_id from seller_profile_change`));
    });
    expect(mine).toEqual([{ promoter_id: A }]);
    const theirs = await partner.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', ${B}, true)`);
      return rows<{ promoter_id: string }>(await tx.execute(sql`select promoter_id from seller_profile_change`));
    });
    expect(theirs).toEqual([]);
  }, 60_000);

  test('LCH-080 ㉧ 관제는 아티스트·공연장·공연 다른 이름을 판(If-Match)과 함께 바꾸고 search_alias를 교체한다', async () => {
    const ops = identity.ops('operator');
    const list = await svc.http.inject({ method: 'GET', url: '/v1/ops/artists?q=루멘', headers: ops });
    expect(list.statusCode).toBe(200);
    expect((body(list).items as { version: number }[])[0]?.version).toBe(1);

    const artistPut = await svc.http.inject({
      method: 'PUT',
      url: `/v1/ops/artists/${ARTIST}/aliases`,
      headers: { ...ops, 'content-type': 'application/json', 'if-match': '"1"' },
      payload: JSON.stringify({ aliases: ['루멘', 'LUMEN BAND'], reason: '검색 표기 바로잡기' }),
    });
    expect(artistPut.statusCode).toBe(200);
    expect(body(artistPut)).toEqual({ version: 2 });
    const [artistRow] = await admin.db.select({ version: artist.version }).from(artist).where(eq(artist.id, ARTIST));
    expect(artistRow?.version).toBe(2);
    const artistAliases = rows<{ alias: string; source: string }>(await admin.db.execute(sql`select alias, source from search_alias where target_kind = 'ARTIST' and target_id = ${ARTIST}::uuid and removed_at is null order by alias`));
    expect(artistAliases).toEqual([
      { alias: 'LUMEN BAND', source: 'OPERATOR' },
      { alias: '루멘', source: 'OPERATOR' },
    ]);

    const placeList = await svc.http.inject({ method: 'GET', url: '/v1/ops/places?q=피켓', headers: ops });
    expect((body(placeList).items as { version: number }[])[0]?.version).toBe(1);
    const placePatch = await svc.http.inject({
      method: 'PATCH',
      url: `/v1/ops/places/${PLACE}`,
      headers: { ...ops, 'content-type': 'application/json', 'if-match': '"1"' },
      payload: JSON.stringify({ name: '피켓 돔', region: '서울', reason: '이름 변경' }),
    });
    expect(placePatch.statusCode).toBe(200);
    expect(body(placePatch)).toEqual({ version: 2 });
    const [placeRow] = await admin.db.select({ name: place.name, version: place.version }).from(place).where(eq(place.id, PLACE));
    expect(placeRow).toEqual({ name: '피켓 돔', version: 2 });
    const placeAliases = rows<{ alias: string }>(await admin.db.execute(sql`select alias from search_alias where target_kind = 'PLACE' and target_id = ${PLACE}::uuid and removed_at is null order by alias`));
    expect(placeAliases.map((x) => x.alias)).toEqual(['피켓 아레나', '피켓홀']);

    const prodPut = await svc.http.inject({
      method: 'PUT',
      url: `/v1/ops/productions/${PRODUCTION}/aliases`,
      headers: { ...ops, 'content-type': 'application/json', 'if-match': '"3"' },
      payload: JSON.stringify({ aliases: ['겨울 통합 공연'], reason: '공연 다른 이름' }),
    });
    expect(prodPut.statusCode).toBe(200);
    expect(body(prodPut)).toEqual({ version: 4 });
    const [prodRow] = await admin.db.select({ version: production.version }).from(production).where(eq(production.id, PRODUCTION));
    expect(prodRow?.version).toBe(4);

    const stale = await svc.http.inject({
      method: 'PATCH',
      url: `/v1/ops/places/${PLACE}`,
      headers: { ...ops, 'content-type': 'application/json', 'if-match': '"1"' },
      payload: JSON.stringify({ name: '늦은 이름', reason: '늦은 요청' }),
    });
    expect(stale.statusCode).toBe(412);
    const missing = await svc.http.inject({
      method: 'PUT',
      url: `/v1/ops/artists/${ARTIST}/aliases`,
      headers: { ...ops, 'content-type': 'application/json' },
      payload: JSON.stringify({ aliases: ['판 없음'], reason: '판 없음' }),
    });
    expect(missing.statusCode).toBe(428);
  }, 60_000);
});
