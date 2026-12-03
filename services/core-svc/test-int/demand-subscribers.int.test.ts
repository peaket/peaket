// 수요 예측의 구독 수 원천 [PostgreSQL·실제 HTTP](LCH-090 ㉥, ADR-0078 결정 1, ADR-0401 결정 3).
// 정본: '구독 수는 core-svc가 회차별 수만 넘긴다(계정 없음)'. 그 회차의 오픈 알림(kind OPEN) 가운데 ACTIVE인 신청만 센다.
// 운영과 같은 DB 역할(core_ops)로 띄운 서비스에 관제 역할로 GET /v1/ops/events/{eventId}/demand-forecast를 부른다.
// core_ops는 notification_subscription의 event_id·kind·status 칸만 읽을 수 있다(계정 칸은 읽지 못한다).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { type Clock, createDatabase, createService, type Database } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { event, place, production, promoter } from '../src/modules/catalog/adapters/db/schema.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const H = 3_600_000;
const NOW = Date.parse('2026-12-03T03:00:00.000Z');
const clock: Clock = { now: () => NOW, monotonicMs: () => performance.now() };
const identity = new FakeIdentity();
const TENANT = randomUUID();
const PLACE = randomUUID();

let pg: PostgresContainer;
let admin: Database;
let appDb: Database;
let partnerDb: Database;
let opsDb: Database;
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-demand-subscribers-it', max: 4 });
  appDb = await loginFor(admin, pg, 'core_app_login', 'core_app', 2);
  partnerDb = await loginFor(admin, pg, 'core_partner_login', 'core_partner', 2);
  opsDb = await loginFor(admin, pg, 'core_ops_login', 'core_ops', 2);
  await admin.db.insert(promoter).values({ id: TENANT, legalName: '(주)피켓공연' });
  await admin.db.insert(place).values({ id: PLACE, name: '피켓홀', address: '서울 어딘가 1', region: '서울', createdBy: randomUUID() });
  svc = await createService({
    name: 'core-svc-demand-subscribers',
    module: AppModule.register({ database: appDb, notifyDatabase: appDb, partnerDatabase: partnerDb, opsDatabase: opsDb, media: testMedia() }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
}, 240_000);

afterAll(async () => {
  await svc?.close().catch(() => undefined);
  await Promise.allSettled([appDb?.close(), partnerDb?.close(), opsDb?.close(), admin?.close()]);
  pg?.stop();
});

async function seedEvent(): Promise<string> {
  const productionId = randomUUID();
  await admin.db.insert(production).values({ id: productionId, promoterId: TENANT, placeId: PLACE, title: '수요 예측 공연', genre: '콘서트', saleReview: 'SUBMITTED' });
  const eventId = randomUUID();
  await admin.db.insert(event).values({
    id: eventId,
    productionId,
    promoterId: TENANT,
    venueId: null,
    openAt: new Date(NOW + 7 * 24 * H),
    startsAt: new Date(NOW + 30 * 24 * H),
    endsAt: new Date(NOW + 30 * 24 * H + 2 * H),
    perPersonLimit: 4,
    version: 1,
  });
  return eventId;
}

async function subscribe(eventId: string, kind: 'OPEN' | 'CANCELLATION', status: 'ACTIVE' | 'ENDED' = 'ACTIVE'): Promise<void> {
  const at = new Date(NOW - H);
  await admin.pool.query(
    `insert into notification_subscription (id, account_id, event_id, kind, status, end_reason, created_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $7)`,
    [randomUUID(), randomUUID(), eventId, kind, status, status === 'ENDED' ? 'SENT_MAX' : null, at],
  );
}

const forecast = (eventId: string) =>
  svc.http.inject({ method: 'GET', url: `/v1/ops/events/${eventId}/demand-forecast`, headers: identity.ops('viewer') });

describe('LCH-090 ㉥ 수요 예측 구독 수 원천 [PostgreSQL]', () => {
  test('LCH-090 ㉥ ① 그 회차의 ACTIVE 오픈 알림만 세고, 취소표 알림·끝난 신청·다른 회차는 세지 않는다', async () => {
    const target = await seedEvent();
    const other = await seedEvent();
    for (let i = 0; i < 3; i++) await subscribe(target, 'OPEN');
    await subscribe(target, 'CANCELLATION');
    await subscribe(target, 'CANCELLATION', 'ENDED');
    await subscribe(other, 'OPEN');
    const r = await forecast(target);
    expect(r.statusCode, r.payload).toBe(200);
    // 지난 회차 비율 원천(mtr_demand_ratio)은 아직 없어 기본 비율 2.0·3.0을 쓴다
    expect(JSON.parse(r.payload)).toMatchObject({ eventId: target, subscribers: 3, defaultRatioUsed: true, expectedMedian: 6, expectedUpper: 9 });
  });

  test('LCH-090 ㉥ ② 구독이 없는 회차는 0이고, core_ops는 신청의 계정 칸을 읽지 못한다', async () => {
    const target = await seedEvent();
    const r = await forecast(target);
    expect(r.statusCode, r.payload).toBe(200);
    expect(JSON.parse(r.payload)).toMatchObject({ subscribers: 0 });
    await expect(opsDb.pool.query('select account_id from notification_subscription limit 1')).rejects.toThrow(/permission denied/);
  });
});
