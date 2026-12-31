// 추가 오픈의 등록·취소와 그 값이 닿는 곳(ADR-0707, XO-T1~T5·T10·T13). 메모리 저장소로 규칙과 응답을 본다.
// 실제 DB 권한, 겹친 등록과 취소, 대기열 Redis는 test-int/extra-open.int.test.ts가 본다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository, MemorySaleConfigStore } from '../src/modules/catalog/index.js';
import { FakeIdentity, NOW_MS, quiet } from './support.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** 이틀 뒤. 5분 눈금이고 정비 창 밖이다 */
const EXTRA = new Date(NOW_MS + 2 * DAY);
const later = (ms: number) => new Date(EXTRA.getTime() + ms);
const PROMOTER = randomUUID();
const identity = new FakeIdentity();
const clock = fakeClock({ now: NOW_MS });
let repo: MemoryCatalogRepository;
let configs: MemorySaleConfigStore;
let svc: Awaited<ReturnType<typeof createService>>;
const audits: { recordType: string; payload: unknown }[] = [];
let isQueueDown = false;

beforeAll(async () => {
  repo = new MemoryCatalogRepository();
  configs = new MemorySaleConfigStore();
  const put = configs.put.bind(configs);
  configs.put = async (...args) => {
    if (isQueueDown) throw new Error('redis down');
    return put(...args);
  };
  repo.sellerNames.set(PROMOTER, '(주)피켓공연');
  svc = await createService({
    name: 'core-svc-extra-open',
    module: AppModule.register({
      memory: true,
      catalog: repo,
      saleConfigs: configs,
      saleOpen: { open: async () => 'exists' },
      scaleChangeReauth: { verify: async (token) => token === 'good' },
      sellerChangeAuditSink: { send: async (r) => void audits.push(r) },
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
  repo.productions.clear();
  repo.events.clear();
  repo.salePolicies.clear();
  repo.extraOpens.length = 0;
  repo.extraOpenChanges.length = 0;
  audits.length = 0;
  isQueueDown = false;
});

interface Seed {
  openAt?: Date;
  saleReview?: 'APPROVED' | 'SUBMITTED' | 'SUSPENDED';
  approvedAt?: Date | null;
  status?: 'SCHEDULED' | 'CANCELLED';
  promoterId?: string;
}
/** 한 시간 전에 오픈했고 20일 뒤에 공연하는 회차 */
function seed({ openAt = new Date(NOW_MS - HOUR), saleReview = 'APPROVED', approvedAt = new Date(NOW_MS - DAY), status = 'SCHEDULED', promoterId = PROMOTER }: Seed = {}) {
  const productionId = randomUUID();
  const eventId = randomUUID();
  const startsAt = new Date(NOW_MS + 20 * DAY);
  repo.productions.set(productionId, { id: productionId, promoterId, placeId: randomUUID(), title: '겨울 콘서트', genre: '콘서트', saleReview, saleApprovedAt: approvedAt });
  repo.events.set(eventId, { id: eventId, productionId, venueId: randomUUID(), openAt, startsAt, status });
  repo.eventScales.set(eventId, 'LARGE');
  configs.configs.set(eventId, { eventId, rev: 1, opensAtMs: openAt.getTime(), startsAtMs: startsAt.getTime() } as never);
  return { productionId, eventId, startsAt };
}
const post = (url: string, headers: Record<string, string>, body?: unknown) =>
  svc.http.inject({ method: 'POST', url, headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
const partner = (role: 'partner_admin' | 'partner_member' = 'partner_admin', promoterId = PROMOTER) => identity.partner(promoterId, role);
const register = (eventId: string, opensAt: Date, headers = partner()) => post(`/v1/partner/events/${eventId}/extra-opens`, headers, { opensAt: opensAt.toISOString() });
const cancel = (eventId: string, headers = partner()) => post(`/v1/partner/events/${eventId}/extra-open-cancellations`, headers);
const cancelByOps = (eventId: string, o: { headers?: Record<string, string>; token?: string; reason?: string } = {}) =>
  post(`/v1/ops/events/${eventId}/extra-open-cancellations`, { ...(o.headers ?? identity.ops('commander')), 'x-reauth-token': o.token ?? 'good' }, { reason: o.reason ?? '결제사 점검' });
const list = async (eventId: string) => (await svc.http.inject({ method: 'GET', url: `/v1/partner/events/${eventId}/extra-opens`, headers: partner('partner_member') })).json().items;
const summary = async (eventId: string) => (await svc.http.inject({ method: 'GET', url: `/v1/events/${eventId}` })).json();
const typeOf = (r: { payload: string }) => (JSON.parse(r.payload) as { type: string }).type.split('/').at(-1);
const VIEW = { opensAt: EXTRA.toISOString(), admissionHoldFrom: later(-45 * MIN).toISOString(), status: 'SCHEDULED' };

describe('추가 오픈 등록', () => {
  test('XO-T1 ① 등록하면 대기열 사본에 여는 시각과 입장을 멈추는 시각이 실리고, 공연 상세·관제 목록·온세일 일정에 보인다', async () => {
    const { eventId } = seed();
    // 판매 정책을 여러 번 고쳐 정책 판이 회차 판보다 크다. 그래도 대기열이 받을 만큼 판이 올라야 한다
    repo.salePolicies.set(repo.events.get(eventId)!.productionId, { rules: [], version: 7 });
    const r = await register(eventId, EXTRA);
    expect(r.statusCode, r.payload).toBe(200);
    expect(r.json()).toEqual(VIEW);
    expect(configs.configs.get(eventId)).toMatchObject({ rev: 8, extraOpenAtMs: EXTRA.getTime(), extraOpenHoldFromMs: EXTRA.getTime() - 45 * MIN });
    expect(await summary(eventId)).toMatchObject({ extraOpenAt: EXTRA.toISOString(), extraOpenHoldFrom: later(-45 * MIN).toISOString() });
    const ops = (await svc.http.inject({ method: 'GET', url: '/v1/ops/events', headers: identity.ops('viewer') })).json();
    expect(ops.items).toEqual([expect.objectContaining({ eventId, extraOpenAt: EXTRA.toISOString() })]);
    const review = (await svc.http.inject({ method: 'GET', url: `/v1/ops/sale-reviews/${repo.events.get(eventId)!.productionId}`, headers: identity.ops('operator') })).json();
    expect(review.events).toEqual([expect.objectContaining({ eventId, extraOpenAt: EXTRA.toISOString() })]);
    expect(await configs.listOnsaleOpens(new Date(NOW_MS), later(1), 10)).toEqual([expect.objectContaining({ eventId, opensAtMs: EXTRA.getTime(), extra: true })]);
    expect(await list(eventId)).toEqual([VIEW]);
    expect(audits).toEqual([expect.objectContaining({ recordType: 'EVENT_EXTRA_OPEN_CHANGED', payload: expect.objectContaining({ eventId, change: 'SCHEDULED', role: 'partner_admin', opensAt: EXTRA.toISOString() }) })]);
  });

  test('XO-T1 ② 지금부터 24시간 안, 5분 단위가 아닌 시각, 온라인 판매가 끝난 뒤의 시각은 422다', async () => {
    const { eventId, startsAt } = seed();
    for (const at of [new Date(NOW_MS + DAY), later(MIN), new Date(startsAt.getTime() - DAY)]) {
      const r = await register(eventId, at);
      expect([r.statusCode, typeOf(r)], at.toISOString()).toEqual([422, 'extra-open-time-invalid']);
    }
    expect(repo.extraOpens).toEqual([]);
    expect((await register(eventId, new Date(NOW_MS + DAY + 5 * MIN))).statusCode).toBe(200);
  });

  test('XO-T1 ③ 처음 오픈 전이거나 판매 승인 전·판매 중지·취소된 회차는 422다. 변경을 다시 심사하는 동안에는 된다', async () => {
    for (const o of [{ openAt: new Date(NOW_MS + 1) }, { saleReview: 'SUBMITTED', approvedAt: null }, { saleReview: 'SUSPENDED' }, { status: 'CANCELLED' }] satisfies Seed[]) {
      const r = await register(seed(o).eventId, EXTRA);
      expect([r.statusCode, typeOf(r)], JSON.stringify(o)).toEqual([422, 'extra-open-not-on-sale']);
    }
    expect((await register(seed({ saleReview: 'SUBMITTED', openAt: new Date(NOW_MS) }).eventId, EXTRA)).statusCode).toBe(200);
  });

  test('XO-T1 ④ 예정은 하나다. 열린 뒤에는 다음 것을 정할 수 있고, 지난 시각은 어디에도 보이지 않는다', async () => {
    const { eventId } = seed();
    await register(eventId, EXTRA);
    const second = await register(eventId, later(HOUR));
    expect([second.statusCode, typeOf(second)]).toEqual([409, 'extra-open-exists']);
    clock.advance(2 * DAY);
    try {
      expect(await summary(eventId)).not.toHaveProperty('extraOpenAt');
      expect(await summary(eventId)).not.toHaveProperty('extraOpenHoldFrom');
      expect((await register(eventId, later(3 * DAY))).statusCode).toBe(200);
      expect((await list(eventId)).map((x: { opensAt: string }) => x.opensAt)).toEqual([later(3 * DAY).toISOString(), EXTRA.toISOString()]);
    } finally {
      clock.advance(-2 * DAY);
    }
  });

  test('XO-T2 ① 대기열에 닿지 못하면 503이고, 같은 시각으로 다시 누르면 한 번만 적힌 채 마친다', async () => {
    const { eventId } = seed();
    isQueueDown = true;
    const first = await register(eventId, EXTRA);
    expect([first.statusCode, typeOf(first)]).toEqual([503, 'extra-open-not-reached']);
    expect(configs.configs.get(eventId)).not.toHaveProperty('extraOpenAtMs');
    isQueueDown = false;
    expect((await register(eventId, EXTRA)).statusCode).toBe(200);
    expect(repo.extraOpenChanges).toHaveLength(1);
    expect(configs.configs.get(eventId)).toMatchObject({ extraOpenAtMs: EXTRA.getTime() });
  });

  test('XO-T2 ② 대기열에 그 회차가 없으면 등록했다고 답하지 않는다', async () => {
    const { eventId } = seed();
    configs.configs.delete(eventId);
    expect(typeOf(await register(eventId, EXTRA))).toBe('extra-open-not-reached');
  });

  test('XO-T5 ① 다른 공연의 오픈과 5분 안이면 409와 가능한 시각을 준다. 다른 공연을 등록할 때도 예정된 추가 오픈을 오픈으로 센다', async () => {
    const other = seed({ openAt: EXTRA });
    const { eventId } = seed();
    const near = await register(eventId, EXTRA);
    expect([near.statusCode, typeOf(near), near.json().suggestedOpenAt]).toEqual([409, 'open-too-close', later(5 * MIN).toISOString()]);
    expect((await register(eventId, later(5 * MIN))).statusCode).toBe(200);
    const taken = () => repo.publicOpenTimes(later(-MIN), later(10 * MIN), other.productionId).map((t) => t.toISOString());
    expect(taken()).toEqual([later(5 * MIN).toISOString()]);
    await cancel(eventId);
    expect(taken()).toEqual([]);
  });
});

describe('추가 오픈 취소', () => {
  test('XO-T3 ① 파트너가 취소하면 대기열 사본에서 사라지고 공연 상세에도 보이지 않는다. 다시 눌러도 한 번이다', async () => {
    const { eventId } = seed();
    await register(eventId, EXTRA);
    isQueueDown = true;
    expect(typeOf(await cancel(eventId))).toBe('extra-open-not-reached');
    expect(configs.configs.get(eventId)).toHaveProperty('extraOpenAtMs');
    isQueueDown = false;
    const r = await cancel(eventId);
    expect([r.statusCode, r.json()]).toEqual([200, { ...VIEW, status: 'CANCELLED', cancelledBy: 'PARTNER' }]);
    expect(configs.configs.get(eventId)).not.toHaveProperty('extraOpenAtMs');
    expect(configs.configs.get(eventId)).not.toHaveProperty('extraOpenHoldFromMs');
    expect(await summary(eventId)).not.toHaveProperty('extraOpenAt');
    expect(repo.extraOpenChanges.map((c) => c.change)).toEqual(['SCHEDULED', 'CANCELLED']);
    // 취소한 뒤에는 다른 시각으로 다시 정한다
    expect((await register(eventId, later(HOUR))).statusCode).toBe(200);
  });

  test('XO-T3 ② 예정이 없거나 이미 열렸으면 409다', async () => {
    const { eventId } = seed();
    expect(typeOf(await cancel(eventId))).toBe('extra-open-closed');
    await register(eventId, EXTRA);
    clock.advance(2 * DAY);
    try {
      expect(typeOf(await cancel(eventId))).toBe('extra-open-closed');
      expect(typeOf(await cancelByOps(eventId))).toBe('extra-open-closed');
    } finally {
      clock.advance(-2 * DAY);
    }
  });

  test('XO-T3 ③ 관제가 취소하면 파트너 알림함과 목록에 까닭이 남고 감사 기록에 남는다', async () => {
    const { eventId, productionId, startsAt } = seed();
    await register(eventId, EXTRA);
    const r = await cancelByOps(eventId);
    expect([r.statusCode, r.json()]).toEqual([200, { ...VIEW, status: 'CANCELLED', cancelledBy: 'PEAKET', cancelReason: '결제사 점검' }]);
    expect(await list(eventId)).toEqual([{ ...VIEW, status: 'CANCELLED', cancelledBy: 'PEAKET', cancelReason: '결제사 점검' }]);
    const inbox = (await svc.http.inject({ method: 'GET', url: '/v1/partner/notifications', headers: partner() })).json();
    expect(inbox.items[0]).toMatchObject({ kind: 'EXTRA_OPEN_CANCELLED', targetId: productionId, vars: { productionTitle: '겨울 콘서트', eventId, startsAt: startsAt.toISOString(), openAt: EXTRA.toISOString(), reason: '결제사 점검' } });
    expect(audits.at(-1)).toMatchObject({ payload: { change: 'CANCELLED', role: 'commander', reason: '결제사 점검' } });
  });
});

describe('추가 오픈의 권한', () => {
  test('XO-T4 ① 실무자는 보기만 하고, 다른 파트너는 있는지도 모른다', async () => {
    const { eventId } = seed();
    expect((await register(eventId, EXTRA, partner('partner_member'))).statusCode).toBe(403);
    await register(eventId, EXTRA);
    expect((await cancel(eventId, partner('partner_member'))).statusCode).toBe(403);
    const stranger = partner('partner_admin', randomUUID());
    expect((await register(eventId, later(HOUR), stranger)).statusCode).toBe(404);
    expect((await cancel(eventId, stranger)).statusCode).toBe(404);
    expect((await svc.http.inject({ method: 'GET', url: `/v1/partner/events/${eventId}/extra-opens`, headers: stranger })).statusCode).toBe(404);
    expect(await list(eventId)).toEqual([VIEW]);
  });

  test('XO-T4 ② 관제는 다시 인증한 총괄 책임자만 까닭을 적고 취소한다', async () => {
    const { eventId } = seed();
    await register(eventId, EXTRA);
    expect(typeOf(await cancelByOps(eventId, { token: 'bad' }))).toBe('reauth-required');
    expect((await cancelByOps(eventId, { headers: identity.ops('operator') })).statusCode).toBe(403);
    expect((await cancelByOps(eventId, { reason: '' })).statusCode).toBe(400);
    expect((await cancelByOps(randomUUID())).statusCode).toBe(404);
    expect(repo.extraOpens[0]!.cancelled).toBeNull();
  });
});
