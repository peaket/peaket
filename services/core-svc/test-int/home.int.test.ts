// F-10-1 홈 피드 DB 읽기 경로 통합 시험(실제 PostgreSQL 18 컨테이너, HOT-305·IR-04·TR-17).
// 0058 홈 구성 표 적용·core_app 읽기 전용 권한·search_document와 home_banner·home_theme 읽기·배너 이미지 기준 주소를 본다.
// 정본: docs/review/plans/F-10-1.md §8(완료의 정의)·§15.3 1·5, docs/features/search.md §2.4, docs/data.md §2 home_banner·home_theme.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { GetHomeResponse } from '@peaket/contracts/openapi/catalog';
import { createDatabase, createService, type Database, ensureOutboxPartitions, fakeClock, systemClock } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { event, eventSaleState, place, production, promoter } from '../src/modules/catalog/adapters/db/schema.js';
import { DrizzleSearchReadModel } from '../src/modules/catalog/index.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const NOW = Date.parse('2026-11-16T00:00:00.000Z');
const H = 3_600_000;
const D = 24 * H;
const ORIGIN = 'https://img.peaket.test';
const ACTOR = randomUUID();
const TENANT = randomUUID();
const PLACE_A = randomUUID();
const PLACE_B = randomUUID();
const UPCOMING = randomUUID();
const ON_SALE = randomUUID();
const ALL_HELD = randomUUID();
const SUSPENDED = randomUUID();
const DRAFT = randomUUID();
const BANNER = randomUUID();
const EXPIRED_BANNER = randomUUID();
const SUSPENDED_BANNER = randomUUID();
const THEME = randomUUID();
const EXPIRED_THEME = randomUUID();
const BANNER_KEY = `banner/${randomUUID()}/960.webp`;

let pg: PostgresContainer;
let admin: Database;
let appDb: Database;
let searchDb: Database;
let svc: Awaited<ReturnType<typeof createService>>;
let sync: DrizzleSearchReadModel;
const clock = fakeClock({ now: NOW });
const identity = new FakeIdentity();

async function addProduction(id: string, o: { title: string; placeId?: string; review?: 'DRAFT' | 'APPROVED' | 'SUSPENDED'; approved?: boolean }) {
  await admin.db.insert(production).values({
    id,
    promoterId: TENANT,
    placeId: o.placeId ?? PLACE_A,
    title: o.title,
    genre: '콘서트',
    saleReview: o.review ?? 'APPROVED',
    saleApprovedAt: o.approved === false ? null : new Date(NOW - 10 * D),
  });
}

async function addEvent(id: string, productionId: string, openAt: number, startsAt: number) {
  await admin.db.insert(event).values({
    id,
    productionId,
    promoterId: TENANT,
    venueId: null,
    openAt: new Date(openAt),
    startsAt: new Date(startsAt),
    endsAt: new Date(startsAt + 2 * H),
  });
}

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-home-int', max: 4 });
  await ensureOutboxPartitions(admin, systemClock);
  appDb = await loginFor(admin, pg, 'core_app_login', 'core_app', 4);
  searchDb = await loginFor(admin, pg, 'core_search_home_login', 'core_search', 1);

  await admin.db.insert(promoter).values({ id: TENANT, legalName: '(주)피켓공연' });
  await admin.db.insert(place).values([
    { id: PLACE_A, name: '가을홀', address: '서울 어딘가 1', region: '서울', createdBy: ACTOR },
    { id: PLACE_B, name: '겨울홀', address: '서울 어딘가 2', region: '서울', createdBy: ACTOR },
  ]);

  // 오픈 예정(다음 오픈이 이르다)
  const upcomingEarly = randomUUID();
  const upcomingLate = randomUUID();
  await addProduction(UPCOMING, { title: '오픈예정 공연' });
  await addEvent(upcomingLate, UPCOMING, NOW + 3 * D, NOW + 12 * D);
  await addEvent(upcomingEarly, UPCOMING, NOW + 1 * D, NOW + 10 * D);
  // 지금 판매 중: 마지막 회차 시작 − 24시간이 sale_ends_at이고 그 값으로 정렬된다
  await addProduction(ON_SALE, { title: '판매중 공연', placeId: PLACE_B });
  await addEvent(randomUUID(), ON_SALE, NOW - 2 * D, NOW + 3 * D);
  await addEvent(randomUUID(), ON_SALE, NOW - 2 * D, NOW + 5 * D);
  // ALL_HELD는 공개 카드에서 ON_SALE로 접힌다(F-07-12 RV-02)
  await addProduction(ALL_HELD, { title: '일시매진 공연' });
  const allHeldEvent = randomUUID();
  await addEvent(allHeldEvent, ALL_HELD, NOW - 2 * D, NOW + 4 * D);
  await admin.db.insert(eventSaleState).values({ eventId: allHeldEvent, productionId: ALL_HELD, status: 'ALL_HELD', version: 1, changedAt: new Date(NOW) });
  // 비공개 공연은 어느 줄에도 없어야 한다
  await addProduction(SUSPENDED, { title: '중지 공연', review: 'SUSPENDED' });
  await addEvent(randomUUID(), SUSPENDED, NOW - D, NOW + 6 * D);
  await addProduction(DRAFT, { title: '초안 공연', review: 'DRAFT', approved: false });
  await addEvent(randomUUID(), DRAFT, NOW - D, NOW + 6 * D);

  sync = new DrizzleSearchReadModel(admin, ORIGIN);
  await admin.transaction((tx) => sync.sync(tx, [UPCOMING, ON_SALE, ALL_HELD, SUSPENDED, DRAFT], new Date(NOW)));

  await admin.db.execute(sql`
    insert into home_banner (id, production_id, image_key, alt_text, title, subtitle, sort_order, display_from, display_until, created_by, updated_by)
    values
      (${BANNER}, ${ON_SALE}, ${BANNER_KEY}, '판매중 공연 배너 그림', '판매중 공연', '11/20', 1, ${new Date(NOW - D)}, ${new Date(NOW + D)}, ${ACTOR}, ${ACTOR}),
      (${SUSPENDED_BANNER}, ${SUSPENDED}, ${`banner/${randomUUID()}/960.webp`}, '중지 공연 배너 그림', null, null, 0, ${new Date(NOW - D)}, ${new Date(NOW + D)}, ${ACTOR}, ${ACTOR}),
      (${EXPIRED_BANNER}, ${ON_SALE}, ${`banner/${randomUUID()}/960.webp`}, '끝난 배너 그림', null, null, 0, ${new Date(NOW - 2 * D)}, ${new Date(NOW)}, ${ACTOR}, ${ACTOR})`);
  await admin.db.execute(sql`
    insert into home_theme (id, name, sort_order, display_from, display_until, created_by, updated_by)
    values
      (${THEME}, '이번 주 추천', 1, ${new Date(NOW - D)}, ${new Date(NOW + D)}, ${ACTOR}, ${ACTOR}),
      (${EXPIRED_THEME}, '끝난 테마', 0, ${new Date(NOW - 2 * D)}, ${new Date(NOW)}, ${ACTOR}, ${ACTOR})`);
  await admin.db.execute(sql`
    insert into home_theme_item (theme_id, production_id, sort_order)
    values (${THEME}, ${ON_SALE}, 0), (${THEME}, ${SUSPENDED}, 1), (${THEME}, ${UPCOMING}, 2)`);

  svc = await createService({
    name: 'core-svc-home-int',
    module: AppModule.register({ database: appDb, notifyDatabase: appDb, partnerDatabase: appDb, media: testMedia({ imageOrigin: ORIGIN }) }),
    env: { PEAKET_ENV: 'ci', PEAKET_LOG_LEVEL: 'info' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
}, 180_000);

afterAll(async () => {
  await svc?.close();
  await searchDb?.close();
  await appDb?.close();
  await admin?.close();
  pg?.stop();
});

const getHome = async () => {
  const r = await svc.http.inject({ method: 'GET', url: '/v1/home' });
  expect(r.statusCode).toBe(200);
  return GetHomeResponse.parse(JSON.parse(r.payload));
};

/** 드라이버 오류의 SQLSTATE(Drizzle은 cause에 싸서 준다) */
function sqlStateOf(e: unknown): string | undefined {
  for (let cur: unknown = e, depth = 0; cur && depth < 5; cur = (cur as { cause?: unknown }).cause, depth++) {
    const code = (cur as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return undefined;
}

describe('F-10-1 홈 피드 실제 PostgreSQL 읽기 [PostgreSQL]', () => {
  test('0058 홈 구성 표는 세 표·색인·core_app SELECT만 갖고 core_search는 읽지 못한다', async () => {
    const tables = (
      await admin.pool.query<{ table_name: string }>(
        `select table_name from information_schema.tables where table_schema = 'public' and table_name in ('home_banner', 'home_theme', 'home_theme_item') order by table_name`,
      )
    ).rows.map((r) => r.table_name);
    expect(tables).toEqual(['home_banner', 'home_theme', 'home_theme_item']);

    const indexes = (
      await admin.pool.query<{ indexname: string; indexdef: string }>(
        `select indexname, indexdef from pg_indexes where schemaname = 'public' and tablename in ('home_banner', 'home_theme', 'home_theme_item') order by indexname`,
      )
    ).rows;
    const byName = new Map(indexes.map((i) => [i.indexname, i.indexdef]));
    expect(byName.get('home_banner_display_idx')).toMatch(/\(display_from, display_until\)/);
    expect(byName.get('home_theme_display_idx')).toMatch(/\(display_from, display_until\)/);
    expect(byName.get('home_theme_item_order_idx')).toMatch(/\(theme_id, sort_order\)/);

    const grants = (
      await admin.pool.query<{ table_name: string; grantee: string; privilege_type: string }>(
        `select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and table_name in ('home_banner', 'home_theme', 'home_theme_item') order by table_name, grantee, privilege_type`,
      )
    ).rows;
    const coreApp = grants.filter((g) => g.grantee === 'core_app');
    expect(coreApp.map((g) => [g.table_name, g.privilege_type])).toEqual([
      ['home_banner', 'SELECT'],
      ['home_theme', 'SELECT'],
      ['home_theme_item', 'SELECT'],
    ]);
    expect(grants.filter((g) => g.grantee === 'core_search')).toEqual([]);
    // 검색 전용 로그인(core_search)으로는 홈 구성 표를 읽지 못한다
    const searchReadError = await searchDb.db.execute(sql`select 1 from home_banner limit 1`).catch((e: unknown) => e);
    expect(sqlStateOf(searchReadError)).toBe('42501');
    // core_app 로그인으로는 읽고 쓸 수 없다(쓰기 권한 없음, SQLSTATE 42501)
    const insertError = await appDb.db
      .execute(sql`
        insert into home_banner (id, production_id, image_key, alt_text, sort_order, display_from, display_until, created_by, updated_by)
        values (${randomUUID()}, ${ON_SALE}, 'x', 'x', 0, now(), now() + interval '1 day', ${ACTOR}, ${ACTOR})`)
      .catch((e: unknown) => e);
    expect(sqlStateOf(insertError)).toBe('42501');
    const updateError = await appDb.db.execute(sql`update home_banner set alt_text = 'x'`).catch((e: unknown) => e);
    expect(sqlStateOf(updateError)).toBe('42501');
  });

  test('search_document와 홈 구성 표를 읽어 오픈 예정·판매 중·공연장·배너·테마를 계약 모양으로 만든다 [ASVS v5.0.0-2.1.3]', async () => {
    const body = await getHome();
    expect(body.rankingsPath).toBe('/v1/home/rankings.json');
    expect(body.generatedAt).toBe(new Date(NOW).toISOString());

    expect(body.upcoming?.map((c) => c.productionId)).toEqual([UPCOMING]);
    expect(body.upcoming?.[0]?.nextOpenAt).toBe(new Date(NOW + D).toISOString());

    // B는 마지막 회차(NOW+5일) 시작 − 24시간, 일시매진은 ON_SALE로 접힌다
    expect(body.onSale?.map((c) => c.productionId)).toEqual([ALL_HELD, ON_SALE]);
    const onSale = body.onSale?.find((c) => c.productionId === ON_SALE);
    expect(onSale?.saleStatus).toBe('ON_SALE');
    expect(onSale?.saleEndsAt).toBe(new Date(NOW + 5 * D - 24 * H).toISOString());
    expect(body.onSale?.find((c) => c.productionId === ALL_HELD)?.saleStatus).toBe('ON_SALE');

    // 중지·초안 공연은 어느 줄에도 없다
    const ids = [...(body.upcoming ?? []), ...(body.onSale ?? [])].map((c) => c.productionId);
    expect(ids).not.toContain(SUSPENDED);
    expect(ids).not.toContain(DRAFT);

    // 공연장은 진행 중 공연 수 내림차순이다(가을홀 2: 오픈예정·일시매진, 겨울홀 1: 판매중)
    expect(body.places?.map((p) => p.name)).toEqual(['가을홀', '겨울홀']);
    expect(body.places?.[0]?.initial).toBe('가');

    // 배너는 노출 기간 안이고 공개 공연인 것만, image_key를 이미지 출처 아래 절대 주소로 만든다(파생본 키면 기준 주소)
    expect(body.banners?.map((b) => b.bannerId)).toEqual([BANNER]);
    expect(body.banners?.[0]?.imageUrl).toBe(`${ORIGIN}/banner/${BANNER_KEY.split('/')[1]}`);
    expect(body.banners?.[0]?.displayUntil).toBe(new Date(NOW + D).toISOString());

    // 테마는 노출 기간 안의 것만, 공개 공연만 적힌 차례로 싣는다(중지 공연은 빠진다)
    expect(body.themes?.map((t) => t.themeId)).toEqual([THEME]);
    expect(body.themes?.[0]?.name).toBe('이번 주 추천');
    expect(body.themes?.[0]?.productions?.map((c) => c.productionId)).toEqual([ON_SALE, UPCOMING]);
  });

  // IR-02: 홈이 search_document를 전체 정렬하지 않고 SQL LIMIT으로 자르는지, 공연장 줄을 전체 표에서 세는지,
  // 배너 대상 공연을 ID로 읽는지 본다. EXPLAIN 수치는 docs/review/plans/F-10-1.md §17에 있다.
  test('0067 홈 질의는 상한만큼만 읽고 공연장은 전체 표에서 세며 배너 대상은 ID로 읽는다 (IR-02)', async () => {
    // 1) 새 색인이 있다
    const indexes = (
      await admin.pool.query<{ indexname: string; indexdef: string }>(
        `select indexname, indexdef from pg_indexes where schemaname = 'public' and tablename = 'search_document' order by indexname`,
      )
    ).rows;
    const indexDefs = new Map(indexes.map((i) => [i.indexname, i.indexdef]));
    expect(indexDefs.get('search_document_upcoming_idx')).toMatch(/\(sale_status, next_open_at, production_id\)/);
    expect(indexDefs.get('search_document_on_sale_idx')).toMatch(/\(sale_status, sale_ends_at, production_id\)/);
    expect(indexDefs.get('search_document_places_idx')).toMatch(/\(place_id\)/);
    expect(indexDefs.get('search_document_places_idx')).toMatch(/INCLUDE \(place_name\)/);
    expect(indexDefs.get('search_document_places_idx')).toMatch(/WHERE/);

    // 2) 오픈 예정 15개를 다섯 공연장에 3개씩 넣어도 줄은 10개만 나온다
    const upcomingPlaces = Array.from({ length: 5 }, () => randomUUID());
    const upcomingValues = Array.from({ length: 15 }, (_, i) => {
      const id = randomUUID();
      return sql`(${id}, ${`한정 오픈 공연 ${i}`}, '콘서트', ${upcomingPlaces[i % 5]}, ${`한정 오픈홀 ${i % 5}`}, 'UPCOMING', ${new Date(NOW + (30 + i) * D)}, null::timestamptz, 1)`;
    });
    await admin.db.execute(sql`
      insert into search_document (production_id, title, genre, place_id, place_name, sale_status, next_open_at, sale_ends_at, updated_version)
      values ${sql.join(upcomingValues, sql`, `)}
    `);

    // 3) 판매 중은 공연장 M(가나다홀)에 15개, F(하하홀)에 9개를 넣는다. F 9개가 판매 종료가 가장 일러 카드 9장을 모두 차지한다.
    //    공연장 줄을 카드 문서에서 세면 F(9)가 먼저지만, 전체 표에서 세면 M(15)이 먼저다.
    const manyPlace = randomUUID();
    const fewPlace = randomUUID();
    const fewIds: string[] = [];
    const manyValues = Array.from({ length: 15 }, (_, i) => {
      const id = randomUUID();
      return sql`(${id}, ${`많은 판매 공연 ${i}`}, '뮤지컬', ${manyPlace}, '가나다홀', 'ON_SALE', null::timestamptz, ${new Date(NOW + (i + 1) * H)}, 1)`;
    });
    const fewValues = Array.from({ length: 9 }, (_, i) => {
      const id = randomUUID();
      fewIds.push(id);
      return sql`(${id}, ${`이른 판매 공연 ${i}`}, '뮤지컬', ${fewPlace}, '하하홀', 'ON_SALE', null::timestamptz, ${new Date(NOW + (i + 1) * 60_000)}, 1)`;
    });
    await admin.db.execute(sql`
      insert into search_document (production_id, title, genre, place_id, place_name, sale_status, next_open_at, sale_ends_at, updated_version)
      values ${sql.join([...manyValues, ...fewValues], sql`, `)}
    `);

    // 4) 끝난 공연 하나를 진짜 원천으로 만들고 그 공연에만 배너를 단다. 카드 줄에는 없지만 배너 줄에는 있어야 한다(대상 ID로 읽는다)
    const archived = randomUUID();
    await addProduction(archived, { title: '끝난 공연', placeId: PLACE_B });
    await addEvent(randomUUID(), archived, NOW - 20 * D, NOW - 9 * D);
    await admin.transaction((tx) => sync.sync(tx, [archived], new Date(NOW)));
    const archivedBanner = randomUUID();
    await admin.db.execute(sql`
      insert into home_banner (id, production_id, image_key, alt_text, sort_order, display_from, display_until, created_by, updated_by)
      values (${archivedBanner}, ${archived}, ${`banner/${randomUUID()}/960.webp`}, '끝난 공연 배너', 2, ${new Date(NOW - D)}, ${new Date(NOW + D)}, ${ACTOR}, ${ACTOR})`);

    const body = await getHome();
    expect(body.upcoming).toHaveLength(10);
    expect(body.onSale).toHaveLength(9);
    const onSaleIds = (body.onSale ?? []).map((c) => c.productionId).filter((id): id is string => id !== undefined);
    expect([...onSaleIds].sort()).toEqual([...fewIds].sort());
    expect(body.places?.[0]?.name).toBe('가나다홀');
    expect(body.banners?.map((b) => b.bannerId)).toContain(archivedBanner);
  });
});