// 관제 회차 고르기(openapi listOpsEvents, ADR-0648): 지금과 가까운 차례, 이름·ID 찾기, 승인 전 회차 빼기, 역할, 한도를 메모리 저장소로 본다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository } from '../src/modules/catalog/index.js';
import { FakeIdentity, NOW_MS, quiet } from './support.js';

const DAY = 24 * 60 * 60_000;
let svc: Awaited<ReturnType<typeof createService>>;
const repo = new MemoryCatalogRepository();
const identity = new FakeIdentity();
const PROMOTER = randomUUID();
const HALL = randomUUID();

function seed(o: { title: string; openInDays: number; startInDays: number; scale?: 'LARGE' | 'MEDIUM' | 'SMALL' }) {
  const productionId = randomUUID();
  const eventId = randomUUID();
  repo.productions.set(productionId, { id: productionId, promoterId: PROMOTER, placeId: HALL, title: o.title, genre: '콘서트', saleReview: o.scale ? 'APPROVED' : 'SUBMITTED', saleApprovedAt: o.scale ? new Date(NOW_MS) : null } as never);
  repo.events.set(eventId, { id: eventId, productionId, venueId: null, openAt: new Date(NOW_MS + o.openInDays * DAY), startsAt: new Date(NOW_MS + o.startInDays * DAY), status: 'SCHEDULED' });
  if (o.scale) repo.eventScales.set(eventId, o.scale);
  return { productionId, eventId };
}

const later = seed({ title: '봄 페스티벌', openInDays: 20, startInDays: 60, scale: 'LARGE' });
const today = seed({ title: 'LUMEN 콘서트', openInDays: -30, startInDays: 0.2, scale: 'MEDIUM' });
const soon = seed({ title: '겨울 100% 콘서트', openInDays: 1, startInDays: 40, scale: 'SMALL' });
const notApproved = seed({ title: '승인 전 콘서트', openInDays: 0.1, startInDays: 30 });

beforeAll(async () => {
  repo.sellerNames.set(PROMOTER, '스텔라');
  repo.placeNames.push({ id: HALL, name: '피켓 아레나', address: '서울', aliases: [] });
  svc = await createService({ name: 'core-svc', module: AppModule.register({ memory: true, catalog: repo }), env: { PEAKET_ENV: 'ci' }, clock: fakeClock({ now: NOW_MS }), logDestination: quiet(), adminAuthz: identity });
});
afterAll(async () => {
  await svc?.close();
});

const list = async (query = '', role: 'viewer' | 'operator' | 'cs_agent' = 'viewer') => {
  const r = await svc.http.inject({ method: 'GET', url: `/v1/ops/events${query}`, headers: identity.ops(role) });
  return { status: r.statusCode, headers: r.headers, body: JSON.parse(r.payload) as { items: { eventId: string }[]; hasMore: boolean } };
};
const ids = (body: { items: { eventId: string }[] }) => body.items.map((x) => x.eventId);

describe('관제 회차 고르기(ADR-0648)', () => {
  test('OPS-380 회차 고르기 ① 판매 시작이나 공연 시작이 지금과 가까운 차례로 주고 승인 전 회차는 뺀다', async () => {
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(ids(r.body)).toEqual([today.eventId, soon.eventId, later.eventId]);
    expect(ids(r.body)).not.toContain(notApproved.eventId);
    expect(r.body.items[0]).toEqual({
      eventId: today.eventId,
      productionId: today.productionId,
      title: 'LUMEN 콘서트',
      promoterName: '스텔라',
      placeName: '피켓 아레나',
      openAt: new Date(NOW_MS - 30 * DAY).toISOString(),
      saleEndsAt: new Date(NOW_MS - 0.8 * DAY).toISOString(),
      startsAt: new Date(NOW_MS + 0.2 * DAY).toISOString(),
      status: 'SCHEDULED',
      scale: 'MEDIUM',
    });
  });

  test('OPS-380 회차 고르기 ② 띄어쓰기와 상관없이 이름으로, 회차나 공연의 ID로도 찾는다', async () => {
    expect(ids((await list(`?q=${encodeURIComponent('lumen콘 서트')}`)).body)).toEqual([today.eventId]);
    expect(ids((await list(`?q=${encodeURIComponent('100%')}`)).body)).toEqual([soon.eventId]);
    expect(ids((await list(`?q=${later.eventId.toUpperCase()}`)).body)).toEqual([later.eventId]);
    expect(ids((await list(`?q=${later.productionId}`)).body)).toEqual([later.eventId]);
    expect(ids((await list(`?q=${notApproved.eventId}`)).body)).toEqual([]);
  });

  test('OPS-380 회차 고르기 ③ 한도보다 많으면 알리고, 한도와 빈 찾을 글은 400이다', async () => {
    const r = await list('?limit=2');
    expect(ids(r.body)).toEqual([today.eventId, soon.eventId]);
    expect(r.body.hasMore).toBe(true);
    expect((await list('?limit=3')).body.hasMore).toBe(false);
    for (const query of ['?limit=0', '?limit=101', '?q=%20']) expect((await list(query)).status).toBe(400);
  });

  test('OPS-380 회차 고르기 ④ CS도 읽고 신원이 없으면 401이다 [ASVS v5.0.0-8.2.1]', async () => {
    expect((await list('', 'cs_agent')).status).toBe(200);
    expect((await svc.http.inject({ method: 'GET', url: '/v1/ops/events' })).statusCode).toBe(401);
  });
});
