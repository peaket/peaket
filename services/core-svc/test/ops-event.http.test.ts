// 받는 층: 관제 규모 올리기와 수요 예측 입력(BUILD_ORDER BAT-620, ADR-0078 결정 1, POL-030, ADR-0416).
// operator 이상이 더 큰 규모로만 올린다. 예측 계산은 ops-svc가 하고, core는 내부 경로로 구독 수와 지금 규모만 준다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { ScaleChangeReauth } from '../src/modules/catalog/domain/scale-change-reauth.js';
import { MemoryCatalogRepository, type Production } from '../src/modules/catalog/index.js';
import { FakeIdentity, NOW_MS, quiet } from './support.js';

const OPEN = new Date('2026-11-20T11:00:00.000Z');
const PROMOTER = randomUUID();
const repo = new MemoryCatalogRepository();
const identity = new FakeIdentity();
/** 오픈 알림 구독 수 원천(회차 → 수). 운영 조립은 notification_subscription을 센다(demand-subscribers.int) */
const subscribers = new Map<string, number>();
/** 간격 예외 재인증 확인기 대역: 받은 값을 적고 정한 답을 준다(실제 토큰은 scale-change-reauth.test.ts가 본다) */
class ProbeScaleChangeReauth implements ScaleChangeReauth {
  readonly calls: { token: string | undefined; accountId: string; sessionId: string }[] = [];
  answer: 'pass' | 'reject' | 'down' = 'pass';
  async verify(token: string | undefined, o: { accountId: string; sessionId: string }): Promise<boolean> {
    this.calls.push({ token, accountId: o.accountId, sessionId: o.sessionId });
    if (this.answer === 'down') throw new Error('identity 공개키 묶음을 받지 못했다');
    return this.answer === 'pass' && token === GOOD_TOKEN;
  }
}
const GOOD_TOKEN = 'reauth-token-good';
const reauth = new ProbeScaleChangeReauth();
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  repo.sellerNames.set(PROMOTER, '(주)피켓공연');
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, catalog: repo, media: { demandSource: { subscribers: async (id: string) => subscribers.get(id) ?? 0 } }, scaleChangeReauth: reauth }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW_MS }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
});
beforeEach(() => {
  reauth.calls.length = 0;
  reauth.answer = 'pass';
});

function seed(o: { saleReview?: Production['saleReview']; openAt?: Date; scale?: 'LARGE' | 'MEDIUM' | 'SMALL'; status?: 'SCHEDULED' | 'CANCELLED' } = {}): { eventId: string; productionId: string } {
  const productionId = randomUUID();
  repo.productions.set(productionId, {
    id: productionId,
    promoterId: PROMOTER,
    placeId: randomUUID(),
    title: '겨울 콘서트',
    genre: '콘서트',
    saleReview: o.saleReview ?? 'APPROVED',
    saleApprovedAt: new Date('2026-11-01T00:00:00.000Z'),
  });
  const eventId = randomUUID();
  repo.events.set(eventId, { id: eventId, productionId, venueId: randomUUID(), openAt: o.openAt ?? OPEN, startsAt: new Date('2026-12-24T10:00:00.000Z'), status: o.status ?? 'SCHEDULED' });
  repo.eventScales.set(eventId, o.scale ?? 'SMALL');
  return { eventId, productionId };
}

const inputs = (eventId: string) => svc.http.inject({ method: 'GET', url: `/internal/v1/events/${eventId}/demand-inputs` });
const scaleChange = (eventId: string, headers: Record<string, string>, body: Record<string, unknown>) =>
  svc.http.inject({ method: 'POST', url: `/v1/ops/events/${eventId}/scale-changes`, headers: { ...headers, 'content-type': 'application/json' }, payload: JSON.stringify(body) });

describe('C-T43 ⑨ 수요 예측 입력(내부 GET /internal/v1/events/{eventId}/demand-inputs, ADR-0416 결정 2)', () => {
  test('C-T43 ⑨ 회차의 오픈 알림 구독 수와 지금 규모만 주고 계정은 싣지 않는다', async () => {
    const { eventId } = seed({ scale: 'MEDIUM' });
    subscribers.set(eventId, 82_400);
    const r = await inputs(eventId);
    expect(r.statusCode, r.payload).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(r.payload)).toEqual({ eventId, subscribers: 82_400, currentScale: 'MEDIUM' });
  });

  test('C-T43 ⑨ 판매 승인 전 회차도 입력을 주고, 없는 회차는 404다', async () => {
    const { eventId } = seed({ saleReview: 'SUBMITTED' });
    const r = await inputs(eventId.toUpperCase());
    expect(r.statusCode, r.payload).toBe(200);
    expect(JSON.parse(r.payload)).toEqual({ eventId, subscribers: 0, currentScale: 'SMALL' });
    expect((await inputs(randomUUID())).statusCode).toBe(404);
  });

  test('C-T43 ⑨ 공개 수요 예측 경로는 core-svc에 없다(계산 자리는 ops-svc)', async () => {
    const { eventId } = seed();
    const r = await svc.http.inject({ method: 'GET', url: `/v1/ops/events/${eventId}/demand-forecast`, headers: identity.ops('viewer') });
    expect(r.statusCode).toBe(404);
  });
});

describe('POST /v1/ops/events/{eventId}/scale-changes', () => {
  test('C-T43  operator가 더 큰 규모로 올리면 규모와 판이 바뀐다', async () => {
    const { eventId } = seed({ scale: 'SMALL' });
    const r = await scaleChange(eventId, identity.ops('operator'), { scale: 'MEDIUM', reason: '수요 예측 상단 상승' });
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.payload)).toEqual({ applied: true });
    expect(repo.eventScales.get(eventId)).toBe('MEDIUM');
    expect(repo.eventVersions.get(eventId)).toBe(2);
  });

  test('C-T43  viewer는 올릴 수 없고, 같거나 낮은 규모는 422다', async () => {
    const { eventId } = seed({ scale: 'MEDIUM' });
    expect((await scaleChange(eventId, identity.ops('viewer'), { scale: 'LARGE', reason: '권한 없음' })).statusCode).toBe(403);
    const lower = await scaleChange(eventId, identity.ops('operator'), { scale: 'MEDIUM', reason: '같은 규모' });
    expect(lower.statusCode).toBe(422);
    expect(JSON.parse(lower.payload).type).toContain('scale-change-not-up');
  });

  test('C-T43  판매 승인 전이면 422, T-30분 안이면 409다', async () => {
    const draft = seed({ saleReview: 'SUBMITTED' });
    expect((await scaleChange(draft.eventId, identity.ops('operator'), { scale: 'MEDIUM', reason: '승인 전' })).statusCode).toBe(422);
    const soon = seed({ openAt: new Date(NOW_MS + 10 * 60_000) });
    const closed = await scaleChange(soon.eventId, identity.ops('operator'), { scale: 'MEDIUM', reason: '점검 시작' });
    expect(closed.statusCode).toBe(409);
    expect(JSON.parse(closed.payload).type).toContain('scale-change-closed');
  });

  test('C-T43 동시에 두 공연을 LARGE로 올리면 한 건만 통과한다', async () => {
    const a = seed({ scale: 'MEDIUM' });
    const b = seed({ scale: 'MEDIUM' });
    const [ra, rb] = await Promise.all([
      scaleChange(a.eventId, identity.ops('operator'), { scale: 'LARGE', reason: '동시 올리기 A' }),
      scaleChange(b.eventId, identity.ops('operator'), { scale: 'LARGE', reason: '동시 올리기 B' }),
    ]);
    expect([ra.statusCode, rb.statusCode].sort()).toEqual([200, 409]);
  });

  test('C-T43 취소된 LARGE 회차는 간격 충돌로 세지 않는다', async () => {
    const open = new Date('2026-12-02T11:00:00.000Z');
    const { eventId } = seed({ openAt: open, scale: 'MEDIUM' });
    seed({ openAt: new Date(open.getTime() - 10 * 60_000), scale: 'LARGE', status: 'CANCELLED' });
    const r = await scaleChange(eventId, identity.ops('operator'), { scale: 'LARGE', reason: '취소 회차 제외' });
    expect(r.statusCode).toBe(200);
  });

  test('C-T43 LARGE 간격 충돌은 409이고 재인증한 commander 예외로만 통과한다', async () => {
    const intervalOpen = new Date('2026-12-01T11:00:00.000Z');
    const { eventId } = seed({ openAt: intervalOpen, scale: 'MEDIUM' });
    seed({ openAt: new Date(intervalOpen.getTime() - 29 * 60_000), scale: 'LARGE' });
    const conflict = await scaleChange(eventId, identity.ops('operator'), { scale: 'LARGE', reason: '대형 전환' });
    expect(conflict.statusCode).toBe(409);
    expect(JSON.parse(conflict.payload).type).toContain('open-interval-conflict');

    const noException = await scaleChange(eventId, identity.ops('operator'), { scale: 'LARGE', reason: '간격 예외', intervalException: true });
    expect(noException.statusCode).toBe(403);
    expect(JSON.parse(noException.payload).type).toContain('commander-required');

    const allowed = await scaleChange(eventId, { ...identity.ops('commander'), 'x-reauth-token': GOOD_TOKEN }, { scale: 'LARGE', reason: '간격 예외', intervalException: true });
    expect(allowed.statusCode).toBe(200);
    expect(repo.eventScales.get(eventId)).toBe('LARGE');
  });
});

describe('C-T43 ⑬ 간격 예외의 재인증(openapi createOpsEventScaleChange 403, ADR-0078 결정 1, authz-matrix §6)', () => {
  const EXCEPTION = { scale: 'LARGE', reason: '간격 예외', intervalException: true };
  let day = 0;
  /** 29분 앞에 다른 LARGE가 있는 MEDIUM 회차. 시험마다 날을 달리해 서로의 LARGE와 부딪치지 않는다 */
  const conflicted = (): string => {
    const open = new Date(Date.parse('2026-12-05T11:00:00.000Z') + ++day * 86_400_000);
    seed({ openAt: new Date(open.getTime() - 29 * 60_000), scale: 'LARGE' });
    return seed({ openAt: open, scale: 'MEDIUM' }).eventId;
  };
  const problem = (r: { statusCode: number; payload: string }) => ({ status: r.statusCode, type: String((JSON.parse(r.payload) as { type?: string }).type).split('/').at(-1) });
  const scaleOf = (eventId: string) => ({ scale: repo.eventScales.get(eventId), version: repo.eventVersions.get(eventId) ?? 1 });

  test('C-T43 ⑬ 세부 1 commander 간격 예외는 재인증 토큰이 없거나 거절되면 403이고 규모가 그대로다', async () => {
    const eventId = conflicted();
    const who = identity.ops('commander');
    expect(problem(await scaleChange(eventId, who, EXCEPTION))).toEqual({ status: 403, type: 'reauth-required' });
    expect(problem(await scaleChange(eventId, { ...who, 'x-reauth-token': 'not-a-token' }, EXCEPTION))).toEqual({ status: 403, type: 'reauth-required' });
    expect(scaleOf(eventId)).toEqual({ scale: 'MEDIUM', version: 1 });
    // 부딪치는 공연이 없어도 intervalException=true면 토큰이 필수다(openapi X-Reauth-Token)
    const free = seed({ openAt: new Date('2027-03-01T11:00:00.000Z'), scale: 'SMALL' }).eventId;
    expect(problem(await scaleChange(free, who, { ...EXCEPTION, scale: 'MEDIUM' }))).toEqual({ status: 403, type: 'reauth-required' });
    expect(scaleOf(free)).toEqual({ scale: 'SMALL', version: 1 });
  });

  test('C-T43 ⑬ 세부 2 확인을 통과하면 올리고, 확인기 장애는 503이며 규모가 그대로다', async () => {
    const eventId = conflicted();
    const who = identity.ops('commander');
    const headers = { ...who, 'x-reauth-token': GOOD_TOKEN };
    reauth.answer = 'down';
    expect(problem(await scaleChange(eventId, headers, EXCEPTION))).toEqual({ status: 503, type: 'reauth-unavailable' });
    expect(scaleOf(eventId)).toEqual({ scale: 'MEDIUM', version: 1 });
    reauth.answer = 'pass';
    reauth.calls.length = 0;
    const r = await scaleChange(eventId, headers, EXCEPTION);
    expect(r.statusCode, r.payload).toBe(200);
    expect(scaleOf(eventId)).toEqual({ scale: 'LARGE', version: 2 });
    // 확인기는 요청한 계정·세션으로 한 번만 불린다(한 번 쓰는 토큰이라 두 번 물으면 스스로 막힌다)
    expect(reauth.calls).toEqual([{ token: GOOD_TOKEN, accountId: who['x-user-id'], sessionId: who['x-session-id'] }]);
  });

  test('C-T43 ⑬ 세부 3 간격 예외가 아닌 올리기는 재인증을 묻지 않고, operator의 예외는 commander-required다', async () => {
    reauth.answer = 'down';
    const plain = seed({ openAt: new Date('2027-03-02T11:00:00.000Z'), scale: 'SMALL' }).eventId;
    expect((await scaleChange(plain, identity.ops('commander'), { scale: 'MEDIUM', reason: '수요 상승' })).statusCode).toBe(200);
    const eventId = conflicted();
    expect(problem(await scaleChange(eventId, { ...identity.ops('operator'), 'x-reauth-token': GOOD_TOKEN }, EXCEPTION))).toEqual({ status: 403, type: 'commander-required' });
    expect(problem(await scaleChange(eventId, identity.ops('commander'), { scale: 'LARGE', reason: '예외 없이' }))).toEqual({ status: 409, type: 'open-interval-conflict' });
    expect(scaleOf(eventId)).toEqual({ scale: 'MEDIUM', version: 1 });
    expect(reauth.calls).toEqual([]);
  });
});
