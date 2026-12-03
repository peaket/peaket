// 결과 0건 검색어 주간 목록의 HTTP 시험(메모리 저장소, BUILD_ORDER HOT-280 잔여, ADR-0414, SR-T17).
// 정본: docs/features/search.md §11 '0건 검색어 목록'·'검색어 가리기와 최소 빈도'(search_query 줄과 같은 가린 값, 그 주에 서로 다른 요청으로 5번 [가정] 이상, 상위 50개),
// docs/api/openapi.yaml listOpsSearchZeroResultQueries(viewer·operator·commander, weekStart는 KST 월요일, 없으면 지난주, 월요일이 아니면 400).
// 실제 검색 경로(GET /v1/search)로 0건을 만들고, 검색 원본의 모음을 한 번 더한 뒤(주기 일 몫을 시험이 직접 부른다) 관제 경로로 읽는다.
// 실제 PostgreSQL 어댑터와 조립은 test-int/search-zero-queries.int.test.ts가 본다.
import 'reflect-metadata';
import { ListOpsSearchZeroResultQueriesResponse } from '@peaket/contracts/openapi/ops';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository, ZeroQueryRecorder } from '../src/modules/catalog/index.js';
import { FakeIdentity, quiet, testMedia } from './support.js';

/** 2026-12-02(수) 12:00 KST. 그 주 월요일은 2026-11-30, 지난주 월요일은 2026-11-23 */
const WED_NOON = Date.parse('2026-12-02T03:00:00.000Z');

async function harness() {
  const repo = new MemoryCatalogRepository();
  // 결과가 있는 검색을 하나 두려고 공개 공연 하나를 넣는다
  const tenant = randomUUID();
  const placeId = randomUUID();
  const productionId = randomUUID();
  const eventId = randomUUID();
  repo.productions.set(productionId, { id: productionId, promoterId: tenant, placeId, title: '루멘 콘서트', genre: '콘서트', saleReview: 'APPROVED', saleApprovedAt: new Date('2026-11-01T00:00:00Z') });
  repo.events.set(eventId, { id: eventId, productionId, venueId: null, openAt: new Date('2026-11-01T00:00:00Z'), startsAt: new Date('2026-12-20T10:00:00Z'), status: 'SCHEDULED' });
  repo.details.set(eventId, { event: { endsAt: new Date('2026-12-20T12:00:00Z') }, place: { id: placeId, name: '피켓홀', address: '서울' }, artists: [] } as never);
  const identity = new FakeIdentity();
  const clock = fakeClock({ now: WED_NOON });
  const svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, catalog: repo, media: testMedia() }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  const search = async (q: string) => {
    const r = await svc.http.inject({ method: 'GET', url: `/v1/search?q=${encodeURIComponent(q)}` });
    expect(r.statusCode).toBe(200);
    return (JSON.parse(r.payload) as { total: number }).total;
  };
  const list = (headers: Record<string, string>, weekStart?: string) =>
    svc.http.inject({ method: 'GET', url: `/v1/ops/search/zero-result-queries${weekStart === undefined ? '' : `?weekStart=${encodeURIComponent(weekStart)}`}`, headers });
  const flush = () => svc.app.get(ZeroQueryRecorder).flush();
  return { svc, identity, clock, search, list, flush, close: () => svc.close() };
}

describe('GET /v1/ops/search/zero-result-queries(HOT-280 잔여, ADR-0414)', () => {
  // 시험마다 새 서비스(저장소·시계·모음이 시험끼리 섞이지 않는다)
  let h: Awaited<ReturnType<typeof harness>>;
  beforeEach(async () => {
    h = await harness();
  });
  afterEach(async () => {
    await h?.close();
  });

  test('SR-T17 주간 목록 ⑦ 실제 검색 4번 나온 0건 검색어는 목록에 없고 5번이면 있으며, 검색어는 가린 값만 보인다', async () => {
    // 검색 자체는 가리기 전 값으로 한다: 결과가 있는 검색은 세지 않는다
    expect(await h.search('루멘')).toBe(1);
    for (let i = 0; i < 5; i++) expect(await h.search('루멘')).toBe(1);
    // 5번: 전화번호가 섞인 0건 검색(가린 값 '[전화] 없는공연'으로 센다)
    for (let i = 0; i < 5; i++) expect(await h.search('010-1234-5678 없는공연')).toBe(0);
    // 4번: 목록에 오르지 않는다
    for (let i = 0; i < 4; i++) expect(await h.search('네번만나온말')).toBe(0);
    // 대소문자·전각·공백이 다른 같은 검색어는 정규화한 같은 값으로 센다(5번)
    for (const q of ['ZZQX', 'zzqx', ' ｚｚｑｘ ', 'ZzQx', 'zZqX']) expect(await h.search(q)).toBe(0);
    await h.flush();
    const r = await h.list(h.identity.ops('viewer'), '2026-11-30');
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    const body = ListOpsSearchZeroResultQueriesResponse.parse(JSON.parse(r.payload));
    expect(body).toEqual({
      weekStart: '2026-11-30',
      minCount: 5,
      items: [
        { query: '[전화] 없는공연', count: 5 },
        { query: 'zzqx', count: 5 },
      ],
    });
    // 원문 전화번호의 숫자는 응답 어디에도 없다
    expect(r.payload).not.toMatch(/1234|5678/);
  });

  test('SR-T17 주간 목록 ⑧ weekStart가 없으면 지난주이고, 주가 바뀌면 이번 주 수는 지난주 목록이 된다', async () => {
    for (let i = 0; i < 5; i++) expect(await h.search('다음주에볼말')).toBe(0);
    await h.flush();
    const ops = h.identity.ops('operator');
    // 수요일에 부르면 지난주(2026-11-23) 목록이다. 이번 주 검색은 아직 없다
    const before = await h.list(ops);
    expect(before.statusCode).toBe(200);
    expect(JSON.parse(before.payload)).toEqual({ weekStart: '2026-11-23', minCount: 5, items: [] });
    // 이번 주를 고르면 보인다
    expect(JSON.parse((await h.list(ops, '2026-11-30')).payload).items).toEqual([{ query: '다음주에볼말', count: 5 }]);
    // 다음 주 월요일 0시 KST(= 2026-12-06T15:00Z)가 되면 기본 목록이 그 주가 된다
    h.clock.advance(Date.parse('2026-12-06T15:00:00.000Z') - WED_NOON);
    const after = await h.list(h.identity.ops('commander'));
    expect(after.statusCode).toBe(200);
    expect(JSON.parse(after.payload)).toEqual({ weekStart: '2026-11-30', minCount: 5, items: [{ query: '다음주에볼말', count: 5 }] });
    // 그 직전(일요일 23:59:59.999 KST)에는 아직 2026-11-23이다
    h.clock.advance(-1);
    expect(JSON.parse((await h.list(ops)).payload).weekStart).toBe('2026-11-23');
  });

  test('SR-T17 주간 목록 ⑨ viewer·operator·commander만 읽고, 월요일이 아니거나 날짜가 아닌 weekStart는 400이다 [ASVS v5.0.0-8.1.1]', async () => {
    for (const role of ['viewer', 'operator', 'commander'] as const) expect((await h.list(h.identity.ops(role), '2026-11-30')).statusCode).toBe(200);
    for (const role of ['cs_agent', 'cs_lead'] as const) expect((await h.list(h.identity.ops(role), '2026-11-30')).statusCode).toBe(403);
    // 파트너 계정(관제 대상이 아닌 신원)과 신원 머리가 없는 요청은 관제 신원이 아니므로 401이다
    expect((await h.list(h.identity.partner(randomUUID()), '2026-11-30')).statusCode).toBe(401);
    expect((await h.list({}, '2026-11-30')).statusCode).toBe(401);
    const ops = h.identity.ops('viewer');
    // 2026-12-01은 화요일, 2026-11-29는 일요일
    for (const bad of ['2026-12-01', '2026-11-29', '2026-13-02', '2026-11-31', '20261130', 'abc', '']) {
      const r = await h.list(ops, bad);
      expect({ bad, status: r.statusCode }).toEqual({ bad, status: 400 });
      expect(r.headers['content-type']).toContain('application/problem+json');
    }
  });
});
