// 법정 통보의 적용·철회·결과 조회 내부 경로와 C-T22 같은 내용 차단(F-07-11, LCH-160, POL-024·POL-044, ADR-0066).
// 정본: docs/features/control-tower.md C-T22(508행), docs/design/d5 §7.5(3295행), docs/data.md §2 takedown_action·review_hidden_fingerprint,
// docs/api/openapi.yaml /v1/ops/compliance/notices/{noticeId}/takedown·withdrawal, docs/api/guidelines.md §2~§4.
// 단언 값은 정본에서 온다: 기한 24시간·10시간, 후기 목록 100개, 사유 1~2,000자, 같은 내용 지문은 NFKC·공백·문장부호 제거.
// 실행: pnpm --filter @peaket/core-svc test test/review-notice.http.test.ts (Docker·Kafka 없이 메모리 저장소로 돈다).
import 'reflect-metadata';
import { createService, fakeClock, type FakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository, type Production, type SaleReview } from '../src/modules/catalog/index.js';
import { MemoryFanProfile, MemoryReviewCaseSink, MemoryReviewEligibility, MemoryReviewNotifier, MemoryReviewStore } from '../src/modules/review/index.js';
import { FakeIdentity, fan, NOW_MS, quiet } from './support.js';

const TOKEN = 'f0711-core-internal-5c1d';
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const INTERNAL = { 'x-peaket-internal-token': TOKEN, 'content-type': 'application/json' };

type WithdrawResult = { restored: number; sameContentRestored: number; fingerprintsCleared: number };
/** 저장소 한 번이 실패할 때 유스케이스가 부분 가림·부분 조치를 남기지 않는지 본다(실제 트랜잭션은 Docker 차례의 test-int) */
class FailingReviewStore extends MemoryReviewStore {
  failApply = false;
  failWithdraw = false;
  override async applyNoticeTakedown(input: { reviewIds: readonly string[]; noticeId: string; nowMs: number }): Promise<{ applied: number }> {
    if (this.failApply) {
      this.failApply = false;
      throw new Error('apply failed');
    }
    return super.applyNoticeTakedown(input);
  }
  async withdrawNotice(noticeId: string, nowMs: number): Promise<WithdrawResult> {
    if (this.failWithdraw) {
      this.failWithdraw = false;
      throw new Error('withdraw failed');
    }
    const proto = MemoryReviewStore.prototype as unknown as { withdrawNotice(noticeId: string, nowMs: number): Promise<WithdrawResult> };
    return proto.withdrawNotice.call(this, noticeId, nowMs);
  }
}

let svc: Awaited<ReturnType<typeof createService>>;
let clock: FakeClock;
const repo = new MemoryCatalogRepository();
const store = new FailingReviewStore();
const eligibility = new MemoryReviewEligibility();
const fanProfiles = new MemoryFanProfile();
const notifier = new MemoryReviewNotifier();
const cases = new MemoryReviewCaseSink();
const identity = new FakeIdentity();
const PROMOTER = randomUUID();
const ENDED = new Date('2026-01-01T10:00:00.000Z');
const originalToken = process.env.PEAKET_INTERNAL_TOKEN;

beforeAll(async () => {
  process.env.PEAKET_INTERNAL_TOKEN = TOKEN;
  repo.sellerNames.set(PROMOTER, '(주)피켓공연');
  clock = fakeClock({ now: NOW_MS });
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, catalog: repo, review: { store, eligibility, fanProfile: fanProfiles, notifier, cases } }),
    env: { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: TOKEN },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
  if (originalToken === undefined) delete process.env.PEAKET_INTERNAL_TOKEN;
  else process.env.PEAKET_INTERNAL_TOKEN = originalToken;
});

function seed(o: { title?: string; startsAt?: Date; saleReview?: SaleReview; saleApprovedAt?: Date | null } = {}): { eventId: string; productionId: string } {
  const p: Production = {
    id: randomUUID(),
    promoterId: PROMOTER,
    placeId: randomUUID(),
    title: o.title ?? '겨울 콘서트',
    genre: '콘서트',
    saleReview: o.saleReview ?? 'APPROVED',
    saleApprovedAt: o.saleApprovedAt ?? new Date('2026-11-01T00:00:00Z'),
  };
  repo.productions.set(p.id, p);
  const eventId = randomUUID();
  repo.events.set(eventId, { id: eventId, productionId: p.id, venueId: randomUUID(), openAt: new Date('2026-01-01T00:00:00Z'), startsAt: o.startsAt ?? ENDED, status: 'SCHEDULED' });
  return { eventId, productionId: p.id };
}

const postReview = (eventId: string, account: string, body: Record<string, unknown>) =>
  svc.http.inject({ method: 'POST', url: `/v1/events/${eventId}/reviews`, headers: { ...fan(account), 'content-type': 'application/json', 'idempotency-key': randomUUID() }, payload: JSON.stringify(body) });
const getReviews = (eventId: string, account?: string) => svc.http.inject({ method: 'GET', url: `/v1/events/${eventId}/reviews`, headers: account ? fan(account) : {} });

async function makeReview(eventId: string, account: string, body: string): Promise<string> {
  eligibility.set(account, eventId, { eligible: true, basisOrderId: randomUUID() });
  const r = await postReview(eventId, account, { rating: 5, body });
  expect(r.statusCode).toBe(201);
  return (JSON.parse(r.payload) as { reviewId: string }).reviewId;
}

const notice = (body: Record<string, unknown>, token: string | null = TOKEN) =>
  svc.http.inject({
    method: 'POST',
    url: '/internal/v1/reviews/notice-takedowns',
    headers: { 'content-type': 'application/json', ...(token === null ? {} : { 'x-peaket-internal-token': token }) },
    payload: JSON.stringify(body),
  });
const withdraw = (noticeId: string, body: Record<string, unknown>, token: string | null = TOKEN) =>
  svc.http.inject({
    method: 'POST',
    url: `/internal/v1/reviews/notice-takedowns/${noticeId}/withdrawal`,
    headers: { 'content-type': 'application/json', ...(token === null ? {} : { 'x-peaket-internal-token': token }) },
    payload: JSON.stringify(body),
  });
const noticeReport = (noticeId: string, token: string | null = TOKEN) =>
  svc.http.inject({
    method: 'GET',
    url: `/internal/v1/reviews/notice-takedowns/${noticeId}`,
    headers: token === null ? {} : { 'x-peaket-internal-token': token },
  });

const applyBody = (noticeId: string, reviewIds: readonly string[], receivedAtMs = NOW_MS - HOUR, deadline: 'H24' | 'H10' = 'H24', reason = '신고기관 통보') => ({
  noticeId,
  reviewIds,
  receivedAt: new Date(receivedAtMs).toISOString(),
  deadline,
  reason,
});

const moderation = (reviewId: string, action: string, reason: string) =>
  svc.http.inject({
    method: 'POST',
    url: `/v1/ops/reviews/${reviewId}/moderation`,
    headers: { ...identity.ops('cs_agent'), 'content-type': 'application/json' },
    payload: JSON.stringify({ action, reason }),
  });

describe('법정 통보 내부 경로', () => {
  test('NTC-01 [C-T22] 통보를 접수하면 한 트랜잭션으로 후기를 가리고, 같은 통보를 다시 보내도 조치 기록이 하나다', async () => {
    const { eventId } = seed();
    const a = await makeReview(eventId, randomUUID(), '첫 번째 통보 대상 후기 본문입니다.');
    const b = await makeReview(eventId, randomUUID(), '두 번째 통보 대상 후기 본문입니다.');
    const noticeId = randomUUID();
    const receivedAtMs = NOW_MS - HOUR;
    const first = await notice(applyBody(noticeId, [a, b], receivedAtMs));
    expect(first.statusCode).toBe(200);
    expect(JSON.parse(first.payload)).toMatchObject({
      noticeId,
      applied: 2,
      skipped: 0,
      deadlineAt: new Date(receivedAtMs + DAY).toISOString(),
    });
    expect((await store.takedownsByReview(a)).filter((t) => t.reason === 'NOTICE')).toHaveLength(1);
    expect((await store.takedownsByReview(b)).filter((t) => t.reason === 'NOTICE')).toHaveLength(1);
    expect((JSON.parse((await getReviews(eventId, randomUUID())).payload) as { items: unknown[] }).items).toHaveLength(0);

    const again = await notice(applyBody(noticeId, [a, b], receivedAtMs));
    expect(again.statusCode).toBe(200);
    expect(JSON.parse(again.payload)).toMatchObject({ applied: 0, skipped: 2 });
    expect((await store.takedownsByReview(a)).filter((t) => t.reason === 'NOTICE')).toHaveLength(1);
  });

  // 고시 제2026-53호 제3조: 통보받은 게시물의 작성자가 쓴 글이고 공연명·공연 날짜·출연자 가운데 하나가 같은 글(ADR-0548)
  test('NTC-06 [C-T22] 통보받은 글쓴이의 다른 후기 가운데 공연명이나 날짜가 같은 것만 가리고, 글쓴이 알림과 사람 확인 건을 남긴다', async () => {
    const author = randomUUID();
    const noticed = seed();
    const sameTitle = seed({ startsAt: new Date('2025-11-01T10:00:00Z') });
    const sameDate = seed({ title: '다른 공연 가' });
    const unrelated = seed({ title: '다른 공연 나', startsAt: new Date('2025-10-01T10:00:00Z') });
    const target = await makeReview(noticed.eventId, author, '통보받은 글의 본문입니다. 여덟 글자 넘게.');
    const byTitle = await makeReview(sameTitle.eventId, author, '공연명이 같은 다른 회차 후기입니다.');
    const byDate = await makeReview(sameDate.eventId, author, '날짜가 같은 다른 공연 후기입니다.');
    const other = await makeReview(unrelated.eventId, author, '공연도 날짜도 다른 후기입니다. 그대로.');
    const stranger = await makeReview(noticed.eventId, randomUUID(), '같은 공연에 다른 사람이 쓴 후기입니다.');
    const noticeId = randomUUID();
    const before = cases.requests.length;
    expect(JSON.parse((await notice(applyBody(noticeId, [target]))).payload)).toMatchObject({ applied: 1 });
    for (const id of [byTitle, byDate]) {
      expect((await store.findReview(id))!.status).toBe('HIDDEN');
      expect(await store.takedownsByReview(id)).toMatchObject([{ reason: 'SAME_AUTHOR', noticeId }]);
    }
    for (const id of [other, stranger]) expect((await store.findReview(id))!.status).toBe('VISIBLE');
    expect(cases.requests.slice(before).map((c) => [c.kind, c.targetId, c.category]).sort()).toEqual([['CONTENT_REPORT', byTitle, 'NOTICE_SAME_AUTHOR'], ['CONTENT_REPORT', byDate, 'NOTICE_SAME_AUTHOR']].sort());
    expect(notifier.moderated.filter((m) => [target, byTitle, byDate].includes(m.reviewId)).map((m) => [m.reviewId, m.action]).sort()).toEqual([[target, 'NOTICE_HIDDEN'], [byTitle, 'NOTICE_SAME_AUTHOR'], [byDate, 'NOTICE_SAME_AUTHOR']].sort());
    expect(JSON.parse((await noticeReport(noticeId)).payload)).toMatchObject({ counts: { notice: 1, sameAuthor: 2 } });

    // 사람이 무관하다고 되돌린 후기는 같은 통보로 다시 가리지 않는다
    expect((await moderation(byDate, 'RELEASE', '암표와 관계없는 감상평입니다')).statusCode).toBe(200);
    await notice(applyBody(noticeId, [target]));
    expect((await store.findReview(byDate))!.status).toBe('VISIBLE');

    // 통보가 철회되면 함께 되돌리고 글쓴이에게 알린다
    expect((await withdraw(noticeId, { reason: '통보 철회' })).statusCode).toBe(200);
    expect((await store.findReview(byTitle))!.status).toBe('VISIBLE');
    expect(notifier.moderated.filter((m) => m.action === 'NOTICE_WITHDRAWN').map((m) => m.reviewId)).toEqual(expect.arrayContaining([target, byTitle]));
  });

  test('NTC-07 [C-T22] 통보가 살아 있는 동안 그 글쓴이가 같은 공연에 새로 쓴 후기도 가린다', async () => {
    const author = randomUUID();
    const target = await makeReview(seed({ title: '봄 콘서트' }).eventId, author, '통보받을 글의 본문입니다. 열 글자 이상.');
    const noticeId = randomUUID();
    await notice(applyBody(noticeId, [target]));
    const later = await makeReview(seed({ title: '봄  콘서트', startsAt: new Date('2025-09-01T10:00:00Z') }).eventId, author, '다시 올린 다른 내용의 후기입니다.');
    expect((await store.findReview(later))!.status).toBe('HIDDEN');
    await withdraw(noticeId, { reason: '통보 철회' });
    expect((await store.findReview(later))!.status).toBe('VISIBLE');
  });

  test('NTC-02 [C-T22][ASVS v5.0.0-2.2.3] 같은 내용 지문으로 새 후기를 쓰면 바로 HIDDEN이 되고, 조치 결과서에 SAME_CONTENT로 나온다', async () => {
    const { eventId } = seed();
    const a = await makeReview(eventId, randomUUID(), '정말 좋았습니다! 다음에도 또 보고 싶어요.');
    const noticeId = randomUUID();
    expect((await notice(applyBody(noticeId, [a]))).statusCode).toBe(200);

    const b = await makeReview(eventId, randomUUID(), '정말 좋았습니다 다음에도 또 보고싶어요');
    const hidden = await svc.http.inject({ method: 'GET', url: `/v1/reviews/${b}`, headers: fan(randomUUID()) });
    expect(hidden.statusCode).toBe(404);
    const mine = await svc.http.inject({ method: 'GET', url: `/v1/reviews/${b}`, headers: fan((await store.findReview(b))!.accountId) });
    expect(mine.statusCode).toBe(200);
    expect(JSON.parse(mine.payload)).toMatchObject({ reviewId: b, status: 'HIDDEN' });

    const takedowns = await store.takedownsByReview(b);
    expect(takedowns).toHaveLength(1);
    expect(takedowns[0]).toMatchObject({ reason: 'SAME_CONTENT' });
    expect(takedowns[0]!.contentFingerprint).toBe((await store.takedownsByReview(a)).find((t) => t.reason === 'NOTICE')!.contentFingerprint);
    expect(await store.hasHiddenFingerprint(takedowns[0]!.contentFingerprint)).toBe(true);

    const report = await noticeReport(noticeId);
    expect(report.statusCode).toBe(200);
    expect(JSON.parse(report.payload)).toMatchObject({
      noticeId,
      counts: { notice: 1, sameContent: 1, restored: 0, activeSameContent: 1 },
    });
    expect((JSON.parse(report.payload) as { reviews: { reviewId: string; reason: string }[] }).reviews).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ reviewId: a, reason: 'NOTICE' }),
        expect.objectContaining({ reviewId: b, reason: 'SAME_CONTENT' }),
      ]),
    );
  });

  test('NTC-03 [C-T22] 통보를 철회하면 그 통보로 가린 후기와 같은 내용 자동 숨김 후기를 함께 되살리고 지문을 지운다', async () => {
    const { eventId } = seed();
    const viewer = randomUUID();
    const a = await makeReview(eventId, randomUUID(), '철회 복구 시험용 후기 본문입니다.');
    const noticeId = randomUUID();
    await notice(applyBody(noticeId, [a]));
    const b = await makeReview(eventId, randomUUID(), '철회 복구 시험용 후기 본문입니다!');
    expect((await svc.http.inject({ method: 'GET', url: `/v1/reviews/${b}`, headers: fan(viewer) })).statusCode).toBe(404);

    const out = await withdraw(noticeId, { reason: '통보 철회' });
    expect(out.statusCode).toBe(200);
    expect(JSON.parse(out.payload)).toMatchObject({ noticeId, restored: 2, sameContentRestored: 1, fingerprintsCleared: 1 });

    const list = JSON.parse((await getReviews(eventId, viewer)).payload) as { items: { reviewId: string }[] };
    expect(list.items.map((x) => x.reviewId).sort()).toEqual([a, b].sort());
    expect((await svc.http.inject({ method: 'GET', url: `/v1/reviews/${b}`, headers: fan(viewer) })).statusCode).toBe(200);

    const fingerprint = (await store.takedownsByReview(a)).find((t) => t.reason === 'NOTICE')!.contentFingerprint;
    expect(await store.hasHiddenFingerprint(fingerprint)).toBe(false);
    const c = await makeReview(eventId, randomUUID(), '철회 복구 시험용 후기 본문입니다');
    expect((await svc.http.inject({ method: 'GET', url: `/v1/reviews/${c}`, headers: fan(viewer) })).statusCode).toBe(200);

    const report = JSON.parse((await noticeReport(noticeId)).payload);
    expect(report).toMatchObject({ counts: { notice: 1, sameContent: 1, restored: 2, activeSameContent: 0 } });
    expect((report.reviews as { restoredAt: string | null }[]).every((r) => typeof r.restoredAt === 'string')).toBe(true);
  });

  test('NTC-04 [C-T22] 같은 지문의 다른 통보가 살아 있으면 하나를 철회해도 지문과 같은 내용 차단이 남는다', async () => {
    const { eventId } = seed();
    const body = '같은 내용 차단 유지 시험용 후기 본문입니다.';
    const a = await makeReview(eventId, randomUUID(), body);
    const b = await makeReview(eventId, randomUUID(), body);
    const noticeA = randomUUID();
    const noticeB = randomUUID();
    expect((await notice(applyBody(noticeA, [a]))).statusCode).toBe(200);
    expect((await notice(applyBody(noticeB, [b]))).statusCode).toBe(200);
    const viewer = randomUUID();
    const c = await makeReview(eventId, randomUUID(), `${body}!`);
    expect((await svc.http.inject({ method: 'GET', url: `/v1/reviews/${c}`, headers: fan(viewer) })).statusCode).toBe(404);

    expect((await withdraw(noticeA, { reason: '통보 A 철회' })).statusCode).toBe(200);
    expect((await svc.http.inject({ method: 'GET', url: `/v1/reviews/${a}`, headers: fan(viewer) })).statusCode).toBe(200);
    expect((await svc.http.inject({ method: 'GET', url: `/v1/reviews/${b}`, headers: fan(viewer) })).statusCode).toBe(404);
    expect((await svc.http.inject({ method: 'GET', url: `/v1/reviews/${c}`, headers: fan(viewer) })).statusCode).toBe(404);

    const d = await makeReview(eventId, randomUUID(), `${body}?`);
    expect((await svc.http.inject({ method: 'GET', url: `/v1/reviews/${d}`, headers: fan(viewer) })).statusCode).toBe(404);

    expect((await withdraw(noticeB, { reason: '통보 B 철회' })).statusCode).toBe(200);
    for (const id of [b, c, d]) expect((await svc.http.inject({ method: 'GET', url: `/v1/reviews/${id}`, headers: fan(viewer) })).statusCode).toBe(200);
    const e = await makeReview(eventId, randomUUID(), `${body}.`);
    expect((await svc.http.inject({ method: 'GET', url: `/v1/reviews/${e}`, headers: fan(viewer) })).statusCode).toBe(200);
  });

  test('NTC-05 [C-T22] 철회는 같은 지문의 SAME_CONTENT만 되살리고, 불법 촬영물·임시조치·공시로 가린 후기는 그대로 둔다', async () => {
    const { eventId } = seed();
    const viewer = randomUUID();
    const body = '다른 사유로 가린 후기 철회 시험 본문입니다.';
    const a = await makeReview(eventId, randomUUID(), body);
    const b = await makeReview(eventId, randomUUID(), body);
    const c = await makeReview(eventId, randomUUID(), body);
    const d = await makeReview(eventId, randomUUID(), body);
    const reporter = randomUUID();
    const reported = await svc.http.inject({
      method: 'POST',
      url: `/v1/reviews/${b}/reports`,
      headers: { ...fan(reporter), 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      payload: JSON.stringify({ category: 'ILLEGAL_FILMING' }),
    });
    expect(reported.statusCode).toBe(201);
    for (const reviewId of [c, d]) {
      expect((await svc.http.inject({ method: 'POST', url: `/v1/reviews/${reviewId}/reports`, headers: { ...fan(randomUUID()), 'content-type': 'application/json', 'idempotency-key': randomUUID() }, payload: JSON.stringify({ category: 'SPAM' }) })).statusCode).toBe(201);
    }
    const cs = identity.ops('cs_agent');
    const moderate = (reviewId: string, payload: Record<string, unknown>) => svc.http.inject({ method: 'POST', url: `/v1/ops/reviews/${reviewId}/moderation`, headers: { ...cs, 'content-type': 'application/json' }, payload: JSON.stringify(payload) });
    expect((await moderate(c, { action: 'TEMP_BLOCK', reason: '권리 침해 임시조치', violation: 'RIGHTS', endsAt: new Date(NOW_MS + 7 * DAY).toISOString() })).statusCode).toBe(200);
    expect((await moderate(d, { action: 'BLOCK', reason: '운영정책 위반', violation: 'ABUSE' })).statusCode).toBe(200);
    for (const reviewId of [b, c, d]) expect((await svc.http.inject({ method: 'GET', url: `/v1/reviews/${reviewId}`, headers: fan(viewer) })).statusCode).toBe(404);

    const noticeId = randomUUID();
    await notice(applyBody(noticeId, [a]));
    const out = await withdraw(noticeId, { reason: '통보 철회' });
    expect(out.statusCode).toBe(200);
    expect(JSON.parse(out.payload)).toMatchObject({ restored: 1, sameContentRestored: 0, fingerprintsCleared: 1 });
    expect((await svc.http.inject({ method: 'GET', url: `/v1/reviews/${a}`, headers: fan(viewer) })).statusCode).toBe(200);
    for (const reviewId of [b, c, d]) expect((await svc.http.inject({ method: 'GET', url: `/v1/reviews/${reviewId}`, headers: fan(viewer) })).statusCode).toBe(404);
    expect((await store.takedownsByReview(b)).find((t) => t.reason === 'FILMING_HOLD')?.restoredAtMs).toBeUndefined();
    expect((await store.takedownsByReview(c)).find((t) => t.reason === 'RIGHTS_TEMP')?.restoredAtMs).toBeUndefined();
    expect((await store.takedownsByReview(d)).find((t) => t.reason === 'POLICY')?.restoredAtMs).toBeUndefined();
  });

  test('NTC-06 [C-T22][ASVS v5.0.0-2.3.3] 적용은 없는·지운 후기를 건너뛰고 applied와 skipped를 정확히 센다', async () => {
    const { eventId } = seed();
    const a = await makeReview(eventId, randomUUID(), '살아 있는 후기 적용 시험 본문입니다.');
    const gone = await makeReview(eventId, randomUUID(), '곧 지울 후기 적용 시험 본문입니다.');
    expect((await svc.http.inject({ method: 'DELETE', url: `/v1/reviews/${gone}`, headers: fan((await store.findReview(gone))!.accountId) })).statusCode).toBe(204);
    const noticeId = randomUUID();
    const r = await notice(applyBody(noticeId, [a, gone, randomUUID()]));
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.payload)).toMatchObject({ applied: 1, skipped: 2 });
    const report = JSON.parse((await noticeReport(noticeId)).payload) as { reviews: { reviewId: string }[]; counts: { notice: number } };
    expect(report.counts.notice).toBe(1);
    expect(report.reviews.map((x) => x.reviewId)).toEqual([a]);
  });

  test('NTC-07 [C-T22] 기한은 접수 시각 기준 24시간이고 고시 사항은 10시간이다', async () => {
    const { eventId } = seed();
    const a = await makeReview(eventId, randomUUID(), '고시 통보 기한 시험용 후기 본문입니다.');
    const b = await makeReview(eventId, randomUUID(), '일반 통보 기한 시험용 후기 본문입니다.');
    const receivedAtMs = NOW_MS - 2 * HOUR;
    const ministry = await notice(applyBody(randomUUID(), [a], receivedAtMs, 'H10'));
    expect(JSON.parse(ministry.payload)).toMatchObject({ deadlineAt: new Date(receivedAtMs + 10 * HOUR).toISOString() });
    const general = await notice(applyBody(randomUUID(), [b], receivedAtMs, 'H24'));
    expect(JSON.parse(general.payload)).toMatchObject({ deadlineAt: new Date(receivedAtMs + DAY).toISOString() });
  });

  test('NTC-08 [ASVS v5.0.0-1.3.3] 사유는 NFC 뒤 제어·양방향 제어 문자를 지우고 1~2,000자다', async () => {
    const { eventId } = seed();
    const a = await makeReview(eventId, randomUUID(), '사유 정규화 시험용 후기 본문입니다.');
    const noticeId = randomUUID();
    const controls = await notice(applyBody(noticeId, [a], NOW_MS - HOUR, 'H24', '통\u202e보\u0007 사유'));
    expect(controls.statusCode).toBe(200);
    const long = await notice(applyBody(randomUUID(), [await makeReview(eventId, randomUUID(), '사유 길이 시험용 후기 본문입니다.')], NOW_MS - HOUR, 'H24', '가'.repeat(2_000)));
    expect(long.statusCode).toBe(200);
    const tooLong = await notice(applyBody(randomUUID(), [await makeReview(eventId, randomUUID(), '사유 초과 시험용 후기 본문입니다.')], NOW_MS - HOUR, 'H24', '가'.repeat(2_001)));
    expect([400, 422]).toContain(tooLong.statusCode);
    const empty = await notice(applyBody(randomUUID(), [await makeReview(eventId, randomUUID(), '사유 없음 시험용 후기 본문입니다.')], NOW_MS - HOUR, 'H24', ''));
    expect([400, 422]).toContain(empty.statusCode);
  });

  test('NTC-09 [ASVS v5.0.0-2.3.2] 통보 후기 목록은 100개까지이고 101개·중복은 400이다', async () => {
    const ids = Array.from({ length: 100 }, () => randomUUID());
    const max = await notice(applyBody(randomUUID(), ids));
    expect(max.statusCode).toBe(200);
    expect(JSON.parse(max.payload)).toMatchObject({ applied: 0, skipped: 100 });
    const over = await notice(applyBody(randomUUID(), [...ids, randomUUID()]));
    expect([400, 422]).toContain(over.statusCode);
    const duplicate = await notice(applyBody(randomUUID(), [ids[0]!, ids[0]!]));
    expect([400, 422]).toContain(duplicate.statusCode);
  });

  test('NTC-10 [C-T22] 통보로 가린 후기는 신고 처리(RELEASE)로 풀 수 없고 법정 철회 경로만 푼다', async () => {
    const { eventId } = seed();
    const a = await makeReview(eventId, randomUUID(), '법정 철회 경로 시험용 후기 본문입니다.');
    const noticeId = randomUUID();
    expect((await notice(applyBody(noticeId, [a]))).statusCode).toBe(200);
    const blocked = await moderation(a, 'RELEASE', '이의 인정');
    expect(blocked.statusCode).toBe(409);
    expect(JSON.parse(blocked.payload)).toMatchObject({ type: 'https://peaket.example/problems/review-not-moderation-target' });
    expect((await withdraw(noticeId, { reason: '통보 철회' })).statusCode).toBe(200);
    expect((await svc.http.inject({ method: 'GET', url: `/v1/reviews/${a}`, headers: fan(randomUUID()) })).statusCode).toBe(200);
  });

  test('NTC-11 [C-T22] 조치 결과서는 철회 뒤 복원 시각과 지문을 싣고, 없는 통보는 404다', async () => {
    const { eventId } = seed();
    const a = await makeReview(eventId, randomUUID(), '결과서 시험용 후기 본문입니다.');
    const noticeId = randomUUID();
    await notice(applyBody(noticeId, [a]));
    const before = JSON.parse((await noticeReport(noticeId)).payload) as { reviews: { reviewId: string; reason: string; fingerprint: string; restoredAt: string | null }[]; counts: Record<string, number> };
    expect(Object.keys(before).sort()).toEqual(['counts', 'noticeId', 'reviews']);
    expect(Object.keys(before.reviews[0]!).sort()).toEqual(['fingerprint', 'hiddenAt', 'reason', 'restoredAt', 'reviewId']);
    expect(Object.keys(before.counts).sort()).toEqual(['activeSameContent', 'notice', 'restored', 'sameAuthor', 'sameContent']);
    expect(before.counts).toMatchObject({ notice: 1, sameContent: 0, sameAuthor: 0, restored: 0, activeSameContent: 0 });
    expect(before.reviews[0]).toMatchObject({ reviewId: a, reason: 'NOTICE', restoredAt: null });
    expect(before.reviews[0]!.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(before)).not.toContain('결과서 시험용');
    await withdraw(noticeId, { reason: '통보 철회' });
    const after = JSON.parse((await noticeReport(noticeId)).payload) as { reviews: { restoredAt: string | null }[]; counts: Record<string, number> };
    expect(after.counts).toMatchObject({ notice: 1, restored: 1, activeSameContent: 0 });
    expect(typeof after.reviews[0]!.restoredAt).toBe('string');
    expect((await noticeReport(randomUUID())).statusCode).toBe(404);
  });

  test('NTC-12 [ASVS v5.0.0-2.2.3][ASVS v5.0.0-2.3.3] 내부 경로는 공유 토큰이 없거나 틀리면 401이고 상태를 바꾸지 않는다', async () => {
    const { eventId } = seed();
    const a = await makeReview(eventId, randomUUID(), '내부 토큰 시험용 후기 본문입니다.');
    const noticeId = randomUUID();
    expect((await notice(applyBody(noticeId, [a]), null)).statusCode).toBe(401);
    expect((await notice(applyBody(noticeId, [a]), 'wrong-token')).statusCode).toBe(401);
    expect((await noticeReport(noticeId, null)).statusCode).toBe(401);
    expect((await withdraw(noticeId, { reason: '통보 철회' }, null)).statusCode).toBe(401);
    expect((await store.takedownsByReview(a))).toHaveLength(0);
  });

  test('NTC-13 [ASVS v5.0.0-2.3.3] 적용 저장소가 실패하면 부분 가림·부분 조치 기록·지문이 남지 않는다', async () => {
    const { eventId } = seed();
    const a = await makeReview(eventId, randomUUID(), '적용 실패 되돌림 시험용 후기 본문입니다.');
    const before = (await store.findReview(a))!;
    store.failApply = true;
    const r = await notice(applyBody(randomUUID(), [a]));
    expect([500, 503]).toContain(r.statusCode);
    expect((await store.findReview(a))!.status).toBe('VISIBLE');
    expect(await store.takedownsByReview(a)).toHaveLength(0);
    expect(await store.hasHiddenFingerprint(before.contentFingerprint!)).toBe(false);
  });

  test('NTC-14 [ASVS v5.0.0-2.3.3] 철회 저장소가 실패하면 가림·조치 기록·지문이 그대로 남는다', async () => {
    const { eventId } = seed();
    const a = await makeReview(eventId, randomUUID(), '철회 실패 되돌림 시험용 후기 본문입니다.');
    const noticeId = randomUUID();
    expect((await notice(applyBody(noticeId, [a]))).statusCode).toBe(200);
    const fingerprint = (await store.findReview(a))!.contentFingerprint!;
    store.failWithdraw = true;
    const r = await withdraw(noticeId, { reason: '통보 철회' });
    expect([500, 503]).toContain(r.statusCode);
    expect((await store.findReview(a))!.status).toBe('HIDDEN');
    expect((await store.takedownsByReview(a)).find((t) => t.reason === 'NOTICE')?.restoredAtMs).toBeUndefined();
    expect(await store.hasHiddenFingerprint(fingerprint)).toBe(true);
  });
});
