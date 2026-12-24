// LCH-150 잔여(계획 F-07-10 '잔여 2026-12-03'): 후기 작성자 닉네임(G-13, ADR-0402)과 후기 쓰기·신고의 Idempotency-Key 서버 저장(G-12).
// 정본: POL-042 ④(작성자는 닉네임 첫 글자와 '**'), docs/api/guidelines.md §4(같은 키·같은 본문은 처음 응답, 다른 본문 422, 키 없음 400,
// 아무것도 바꾸지 않은 실패는 저장하지 않음, 보관 24시간), openapi createEventReview·createReviewReport(IdempotencyKey, 201·Location).
import 'reflect-metadata';
import { createService, fakeClock, type FakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository, type Production } from '../src/modules/catalog/index.js';
import {
  type FanProfile,
  FanProfileUnavailable,
  MemoryFanProfile,
  MemoryReviewCaseSink,
  MemoryReviewEligibility,
  MemoryReviewNotifier,
  MemoryReviewStore,
} from '../src/modules/review/index.js';
import { FakeIdentity, fan, logSinkUnit, NOW_MS } from './support.js';

/** 자격 확인 횟수를 센다(재생이 업무를 다시 돌리지 않는지 본다) */
class CountingEligibility extends MemoryReviewEligibility {
  calls = 0;
  override async check(input: { accountId: string; eventId: string }) {
    this.calls += 1;
    return super.check(input);
  }
}

/** 시험이 고르는 닉네임 조회: 메모리 답 또는 identity 실패(어댑터가 던지는 것과 같은 오류) */
class SwitchFanProfile implements FanProfile {
  readonly memory = new MemoryFanProfile();
  failWith: string | undefined;
  async nickname(accountId: string): Promise<string | undefined> {
    if (this.failWith !== undefined) throw new FanProfileUnavailable(this.failWith);
    return this.memory.nickname(accountId);
  }
}

let svc: Awaited<ReturnType<typeof createService>>;
let clock: FakeClock;
const logs = logSinkUnit();
const repo = new MemoryCatalogRepository();
const store = new MemoryReviewStore();
const eligibility = new CountingEligibility();
const fanProfile = new SwitchFanProfile();
const notifier = new MemoryReviewNotifier();
const cases = new MemoryReviewCaseSink();
const PROBLEM = 'https://peaket.example/problems/';

beforeAll(async () => {
  clock = fakeClock({ now: NOW_MS });
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, catalog: repo, review: { store, eligibility, fanProfile, notifier, cases } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: logs.stream,
    adminAuthz: new FakeIdentity(),
  });
});
afterAll(async () => {
  await svc?.close();
});
beforeEach(() => {
  fanProfile.failWith = undefined;
});

function seed(): string {
  const p: Production = { id: randomUUID(), promoterId: randomUUID(), placeId: randomUUID(), title: '겨울 콘서트', genre: '콘서트', saleReview: 'APPROVED', saleApprovedAt: new Date('2026-11-01T00:00:00Z') };
  repo.productions.set(p.id, p);
  repo.sellerNames.set(p.promoterId, '(주)피켓공연');
  const eventId = randomUUID();
  repo.events.set(eventId, { id: eventId, productionId: p.id, venueId: randomUUID(), openAt: new Date('2026-01-01T00:00:00Z'), startsAt: new Date('2026-01-01T10:00:00Z'), status: 'SCHEDULED' });
  return eventId;
}

/** 같은 동작을 다시 보낼 때는 처음 만든 본문 글자를 그대로 쓴다(guidelines §4 '요청 지문') */
const postReview = (eventId: string, account: string, payload: string, headers: Record<string, string> = { 'idempotency-key': randomUUID() }) =>
  svc.http.inject({ method: 'POST', url: `/v1/events/${eventId}/reviews`, headers: { ...fan(account), 'content-type': 'application/json', ...headers }, payload });
const postReport = (reviewId: string, account: string, payload: string, headers: Record<string, string> = { 'idempotency-key': randomUUID() }) =>
  svc.http.inject({ method: 'POST', url: `/v1/reviews/${reviewId}/reports`, headers: { ...fan(account), 'content-type': 'application/json', ...headers }, payload });
const reviewsOf = (eventId: string) => [...store.reviews.values()].filter((r) => r.eventId === eventId && r.status !== 'DELETED');
const body = (text: string, rating = 5) => JSON.stringify({ rating, body: text });

/** 후기 하나를 써 두고 그 ID를 돌려준다 */
async function written(eventId: string, author: string, text = '신고 대상이 되는 후기 본문입니다.'): Promise<string> {
  eligibility.set(author, eventId, { eligible: true, basisOrderId: randomUUID() });
  const r = await postReview(eventId, author, body(text));
  expect(r.statusCode).toBe(201);
  return (JSON.parse(r.payload) as { reviewId: string }).reviewId;
}

describe('후기 작성자 닉네임(G-13)', () => {
  test('LCH-150 NICK-02 ① identity가 준 ACTIVE 닉네임은 첫 글자와 ** 로만 남는다(POL-042 ④)', async () => {
    const eventId = seed();
    const me = randomUUID();
    fanProfile.memory.nicknames.set(me, '김피켓');
    eligibility.set(me, eventId, { eligible: true, basisOrderId: randomUUID() });
    const r = await postReview(eventId, me, body('정말 좋았습니다! 다음에도 또 보고 싶어요.'));
    expect(r.statusCode).toBe(201);
    expect(JSON.parse(r.payload)).toMatchObject({ authorDisplay: '김**' });
    expect(reviewsOf(eventId).map((x) => x.authorDisplay)).toEqual(['김**']);
  });

  test('LCH-150 NICK-02 ② 닉네임이 없는 계정(탈퇴 유예·병합·탈퇴)은 *** 다', async () => {
    const eventId = seed();
    const me = randomUUID();
    eligibility.set(me, eventId, { eligible: true, basisOrderId: randomUUID() });
    const r = await postReview(eventId, me, body('닉네임이 없는 계정이 쓴 후기입니다.'));
    expect(r.statusCode).toBe(201);
    expect(JSON.parse(r.payload)).toMatchObject({ authorDisplay: '***' });
  });

  test('LCH-150 NICK-02 ③ identity가 실패하거나 시간을 넘기면 쓰기는 201이고 *** 로 떨어지며, 운영 줄에 계정 ID·닉네임을 싣지 않는다', async () => {
    const eventId = seed();
    const me = randomUUID();
    fanProfile.memory.nicknames.set(me, '숨은닉네임');
    eligibility.set(me, eventId, { eligible: true, basisOrderId: randomUUID() });
    fanProfile.failWith = 'DEADLINE_EXCEEDED';
    const r = await postReview(eventId, me, body('identity가 늦을 때 쓴 후기입니다.'));
    expect(r.statusCode).toBe(201);
    expect(JSON.parse(r.payload)).toMatchObject({ authorDisplay: '***' });
    const line = logs.lines().find((l) => l.event === 'review-author-nickname-unavailable');
    expect(line).toMatchObject({ event: 'review-author-nickname-unavailable', reason: 'DEADLINE_EXCEEDED' });
    expect(JSON.stringify(line)).not.toContain(me);
    expect(JSON.stringify(line)).not.toContain('숨은닉네임');
  });
});

describe('후기 본문은 평문이다', () => {
  test('[ASVS v5.0.0-1.1.2] [ASVS v5.0.0-1.3.5] HTML·마크다운·BBCode처럼 보이는 글도 해석하거나 인코딩하지 않고 쓴 글자 그대로 저장하고 돌려준다', async () => {
    const eventId = seed();
    const me = randomUUID();
    eligibility.set(me, eventId, { eligible: true, basisOrderId: randomUUID() });
    const text = '<b>최고</b> &amp; "좋음" **굵게** [url=https://x.example]링크[/url] <script>1</script>';
    const r = await postReview(eventId, me, body(text));
    expect(r.statusCode).toBe(201);
    expect(reviewsOf(eventId).map((x) => x.body)).toEqual([text]);
    const list = await svc.http.inject({ method: 'GET', url: `/v1/events/${eventId}/reviews`, headers: fan(me) });
    expect(list.statusCode).toBe(200);
    expect((JSON.parse(list.payload) as { items: { body: string }[] }).items.map((x) => x.body)).toEqual([text]);
  });
});

describe('후기 쓰기 Idempotency-Key(G-12, CREATE_REVIEW)', () => {
  test('LCH-150 IDEM-01 ① 키가 없거나 UUID v4가 아니면 400 idempotency-key-invalid이고 저장하지 않는다', async () => {
    const eventId = seed();
    const me = randomUUID();
    eligibility.set(me, eventId, { eligible: true, basisOrderId: randomUUID() });
    const none = await postReview(eventId, me, body('키 없이 보낸 후기 본문입니다.'), {});
    expect(none.statusCode).toBe(400);
    expect(JSON.parse(none.payload).type).toBe(`${PROBLEM}idempotency-key-invalid`);
    const quoted = await postReview(eventId, me, body('키 없이 보낸 후기 본문입니다.'), { 'idempotency-key': `"${randomUUID()}"` });
    expect(quoted.statusCode).toBe(400);
    expect(reviewsOf(eventId)).toHaveLength(0);
  });

  test('LCH-150 IDEM-01 ② 같은 키·같은 본문을 다시 보내면 업무를 다시 돌리지 않고 처음 201·Location·본문을 돌려준다', async () => {
    const eventId = seed();
    const me = randomUUID();
    eligibility.set(me, eventId, { eligible: true, basisOrderId: randomUUID() });
    const key = randomUUID();
    const payload = body('같은 키로 두 번 보낸 후기 본문입니다.');
    const before = eligibility.calls;
    const first = await postReview(eventId, me, payload, { 'idempotency-key': key });
    const again = await postReview(eventId, me, payload, { 'idempotency-key': key.toUpperCase() });
    expect(first.statusCode).toBe(201);
    expect(again.statusCode).toBe(201);
    const a = JSON.parse(first.payload) as { reviewId: string };
    expect(first.headers.location).toBe(`/v1/reviews/${a.reviewId}`);
    expect(again.headers.location).toBe(first.headers.location);
    expect(JSON.parse(again.payload)).toEqual(JSON.parse(first.payload));
    expect(reviewsOf(eventId)).toHaveLength(1);
    expect(eligibility.calls - before).toBe(1);
  });

  test('LCH-150 IDEM-01 ③ 같은 키·다른 본문은 422 idempotency-key-reused이고 처음 후기는 그대로다', async () => {
    const eventId = seed();
    const me = randomUUID();
    eligibility.set(me, eventId, { eligible: true, basisOrderId: randomUUID() });
    const key = randomUUID();
    expect((await postReview(eventId, me, body('처음 보낸 후기 본문입니다.'), { 'idempotency-key': key })).statusCode).toBe(201);
    const reused = await postReview(eventId, me, body('다른 본문으로 같은 키를 썼습니다.', 1), { 'idempotency-key': key });
    expect(reused.statusCode).toBe(422);
    expect(JSON.parse(reused.payload).type).toBe(`${PROBLEM}idempotency-key-reused`);
    expect(reviewsOf(eventId).map((r) => [r.rating, r.body])).toEqual([[5, '처음 보낸 후기 본문입니다.']]);
  });

  test('LCH-150 IDEM-01 ④ 다른 키로 같은 회차에 다시 쓰면 지금처럼 409 review-already-written이다', async () => {
    const eventId = seed();
    const me = randomUUID();
    const payload = body('다른 키로 다시 보낸 후기 본문입니다.');
    eligibility.set(me, eventId, { eligible: true, basisOrderId: randomUUID() });
    expect((await postReview(eventId, me, payload)).statusCode).toBe(201);
    const again = await postReview(eventId, me, payload);
    expect(again.statusCode).toBe(409);
    expect(JSON.parse(again.payload).type).toBe(`${PROBLEM}review-already-written`);
  });

  test('LCH-150 IDEM-01 ⑤ 다른 계정이 같은 키를 보내면 남의 응답을 받지 않고 따로 처리된다', async () => {
    const eventId = seed();
    const a = randomUUID();
    const b = randomUUID();
    eligibility.set(a, eventId, { eligible: true, basisOrderId: randomUUID() });
    eligibility.set(b, eventId, { eligible: true, basisOrderId: randomUUID() });
    const key = randomUUID();
    const payload = body('두 계정이 같은 키로 보낸 본문입니다.');
    const ra = await postReview(eventId, a, payload, { 'idempotency-key': key });
    const rb = await postReview(eventId, b, payload, { 'idempotency-key': key });
    expect([ra.statusCode, rb.statusCode]).toEqual([201, 201]);
    expect(JSON.parse(rb.payload).reviewId).not.toBe(JSON.parse(ra.payload).reviewId);
    expect(reviewsOf(eventId)).toHaveLength(2);
  });

  test('LCH-150 IDEM-01 ⑥ 403으로 끝난 키는 저장하지 않아, 자격이 생긴 뒤 같은 키로 다시 보내면 201이다', async () => {
    const eventId = seed();
    const me = randomUUID();
    const key = randomUUID();
    const payload = body('자격이 생긴 뒤 같은 키로 보낸 본문입니다.');
    eligibility.set(me, eventId, { eligible: false, reason: 'NOT_PURCHASER' });
    expect((await postReview(eventId, me, payload, { 'idempotency-key': key })).statusCode).toBe(403);
    eligibility.set(me, eventId, { eligible: true, basisOrderId: randomUUID() });
    expect((await postReview(eventId, me, payload, { 'idempotency-key': key })).statusCode).toBe(201);
  });

  test('LCH-150 IDEM-01 ⑦ 보관 24시간이 지난 키는 새 요청으로 처리한다(이미 쓴 회차라 409)', async () => {
    const eventId = seed();
    const me = randomUUID();
    eligibility.set(me, eventId, { eligible: true, basisOrderId: randomUUID() });
    const key = randomUUID();
    const payload = body('하루가 지난 뒤 같은 키로 보낸 본문입니다.');
    expect((await postReview(eventId, me, payload, { 'idempotency-key': key })).statusCode).toBe(201);
    clock.advance(24 * 60 * 60 * 1000);
    const late = await postReview(eventId, me, payload, { 'idempotency-key': key });
    expect(late.statusCode).toBe(409);
    expect(JSON.parse(late.payload).type).toBe(`${PROBLEM}review-already-written`);
  });
});

describe('후기 신고 Idempotency-Key(G-12, CREATE_REVIEW_REPORT)', () => {
  test('LCH-150 IDEM-02 ① 키가 없으면 400 idempotency-key-invalid이고 신고를 남기지 않는다', async () => {
    const eventId = seed();
    const reviewId = await written(eventId, randomUUID());
    const r = await postReport(reviewId, randomUUID(), JSON.stringify({ category: 'SPAM' }), {});
    expect(r.statusCode).toBe(400);
    expect(JSON.parse(r.payload).type).toBe(`${PROBLEM}idempotency-key-invalid`);
    expect([...store.reports.values()].filter((x) => x.targetId === reviewId)).toHaveLength(0);
  });

  test('LCH-150 IDEM-02 ② 같은 키·같은 본문은 같은 reportId 201이고 신고·CS 건 요청·알림은 한 번뿐이다', async () => {
    const eventId = seed();
    const reviewId = await written(eventId, randomUUID());
    const reporter = randomUUID();
    const key = randomUUID();
    const payload = JSON.stringify({ category: 'SPAM' });
    const first = await postReport(reviewId, reporter, payload, { 'idempotency-key': key });
    const again = await postReport(reviewId, reporter, payload, { 'idempotency-key': key });
    expect([first.statusCode, again.statusCode]).toEqual([201, 201]);
    expect(JSON.parse(again.payload)).toEqual(JSON.parse(first.payload));
    expect([...store.reports.values()].filter((x) => x.targetId === reviewId)).toHaveLength(1);
    expect(cases.requests.filter((x) => x.targetId === reviewId)).toHaveLength(1);
    expect(notifier.received.filter((x) => x.targetId === reviewId)).toHaveLength(1);
  });

  test('LCH-150 IDEM-02 ③ 불법 촬영물 신고로 후기가 가려진 뒤 같은 키로 다시 보내도 404가 아니라 처음 201이다', async () => {
    const eventId = seed();
    const reviewId = await written(eventId, randomUUID());
    const reporter = randomUUID();
    const key = randomUUID();
    const payload = JSON.stringify({ category: 'ILLEGAL_FILMING' });
    const first = await postReport(reviewId, reporter, payload, { 'idempotency-key': key });
    expect(first.statusCode).toBe(201);
    expect(store.reviews.get(reviewId)?.status).toBe('HIDDEN');
    const again = await postReport(reviewId, reporter, payload, { 'idempotency-key': key });
    expect(again.statusCode).toBe(201);
    expect(JSON.parse(again.payload)).toEqual(JSON.parse(first.payload));
  });

  test('LCH-150 IDEM-02 ④ 같은 키·다른 본문은 422 idempotency-key-reused다', async () => {
    const eventId = seed();
    const reviewId = await written(eventId, randomUUID());
    const reporter = randomUUID();
    const key = randomUUID();
    expect((await postReport(reviewId, reporter, JSON.stringify({ category: 'SPAM' }), { 'idempotency-key': key })).statusCode).toBe(201);
    const reused = await postReport(reviewId, reporter, JSON.stringify({ category: 'ABUSE' }), { 'idempotency-key': key });
    expect(reused.statusCode).toBe(422);
    expect(JSON.parse(reused.payload).type).toBe(`${PROBLEM}idempotency-key-reused`);
    expect([...store.reports.values()].filter((x) => x.targetId === reviewId).map((x) => x.category)).toEqual(['SPAM']);
  });

  test('LCH-150 IDEM-02 ⑤ 다른 키로 같은 후기를 다시 신고하면 지금처럼 409 already-reported다', async () => {
    const eventId = seed();
    const reviewId = await written(eventId, randomUUID());
    const reporter = randomUUID();
    const payload = JSON.stringify({ category: 'SPAM' });
    expect((await postReport(reviewId, reporter, payload)).statusCode).toBe(201);
    const again = await postReport(reviewId, reporter, payload);
    expect(again.statusCode).toBe(409);
    expect(JSON.parse(again.payload).type).toBe(`${PROBLEM}already-reported`);
  });
});
