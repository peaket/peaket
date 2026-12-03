// 결과 0건 검색어 주간 목록의 통합 시험(실제 PostgreSQL 18, BUILD_ORDER HOT-280 잔여, ADR-0414, SR-T17 '통합 시험(주간 목록 집계)').
// 정본: docs/features/search.md §11 '0건 검색어 목록'(그 주에 서로 다른 요청으로 5번 [가정] 이상, 상위 50개, 로그 보존이 지나면 함께 지워진다)·
// '검색어 가리기와 최소 빈도', docs/data.md search_zero_query, docs/observability.md §10 정형 로그 30일, docs/api/openapi.yaml listOpsSearchZeroResultQueries.
// 계획 docs/review/plans/F-10-1.md '잔여 2026-12-03'의 [가정]: 5번 미만 줄 지우기 유예 1시간.
// 마이그레이션 0073을 적용하고 운영과 같은 역할(core_app·core_partner·core_ops·core_search)로 서비스를 띄운다. 판정은 바깥(HTTP 응답·표 행·권한 오류)에서 본다.
// 시험마다 다른 주와 실행마다 다른 검색어(runId)를 써서 서로 섞이지 않는다.
import 'reflect-metadata';
import { createDatabase, createService, type Database, ensureOutboxPartitions, fakeClock, systemClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { DrizzleZeroQueryStore, ZeroQueryRecorder } from '../src/modules/catalog/index.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { ensureSearchLogin, loginFor } from './roles.js';

type Svc = Awaited<ReturnType<typeof createService>>;

const H = 3_600_000;
const D = 24 * H;
/** 2026-12-02(수) 12:00 KST. 그 주 월요일 2026-11-30 */
const WED_NOON = Date.parse('2026-12-02T03:00:00.000Z');
// 검색어에 숫자가 5자리 넘게 이어지면 가려지므로([숫자]) 실행 표시는 글자만 쓴다
const run = randomUUID().replace(/-/g, '').slice(0, 8).replace(/[0-9]/g, (d) => 'ghijklmnop'[Number(d)]!);
const clock = fakeClock({ now: WED_NOON });
const identity = new FakeIdentity();
const all = { min: 1, limit: 1000 };

let pg: PostgresContainer;
let admin: Database;
let appDb: Database;
let partnerDb: Database;
let opsDb: Database;
let opsDb2: Database;
let searchDb: Database;
let svc: Svc;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-zero-queries', max: 4 });
  await ensureOutboxPartitions(admin, systemClock);
  appDb = await loginFor(admin, pg, 'core_app_login', 'core_app', 4);
  partnerDb = await loginFor(admin, pg, 'core_partner_login', 'core_partner', 2);
  opsDb = await loginFor(admin, pg, 'core_ops_login', 'core_ops', 6);
  // 다른 파드의 쓰기 연결(같은 역할, 다른 연결 묶음)
  opsDb2 = createDatabase({ url: pg.urlFor('core_ops_login', 'peaket-test'), applicationName: 'core-svc-ops-2', max: 6 });
  searchDb = createDatabase({ url: await ensureSearchLogin(admin, pg), applicationName: 'core-svc-search', max: 4 });
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ database: appDb, notifyDatabase: appDb, partnerDatabase: partnerDb, opsDatabase: opsDb, searchDatabase: searchDb, media: testMedia() }),
    env: { PEAKET_ENV: 'ci', PEAKET_LOG_LEVEL: 'info' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
}, 180_000);

afterAll(async () => {
  await svc?.close();
  for (const db of [appDb, partnerDb, opsDb, opsDb2, searchDb, admin]) await db?.close();
  pg?.stop();
});

const rowsOf = async (week: string) =>
  (await admin.pool.query<{ query: string; hits: number }>('select query, hits from search_zero_query where week_start = $1::date order by hits desc, query collate "C"', [week])).rows.map((r) => ({ query: r.query, count: Number(r.hits) }));

describe('결과 0건 검색어 주간 목록(실제 PostgreSQL, HOT-280 잔여)', () => {
  test('SR-T17 주간 목록 ⑩ 실제 검색 4번은 목록에 없고 5번이면 있으며, 표에는 가린 값만 들어간다(조립 포함)', async () => {
    const zero = `없는공연${run}`;
    const four = `네번${run}`;
    const search = async (q: string) => {
      const r = await svc.http.inject({ method: 'GET', url: `/v1/search?q=${encodeURIComponent(q)}` });
      expect(r.statusCode).toBe(200);
      expect((JSON.parse(r.payload) as { total: number }).total).toBe(0);
    };
    for (let i = 0; i < 5; i++) await search(zero);
    for (let i = 0; i < 4; i++) await search(four);
    for (let i = 0; i < 5; i++) await search(`010-1234-5678 ${run}`);
    await svc.app.get(ZeroQueryRecorder).flush();
    const r = await svc.http.inject({ method: 'GET', url: '/v1/ops/search/zero-result-queries?weekStart=2026-11-30', headers: identity.ops('viewer') });
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(r.payload)).toEqual({
      weekStart: '2026-11-30',
      minCount: 5,
      items: [
        { query: `[전화] ${run}`, count: 5 },
        { query: zero, count: 5 },
      ].sort((a, b) => (a.query < b.query ? -1 : 1)),
    });
    // 표에는 5번 미만 줄도 있지만(그 주가 끝나기 전) 원문 번호는 없다
    const rows = await rowsOf('2026-11-30');
    expect(rows.filter((x) => x.query === four)).toEqual([{ query: four, count: 4 }]);
    expect(rows.filter((x) => /1234|5678/.test(x.query))).toEqual([]);
  });

  test('SR-T17 주간 목록 ⑪ 나눠 더한 수와 두 파드가 함께 더한 수를 잃지 않는다', async () => {
    const week = '2026-11-16';
    const at = Date.parse('2026-11-18T03:00:00.000Z');
    const storeA = new DrizzleZeroQueryStore(opsDb);
    const storeB = new DrizzleZeroQueryStore(opsDb2);
    const recA = new ZeroQueryRecorder(storeA, fakeClock({ now: at }));
    const recB = new ZeroQueryRecorder(storeB, fakeClock({ now: at }));
    const q = `나눔${run}`;
    // 2 + 3 = 5: 두 차례에 나눠 더해도 목록에 오른다
    recA.record(q, 0);
    recA.record(q, 0);
    await recA.flush();
    expect(await storeA.top(week, { min: 5, limit: 50 })).toEqual([]);
    for (let i = 0; i < 3; i++) recA.record(q, 0);
    await recA.flush();
    expect(await storeA.top(week, { min: 5, limit: 50 })).toEqual([{ query: q, count: 5 }]);
    // 두 파드가 같은 검색어 묶음(차례가 다른)을 동시에 20번씩 더한다: 잃은 수·교착이 없다
    const keys = Array.from({ length: 30 }, (_, i) => `동시${run}-${String(i).padStart(2, '0')}`);
    const flushes: Promise<unknown>[] = [];
    for (let round = 0; round < 20; round++) {
      for (const k of keys) recA.record(k, 0);
      for (const k of [...keys].reverse()) recB.record(k, 0);
      flushes.push(recA.flush(), recB.flush());
    }
    await Promise.all(flushes);
    const got = (await rowsOf(week)).filter((x) => x.query.startsWith(`동시${run}`));
    expect(got).toEqual(keys.map((k) => ({ query: k, count: 40 })));
  });

  test('SR-T17 주간 목록 ⑫ 목록은 많은 차례·같은 횟수는 글자 차례로 50개이고, 5번 미만 줄은 주 끝 1시간 뒤·모든 줄은 30일 뒤 지운다', async () => {
    const week = '2026-11-09';
    const weekEnd = Date.parse('2026-11-15T15:00:00.000Z'); // 2026-11-16(월) 0시 KST
    const store = new DrizzleZeroQueryStore(opsDb);
    await store.add(
      [
        { weekStart: week, query: `넷${run}`, count: 4 },
        { weekStart: week, query: `다섯${run}`, count: 5 },
        ...Array.from({ length: 55 }, (_, i) => ({ weekStart: week, query: `q${run}${String(i).padStart(2, '0')}`, count: 6 })),
        { weekStart: week, query: `가장많음${run}`, count: 100 },
        // 다른 주(지난주) 줄은 섞이지 않는다
        { weekStart: '2026-11-02', query: `지난주${run}`, count: 99 },
      ],
      new Date(weekEnd - D),
    );
    const top = await store.top(week, { min: 5, limit: 50 });
    expect(top).toHaveLength(50);
    expect(top[0]).toEqual({ query: `가장많음${run}`, count: 100 });
    expect(top.slice(1).map((x) => x.query)).toEqual(Array.from({ length: 49 }, (_, i) => `q${run}${String(i).padStart(2, '0')}`));
    // 지우기: 시계를 옮기며 더하기 차례를 부른다(빈 모음이어도 지우기는 돈다)
    const c = fakeClock({ now: weekEnd + H - 1 });
    const rec = new ZeroQueryRecorder(store, c);
    await rec.flush();
    expect((await rowsOf(week)).filter((x) => x.query === `넷${run}`)).toEqual([{ query: `넷${run}`, count: 4 }]);
    c.advance(1);
    await rec.flush();
    const afterRare = await rowsOf(week);
    expect(afterRare.filter((x) => x.query === `넷${run}`)).toEqual([]);
    expect(afterRare.filter((x) => x.query === `다섯${run}`)).toEqual([{ query: `다섯${run}`, count: 5 }]);
    expect(afterRare).toHaveLength(57);
    c.advance(weekEnd + 30 * D - 1 - c.now());
    await rec.flush();
    expect(await rowsOf(week)).toHaveLength(57);
    c.advance(1);
    await rec.flush();
    expect(await rowsOf(week)).toEqual([]);
    // 지난주(2026-11-02) 줄은 그보다 먼저 지워졌다
    expect(await rowsOf('2026-11-02')).toEqual([]);
  });

  test('SR-T17 주간 목록 ⑬ 표는 월요일·1~50자·양수 횟수만 받고 core_ops만 읽고 쓴다 [ASVS v5.0.0-8.1.1]', async () => {
    const insert = (db: Database, week: string, query: string, hits: number) => db.db.execute(sql`insert into search_zero_query (week_start, query, hits, updated_at) values (${week}::date, ${query}, ${hits}, now())`);
    const code = async (p: Promise<unknown>) => {
      try {
        await p;
        return 'ok';
      } catch (e) {
        const err = e as { code?: string; cause?: { code?: string } };
        return err.code ?? err.cause?.code ?? 'unknown';
      }
    };
    // 화요일·빈 검색어·51자·0번은 검사 제약 위반(23514)
    expect(await code(insert(admin, '2026-11-24', `화요일${run}`, 1))).toBe('23514');
    expect(await code(insert(admin, '2026-11-23', '', 1))).toBe('23514');
    expect(await code(insert(admin, '2026-11-23', 'ㄱ'.repeat(51), 1))).toBe('23514');
    expect(await code(insert(admin, '2026-11-23', `영번${run}`, 0))).toBe('23514');
    // 50자(코드 포인트, 이모지 포함)는 받는다
    expect(await code(insert(admin, '2026-11-23', `${'가'.repeat(48)}😀😀`, 1))).toBe('ok');
    // 역할: core_ops만, 팬·파트너·검색 연결은 권한 없음(42501)
    expect(await code(opsDb.db.execute(sql`select count(*) from search_zero_query`))).toBe('ok');
    for (const db of [appDb, partnerDb, searchDb]) {
      expect(await code(db.db.execute(sql`select count(*) from search_zero_query`))).toBe('42501');
      expect(await code(insert(db, '2026-11-23', `권한${run}`, 1))).toBe('42501');
    }
  });
});
