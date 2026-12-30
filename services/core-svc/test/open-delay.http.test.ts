// 관제 오픈 미루기(ADR-0706, SCR-048, S-T62). 메모리 저장소로 규칙·재인증·대기열에 닿는 차례·알림·감사 기록을 본다.
// 실제 DB와 대기열 Redis는 test-int/open-delay.int.test.ts가 본다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { SaleOpen } from '../src/modules/catalog/domain/sale-open-port.js';
import { MemoryCatalogRepository, MemorySaleConfigStore } from '../src/modules/catalog/index.js';
import { FakeIdentity, NOW_MS, quiet } from './support.js';

const MIN = 60_000;
const OPEN = new Date(NOW_MS + 3 * 60 * MIN);
const later = (minutes: number, from = OPEN) => new Date(from.getTime() + minutes * MIN);
const PROMOTER = randomUUID();
const identity = new FakeIdentity();
const clock = fakeClock({ now: NOW_MS });
let repo: MemoryCatalogRepository;
let configs: MemorySaleConfigStore;
let svc: Awaited<ReturnType<typeof createService>>;
const audits: { recordType: string; payload: unknown }[] = [];
/** 새 시각이 닿는 차례. 대기열이 먼저여야 한다 */
let reached: string[] = [];
let isQueueDown = false;

beforeAll(async () => {
  repo = new MemoryCatalogRepository();
  configs = new MemorySaleConfigStore();
  const put = configs.put.bind(configs);
  configs.put = async (...args) => {
    if (isQueueDown) throw new Error('redis down');
    reached.push('queue');
    return put(...args);
  };
  const saleOpen: SaleOpen = {
    open: async (o) => {
      reached.push(`purchase:${new Date(o.openAtMs).toISOString()}`);
      return 'exists';
    },
  };
  repo.sellerNames.set(PROMOTER, '(주)피켓공연');
  svc = await createService({
    name: 'core-svc-open-delay',
    module: AppModule.register({
      memory: true,
      catalog: repo,
      saleConfigs: configs,
      saleOpen,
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
  repo.openDelays.length = 0;
  audits.length = 0;
  reached = [];
  isQueueDown = false;
});

interface Seed {
  openAt?: Date;
  saleReview?: 'APPROVED' | 'SUBMITTED' | 'SUSPENDED';
  approvedAt?: Date | null;
  status?: 'SCHEDULED' | 'CANCELLED';
}
function seed({ openAt = OPEN, saleReview = 'APPROVED', approvedAt = new Date(NOW_MS - 86_400_000), status = 'SCHEDULED' }: Seed = {}) {
  const productionId = randomUUID();
  const eventId = randomUUID();
  const startsAt = new Date(openAt.getTime() + 10 * 86_400_000);
  repo.productions.set(productionId, { id: productionId, promoterId: PROMOTER, placeId: randomUUID(), title: '겨울 콘서트', genre: '콘서트', saleReview, saleApprovedAt: approvedAt });
  repo.events.set(eventId, { id: eventId, productionId, venueId: randomUUID(), openAt, startsAt, status });
  configs.configs.set(eventId, { eventId, rev: 1, opensAtMs: openAt.getTime(), startsAtMs: startsAt.getTime() } as never);
  return { productionId, eventId, startsAt };
}
const delay = (eventId: string, openAt: Date, over: { headers?: Record<string, string>; token?: string; body?: Record<string, unknown> } = {}) =>
  svc.http.inject({
    method: 'POST',
    url: `/v1/ops/events/${eventId}/open-delays`,
    headers: { ...(over.headers ?? identity.ops('commander')), 'content-type': 'application/json', 'x-reauth-token': over.token ?? 'good' },
    payload: JSON.stringify({ openAt: openAt.toISOString(), reason: '결제사 장애', partnerConfirmation: '(주)피켓공연 담당자에게 전화로 확인', ...over.body }),
  });
const typeOf = (r: { payload: string }) => (JSON.parse(r.payload) as { type: string }).type.split('/').at(-1);

describe('POST /v1/ops/events/{eventId}/open-delays', () => {
  test('S-T62 ① 회차와 대기열과 구매 서버가 새 시각을 갖고, 공개 요약이 처음 알린 시각을 함께 보인다', async () => {
    const { eventId, productionId, startsAt } = seed();
    const r = await delay(eventId, later(30));
    expect(r.statusCode, r.payload).toBe(200);
    expect(r.json()).toEqual({ openAt: later(30).toISOString() });
    expect(repo.events.get(eventId)!.openAt).toEqual(later(30));
    expect(configs.configs.get(eventId)).toMatchObject({ opensAtMs: later(30).getTime() });
    expect(reached).toEqual(['queue', `purchase:${later(30).toISOString()}`]);
    // 한 번 더 미뤄도 처음 알린 시각이 남는다
    expect((await delay(eventId, later(60))).statusCode).toBe(200);
    const summary = (await svc.http.inject({ method: 'GET', url: `/v1/events/${eventId}` })).json();
    expect(summary).toMatchObject({ openAt: later(60).toISOString(), openDelayedFrom: OPEN.toISOString() });
    expect(audits.map((a) => a.recordType)).toEqual(['EVENT_OPEN_DELAYED', 'EVENT_OPEN_DELAYED']);
    expect(audits[0]!.payload).toMatchObject({ eventId, fromOpenAt: OPEN.toISOString(), toOpenAt: later(30).toISOString(), reason: '결제사 장애', role: 'commander' });
    const inbox = (await svc.http.inject({ method: 'GET', url: '/v1/partner/notifications', headers: identity.partner(PROMOTER) })).json();
    // 같은 시각에 만든 두 알림의 차례는 정해져 있지 않다
    const first = inbox.items.find((x: { vars: { openAt: string } }) => x.vars.openAt === later(30).toISOString());
    expect(first).toMatchObject({ kind: 'EVENT_OPEN_DELAYED', targetId: productionId, vars: { productionTitle: '겨울 콘서트', startsAt: startsAt.toISOString(), fromOpenAt: OPEN.toISOString(), openAt: later(30).toISOString(), reason: '결제사 장애' } });
  });

  test('S-T62 ② 대기열에 닿지 못하면 503이고, 같은 시각으로 다시 누르면 기록을 더하지 않고 그 일만 마친다', async () => {
    const { eventId } = seed();
    isQueueDown = true;
    const first = await delay(eventId, later(30));
    expect([first.statusCode, typeOf(first)]).toEqual([503, 'open-delay-not-reached']);
    expect(repo.events.get(eventId)!.openAt).toEqual(later(30));
    isQueueDown = false;
    expect((await delay(eventId, later(30))).statusCode).toBe(200);
    expect(reached[0]).toBe('queue');
    expect(repo.openDelays).toHaveLength(1);
  });

  test('S-T62 ③ 다시 인증하지 않았거나 총괄 책임자가 아니면 403이고 아무것도 바뀌지 않는다', async () => {
    const { eventId } = seed();
    expect(typeOf(await delay(eventId, later(30), { token: 'bad' }))).toBe('reauth-required');
    expect((await delay(eventId, later(30), { headers: identity.ops('operator') })).statusCode).toBe(403);
    expect((await delay(eventId, later(30), { body: { partnerConfirmation: '' } })).statusCode).toBe(400);
    expect(repo.events.get(eventId)!.openAt).toEqual(OPEN);
    expect(repo.openDelays).toEqual([]);
  });

  test('S-T62 ④ 앞당기기, 5분 단위가 아닌 시각, 10분이 안 남은 시각, 판매 종료를 넘는 시각은 422다', async () => {
    const { eventId, startsAt } = seed({ openAt: later(5, new Date(NOW_MS)) });
    const open = later(5, new Date(NOW_MS));
    for (const at of [later(-5, open), later(1, open), new Date(startsAt.getTime() - 86_400_000)]) {
      const r = await delay(eventId, at);
      expect([r.statusCode, typeOf(r)], at.toISOString()).toEqual([422, 'open-delay-time-invalid']);
    }
    // 오픈까지 5분 남았고 5분 미루면 지금부터 10분 뒤라 받는다
    expect((await delay(eventId, later(5, open))).statusCode).toBe(200);
  });

  test('S-T62 ⑤ 오픈 1분 전부터는 409이고, 판매 승인 전·판매 중지·취소된 회차는 422다', async () => {
    const soon = seed({ openAt: new Date(NOW_MS + MIN) });
    const r = await delay(soon.eventId, later(30, new Date(NOW_MS)));
    expect([r.statusCode, typeOf(r)]).toEqual([409, 'open-delay-closed']);
    for (const o of [{ saleReview: 'SUBMITTED', approvedAt: null }, { saleReview: 'SUSPENDED' }, { status: 'CANCELLED' }] satisfies Seed[]) {
      const x = await delay(seed(o).eventId, later(30));
      expect([x.statusCode, typeOf(x)], JSON.stringify(o)).toEqual([422, 'open-delay-not-on-sale']);
    }
    // 승인된 공연의 변경을 다시 심사하는 동안에도 팬에게 알린 오픈은 있다
    expect((await delay(seed({ saleReview: 'SUBMITTED' }).eventId, later(30))).statusCode).toBe(200);
    expect((await delay(randomUUID(), later(30))).statusCode).toBe(404);
  });

  test('S-T62 ⑥ 다른 공연의 오픈과 겹치면 409와 가능한 시각을 주고, 선예매가 사라지는 시각은 422다', async () => {
    seed({ openAt: later(30) });
    const { eventId, productionId } = seed();
    const near = await delay(eventId, later(30));
    expect([near.statusCode, typeOf(near)]).toEqual([409, 'open-too-close']);
    expect(near.json().suggestedOpenAt).toBe(later(35).toISOString());
    const presale = { version: 1, name: '선예매', rounds: 'ALL', rule: { if: { fact: 'buyer.lists', has: 'fanclub' }, then: { limitPerPerson: 2 }, else: { deny: 'PRESALE_ONLY' } }, during: { from: OPEN.toISOString(), to: later(60).toISOString() } };
    repo.salePolicies.set(productionId, { rules: [presale] as never[], version: 1 });
    const gone = await delay(eventId, later(90));
    expect([gone.statusCode, typeOf(gone)]).toEqual([422, 'open-delay-breaks-presale']);
    expect((await delay(eventId, later(45))).statusCode).toBe(200);
  });
});
