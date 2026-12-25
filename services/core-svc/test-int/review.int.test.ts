// review 실제 PostgreSQL 통합 시험(BUILD_ORDER BAT-585, LCH-150·LCH-160).
// 0013_review.sql 적용, 후기 한 회차 하나·신고 한도·같은 내용 지문·조치 트랜잭션·동시 신고를 실제 DB에서 본다.
// W7-audit COV2-06 ⑭(보충): 서비스는 운영과 같은 DB 역할(core_app 로그인)로 띄운다. 마이그레이션·시험 자료 넣기·확인은 관리자(슈퍼유저) 연결로 한다.
// 전에는 서비스를 슈퍼유저로 띄워 core_app에 후기 표 쓰기 권한이 없는 것(0004·0013)이 드러나지 않았다(docs/data.md §2 '후기 표의 DB 권한').
import 'reflect-metadata';
import { createDatabase, createService, ensureOutboxPartitions, systemClock, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { artist, event, place, production, productionArtist, promoter } from '../src/modules/catalog/adapters/db/schema.js';
import {
  MemoryFanProfile,
  MemoryReviewCaseSink,
  MemoryReviewEligibility,
  MemoryReviewNotifier,
  Reviews,
} from '../src/modules/review/index.js';
import { FakeIdentity, fan, quiet, testMedia } from '../test/support.js';
import { startPostgres, type PostgresContainer } from './postgres.js';
import { loginFor } from './roles.js';

let pg: PostgresContainer;
/** 슈퍼유저(마이그레이션·시험 자료·확인) */
let admin: Database;
/** 서비스가 쓰는 운영 역할 core_app 로그인 */
let database: Database;
let svc: Awaited<ReturnType<typeof createService>>;
let reviews: Reviews;
const identity = new FakeIdentity();
const eligibility = new MemoryReviewEligibility();
const fanProfiles = new MemoryFanProfile();
const notifier = new MemoryReviewNotifier();
const cases = new MemoryReviewCaseSink();
const ACTOR = randomUUID();

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-review-int-admin', max: 4 });
  await ensureOutboxPartitions(admin, systemClock);
  database = await loginFor(admin, pg, 'core_app_review_int', 'core_app', 8);
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({
      database,
      notifyDatabase: database,
      // 후기 경로는 파트너 연결을 쓰지 않는다
      partnerDatabase: admin,
      media: testMedia(),
      review: { eligibility, fanProfile: fanProfiles, notifier, cases },
    }),
    env: { PEAKET_ENV: 'ci' },
    logDestination: quiet(),
    adminAuthz: identity,
  });
  reviews = svc.app.get(Reviews);
});
afterAll(async () => {
  await svc?.close();
  await database?.close();
  await admin?.close();
  pg?.stop();
});

async function seed(): Promise<{ productionId: string; eventId: string }> {
  const promoterId = randomUUID();
  const placeId = randomUUID();
  const productionId = randomUUID();
  const eventId = randomUUID();
  await admin.db.insert(promoter).values({ id: promoterId, legalName: '(주)피켓공연' });
  await admin.db.insert(place).values({ id: placeId, name: '피켓홀', address: '서울 어딘가 1', region: '서울', createdBy: ACTOR });
  await admin.db.insert(production).values({ id: productionId, promoterId, placeId, title: '겨울 콘서트', genre: '콘서트', saleReview: 'APPROVED', saleApprovedAt: new Date('2026-11-01T00:00:00Z') });
  await admin.db.insert(event).values({ id: eventId, productionId, promoterId, venueId: null, openAt: new Date('2026-01-01T00:00:00Z'), startsAt: new Date('2026-01-01T10:00:00Z'), endsAt: new Date('2026-01-01T12:30:00Z') });
  return { productionId, eventId };
}

const postReview = (eventId: string, account: string, body: Record<string, unknown>) => svc.http.inject({ method: 'POST', url: `/v1/events/${eventId}/reviews`, headers: { ...fan(account), 'content-type': 'application/json', 'idempotency-key': randomUUID() }, payload: JSON.stringify(body) });
const report = (reviewId: string, account: string) => svc.http.inject({ method: 'POST', url: `/v1/reviews/${reviewId}/reports`, headers: { ...fan(account), 'content-type': 'application/json', 'idempotency-key': randomUUID() }, payload: JSON.stringify({ category: 'SPAM' }) });

describe('review PostgreSQL [BAT-585]', () => {
  test('0013_review.sql이 네 표와 부분 유일 인덱스를 만든다', async () => {
    const tables = await admin.pool.query("select table_name from information_schema.tables where table_schema = 'public' and table_name in ('review','content_report','takedown_action','review_hidden_fingerprint') order by table_name");
    expect(tables.rows.map((r) => r.table_name)).toEqual(['content_report', 'review', 'review_hidden_fingerprint', 'takedown_action']);
    const idx = await admin.pool.query("select indexname, indexdef from pg_indexes where schemaname = 'public' and tablename = 'review' and indexname = 'review_event_account_uq'");
    expect(idx.rows[0].indexdef).toContain("status");
  });

  test('COV2-06 ⑭ 같은 계정이 같은 회차에 동시에 두 번 쓰면 하나만 저장되고 다른 하나는 409다', async () => {
    const { eventId } = await seed();
    const me = randomUUID();
    eligibility.set(me, eventId, { eligible: true, basisOrderId: randomUUID() });
    const body = { rating: 5, body: '동시에 두 번 써도 한 번만 저장되는 후기 본문입니다.' };
    const results = await Promise.all([postReview(eventId, me, body), postReview(eventId, me, body)]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    const rows = await admin.pool.query('select count(*)::int as n from review where event_id = $1 and account_id = $2', [eventId, me]);
    expect(rows.rows[0].n).toBe(1);
  });

  test('COV2-06 ⑭ 신고는 한 계정 하루 10건까지이고 11번째는 429다', async () => {
    const { eventId } = await seed();
    const reporter = randomUUID();
    const reviewIds: string[] = [];
    for (let i = 0; i < 11; i += 1) {
      const author = randomUUID();
      eligibility.set(author, eventId, { eligible: true, basisOrderId: randomUUID() });
      const r = await postReview(eventId, author, { rating: 5, body: `신고 한도 시험용 후기 본문 ${i}번입니다.` });
      expect(r.statusCode).toBe(201);
      reviewIds.push(JSON.parse(r.payload).reviewId);
    }
    for (let i = 0; i < 10; i += 1) expect((await report(reviewIds[i]!, reporter)).statusCode).toBe(201);
    const limited = await report(reviewIds[10]!, reporter);
    expect(limited.statusCode).toBe(429);
    expect(JSON.parse(limited.payload).type).toBe('https://peaket.example/problems/report-limited');
  });

  test('COV2-06 ⑭ 같은 신고를 동시에 보내면 하나만 저장되고 다른 하나는 409다', async () => {
    const { eventId } = await seed();
    const author = randomUUID();
    const reporter = randomUUID();
    eligibility.set(author, eventId, { eligible: true, basisOrderId: randomUUID() });
    const created = JSON.parse((await postReview(eventId, author, { rating: 5, body: '동시 신고 시험용 후기 본문입니다.' })).payload);
    const results = await Promise.all([report(created.reviewId, reporter), report(created.reviewId, reporter)]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    const rows = await admin.pool.query('select count(*)::int as n from content_report where target_id = $1 and reporter_account_id = $2', [created.reviewId, reporter]);
    expect(rows.rows[0].n).toBe(1);
  });

  test('COV2-06 ⑭ 통보로 가린 같은 내용 지문은 새 후기를 바로 HIDDEN으로 만들고, 조치와 신고 처리는 한 트랜잭션으로 남는다', async () => {
    const { eventId } = await seed();
    const first = randomUUID();
    const second = randomUUID();
    eligibility.set(first, eventId, { eligible: true, basisOrderId: randomUUID() });
    eligibility.set(second, eventId, { eligible: true, basisOrderId: randomUUID() });
    const body = '정말 좋았습니다! 다음에도 또 보고 싶어요.';
    const created = JSON.parse((await postReview(eventId, first, { rating: 5, body })).payload);
    const noticeId = randomUUID();
    await reviews.applyNoticeTakedown({ reviewIds: [created.reviewId], noticeId, receivedAtMs: Date.now(), kind: 'GENERAL', reason: '신고기관 통보' });
    const same = await postReview(eventId, second, { rating: 4, body: '정말 좋았습니다 다음에도 또 보고싶어요' });
    expect(JSON.parse(same.payload).status).toBe('HIDDEN');
    const fp = await admin.pool.query('select count(*)::int as n from review_hidden_fingerprint');
    expect(fp.rows[0].n).toBe(1);

    const reporter = randomUUID();
    const author = randomUUID();
    eligibility.set(author, eventId, { eligible: true, basisOrderId: randomUUID() });
    const targetReview = JSON.parse((await postReview(eventId, author, { rating: 5, body: '조치 트랜잭션 시험용 후기 본문입니다.' })).payload);
    await report(targetReview.reviewId, reporter);
    const cs = identity.ops('cs_agent');
    const moderated = await svc.http.inject({ method: 'POST', url: `/v1/ops/reviews/${targetReview.reviewId}/moderation`, headers: { ...cs, 'content-type': 'application/json' }, payload: JSON.stringify({ action: 'BLOCK', reason: '운영정책 위반', violation: 'SPAM' }) });
    expect(moderated.statusCode).toBe(200);
    const rows = await admin.pool.query("select r.status, r.notice, c.status as report_status, c.outcome from review r join content_report c on c.target_id = r.id where r.id = $1", [targetReview.reviewId]);
    expect(rows.rows[0]).toMatchObject({ status: 'HIDDEN', notice: 'POLICY', report_status: 'RESOLVED', outcome: 'BLOCKED' });
  });

  test('C-T22 NTC-INT ① core_app 로그인으로 같은 글쓴이의 다른 후기를 출연자로 찾아 가리고, 되돌린 것은 다시 가리지 않으며, 철회하면 함께 되돌린다(0100, ADR-0548)', async () => {
    const author = randomUUID();
    const singer = randomUUID();
    await admin.db.insert(artist).values({ id: singer, name: '루멘', createdBy: ACTOR });
    // 공연명과 날짜를 모두 다르게 두어 출연자로만 이어지게 한다
    const show = async (day: number, performers: string[]) => {
      const s = await seed();
      await admin.pool.query('update production set title = $2 where id = $1', [s.productionId, `공연 ${s.productionId}`]);
      await admin.pool.query('update event set starts_at = $2, ends_at = $3 where id = $1', [s.eventId, `2026-03-${day}T10:00:00Z`, `2026-03-${day}T12:00:00Z`]);
      for (const p of performers) await admin.db.insert(productionArtist).values({ productionId: s.productionId, artistId: p, sortOrder: 0 });
      eligibility.set(author, s.eventId, { eligible: true, basisOrderId: randomUUID() });
      return JSON.parse((await postReview(s.eventId, author, { rating: 5, body: `출연자 대조 시험 후기 ${s.eventId}` })).payload).reviewId as string;
    };
    const target = await show(10, [singer]);
    const same = await show(12, [singer]);
    const released = await show(14, [singer]);
    const other = await show(16, []);
    const noticeId = randomUUID();
    const apply = () => reviews.applyNoticeTakedown({ reviewIds: [target], noticeId, receivedAtMs: Date.now(), kind: 'GENERAL', reason: '신고기관 통보' });
    const statusOf = async (id: string) => (await admin.pool.query('select status from review where id = $1', [id])).rows[0].status;
    await apply();
    expect(await Promise.all([target, same, released, other].map(statusOf))).toEqual(['HIDDEN', 'HIDDEN', 'HIDDEN', 'VISIBLE']);
    const rows = await admin.pool.query('select reason, notice_id::text as notice_id from takedown_action where review_id = $1', [same]);
    expect(rows.rows).toEqual([{ reason: 'SAME_AUTHOR', notice_id: noticeId }]);
    // U-15 ⑩: 글쓴이는 core_app 로그인의 실제 조회로 가려진 글 셋과 까닭을 나눠 받는다(ADR-0591)
    const hidden = async (query: string) => JSON.parse((await svc.http.inject({ method: 'GET', url: `/v1/reviews?status=HIDDEN${query}`, headers: fan(author) })).payload);
    const one = await hidden('&limit=2');
    const two = await hidden(`&limit=2&cursor=${encodeURIComponent(one.nextCursor)}`);
    expect([one.items.length, two.items.length, two.nextCursor]).toEqual([2, 1, null]);
    expect(Object.fromEntries([...one.items, ...two.items].map((x: { reviewId: string; hiddenReason: string }) => [x.reviewId, x.hiddenReason]))).toEqual({ [target]: 'NOTICE', [same]: 'SAME_AUTHOR', [released]: 'SAME_AUTHOR' });
    expect(one.items[0].productionTitle).toMatch(/^공연 /);

    await reviews.moderate(released, { action: 'RELEASE', reason: '암표와 관계없음' });
    await apply();
    expect(await statusOf(released)).toBe('VISIBLE');
    await reviews.withdrawNotice(noticeId, '통보 철회');
    expect(await Promise.all([target, same, released].map(statusOf))).toEqual(['VISIBLE', 'VISIBLE', 'VISIBLE']);
  });

  // LCH-150 G-12(ADR-0402 결정 4): core_app 로그인으로 0072의 작업 CHECK·행 보안 정책과 IdempotencyStore 트랜잭션을 실제 DB에서 본다
  const withKey = (method: 'POST', url: string, account: string, payload: string, key: string) =>
    svc.http.inject({ method, url, headers: { ...fan(account), 'content-type': 'application/json', 'idempotency-key': key }, payload });

  test('LCH-150 IDEM-INT ① 같은 키·같은 본문은 같은 201을 돌려주고 기록은 한 행이며, 같은 키·다른 본문은 422다(후기·신고)', async () => {
    const { eventId } = await seed();
    const me = randomUUID();
    eligibility.set(me, eventId, { eligible: true, basisOrderId: randomUUID() });
    const key = randomUUID();
    const payload = JSON.stringify({ rating: 5, body: '실제 DB에서 같은 키로 두 번 보낸 후기입니다.' });
    const first = await withKey('POST', `/v1/events/${eventId}/reviews`, me, payload, key);
    const again = await withKey('POST', `/v1/events/${eventId}/reviews`, me, payload, key);
    expect([first.statusCode, again.statusCode]).toEqual([201, 201]);
    expect(JSON.parse(again.payload)).toEqual(JSON.parse(first.payload));
    const reviewId = (JSON.parse(first.payload) as { reviewId: string }).reviewId;
    const reused = await withKey('POST', `/v1/events/${eventId}/reviews`, me, JSON.stringify({ rating: 1, body: '같은 키에 다른 본문을 보낸 후기입니다.' }), key);
    expect(reused.statusCode).toBe(422);
    expect(JSON.parse(reused.payload).type).toBe('https://peaket.example/problems/idempotency-key-reused');

    const reporter = randomUUID();
    const reportKey = randomUUID();
    const r1 = await withKey('POST', `/v1/reviews/${reviewId}/reports`, reporter, JSON.stringify({ category: 'ILLEGAL_FILMING' }), reportKey);
    const r2 = await withKey('POST', `/v1/reviews/${reviewId}/reports`, reporter, JSON.stringify({ category: 'ILLEGAL_FILMING' }), reportKey);
    expect([r1.statusCode, r2.statusCode]).toEqual([201, 201]);
    expect(JSON.parse(r2.payload)).toEqual(JSON.parse(r1.payload));
    expect(cases.requests.filter((c) => c.targetId === reviewId)).toHaveLength(1);

    const records = await admin.pool.query('select operation, result_ref from idempotency_record where idempotency_key = any($1::uuid[]) order by operation', [[key, reportKey]]);
    expect(records.rows).toEqual([
      { operation: 'CREATE_REVIEW', result_ref: reviewId },
      { operation: 'CREATE_REVIEW_REPORT', result_ref: (JSON.parse(r1.payload) as { reportId: string }).reportId },
    ]);
    const reports = await admin.pool.query('select count(*)::int as n from content_report where target_id = $1', [reviewId]);
    expect(reports.rows[0].n).toBe(1);
  });

  test('LCH-150 IDEM-INT ② 같은 키로 동시에 두 번 쓰면 후기는 하나이고 둘 다 같은 reviewId의 201이다', async () => {
    const { eventId } = await seed();
    const me = randomUUID();
    eligibility.set(me, eventId, { eligible: true, basisOrderId: randomUUID() });
    const key = randomUUID();
    const payload = JSON.stringify({ rating: 4, body: '같은 키로 동시에 두 번 보낸 후기입니다.' });
    const results = await Promise.all([withKey('POST', `/v1/events/${eventId}/reviews`, me, payload, key), withKey('POST', `/v1/events/${eventId}/reviews`, me, payload, key)]);
    expect(results.map((r) => r.statusCode)).toEqual([201, 201]);
    expect(new Set(results.map((r) => (JSON.parse(r.payload) as { reviewId: string }).reviewId)).size).toBe(1);
    const rows = await admin.pool.query('select count(*)::int as n from review where event_id = $1 and account_id = $2', [eventId, me]);
    expect(rows.rows[0].n).toBe(1);
  });
});
