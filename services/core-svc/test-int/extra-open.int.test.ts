// 추가 오픈을 실제 PostgreSQL 권한(core_partner·core_ops·core_app·core_maintenance)과 Valkey로 돈다(ADR-0707, XO-T11, 0187).
// 규칙과 응답은 test/extra-open.http.test.ts가 메모리로 본다. 여기서는 칸 권한과 행 보안, 겹친 등록과 취소, 대기열에 닿지 못한 때, 겹친 판의 차례를 본다.
import 'reflect-metadata';
import { createDatabase, createHotRedis, createService, type Database, ensureMonthlyPartitions, fakeClock, type HotRedis, systemClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { CompositeSaleConfigStore, DrizzleExtraOpenAuditStore, DrizzleSaleConfigReader, DrizzleSaleConfigStore, QueueSaleConfigStore, saleConfigKey } from '../src/modules/catalog/index.js';
import { SCALE_CHANGE_REAUTH, type ScaleChangeReauth } from '../src/modules/catalog/domain/scale-change-reauth.js';
import {
  BroadcastJobGuard,
  BroadcastPlanner,
  BroadcastSender,
  DrizzleBroadcastEvents,
  DrizzleBroadcastStore,
  DrizzleFanNotifyStore,
  FakeMailTransport,
  FakePushTransport,
  FanNotificationWorker,
  MemoryRecipientDirectory,
} from '../src/modules/notify/index.js';
import { OPTOUT_KEY, vapidKeys } from '../test/fan-notify-support.js';
import { publishLayoutRow } from '../test/published-layout.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { startValkey, type ValkeyContainer } from '../../queue-svc/test-int/valkey.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const MIN = 60_000;
const DAY = 86_400_000;
/** 사흘 뒤 정오(KST). 정비 창(수요일 새벽) 밖의 5분 눈금이다 */
const EXTRA = (() => {
  const noon = new Date(Date.now() + 3 * DAY);
  noon.setUTCHours(3, 0, 0, 0);
  return noon.getTime();
})();
/** 회차마다 다른 공연이라, 오픈 간격에 걸리지 않게 시각을 띄워 쓴다. 하루를 넘겨 정비 창에 들지 않게 30분씩이다 */
let slot = 0;
const nextSlot = () => EXTRA + slot++ * 30 * MIN;
const identity = new FakeIdentity();
const TENANT = randomUUID();
const PLACE = randomUUID();

let pg: PostgresContainer;
let valkey: ValkeyContainer;
let redis: HotRedis;
let admin: Database;
let app: Database;
let ops: Database;
let partner: Database;
let maintenance: Database;
let notify: Database;
let svc: Awaited<ReturnType<typeof createService>>;
let isQueueDown = false;

beforeAll(async () => {
  [pg, valkey] = await Promise.all([startPostgres(), startValkey()]);
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-extra-open-it', max: 2 });
  app = await loginFor(admin, pg, 'xo_core_app', 'core_app', 2);
  partner = await loginFor(admin, pg, 'xo_core_partner', 'core_partner', 8);
  ops = await loginFor(admin, pg, 'xo_core_ops', 'core_ops', 8);
  notify = await loginFor(admin, pg, 'xo_core_notify', 'core_notify', 4);
  maintenance = await loginFor(admin, pg, 'xo_core_maintenance', 'core_maintenance', 1);
  redis = await createHotRedis({ url: valkey.url });
  await ensureMonthlyPartitions(admin, systemClock, { table: 'notification_delivery', key: 'timestamptz' });
  await admin.pool.query("insert into promoter (id, legal_name) values ($1, '(주)피켓공연')", [TENANT]);
  await admin.pool.query("insert into place (id, name, address, region, created_by) values ($1, '피켓홀', '서울 어딘가 1', '서울', $1)", [PLACE]);
  const queue = new QueueSaleConfigStore(redis);
  const flaky = Object.assign(Object.create(queue) as QueueSaleConfigStore, {
    put: async (...args: Parameters<QueueSaleConfigStore['put']>) => {
      if (isQueueDown) throw new Error('대기열 Redis에 닿지 못했다');
      return queue.put(...args);
    },
  });
  svc = await createService({
    name: 'core-svc-extra-open',
    module: AppModule.register({
      database: app,
      notifyDatabase: app,
      partnerDatabase: partner,
      opsDatabase: ops,
      media: testMedia(),
      saleConfigStore: new CompositeSaleConfigStore(new DrizzleSaleConfigStore(ops), flaky),
    }),
    env: { PEAKET_ENV: 'ci' },
    clock: systemClock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  // 재인증 토큰의 검증은 scale-change-reauth.test.ts가 본다
  svc.app.get<ScaleChangeReauth>(SCALE_CHANGE_REAUTH).verify = async () => true;
}, 200_000);
afterAll(async () => {
  await svc?.close();
  await Promise.allSettled([redis?.close(), app?.close(), partner?.close(), ops?.close(), maintenance?.close(), notify?.close()]);
  await admin?.close();
  pg?.stop();
  valkey?.stop();
});

const post = (url: string, headers: Record<string, string>, body?: unknown) =>
  svc.http.inject({ method: 'POST', url, headers: { ...headers, 'x-reauth-token': 'ok', ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });

/** 판매 승인을 마쳐 대기열에 사본이 있고, 방금 처음 오픈이 지난 회차 */
async function openedEvent(): Promise<string> {
  const [productionId, eventId] = [randomUUID(), randomUUID()];
  await admin.pool.query("insert into production (id, promoter_id, place_id, title, genre, sale_review, sale_submitted_at) values ($1, $2, $3, '겨울 콘서트', '콘서트', 'SUBMITTED', now())", [productionId, TENANT, PLACE]);
  await publishLayoutRow(admin, productionId);
  const starts = new Date(EXTRA + 30 * DAY);
  await admin.pool.query('insert into event (id, production_id, promoter_id, venue_id, open_at, starts_at, ends_at) select $1, $2, $3, id, $4, $5, $6 from venue where promoter_id = $3 order by id desc limit 1', [eventId, productionId, TENANT, new Date(nextSlot() - DAY), starts, new Date(starts.getTime() + 120 * MIN)]);
  const approved = await post(`/v1/ops/sale-reviews/${productionId}/approvals`, identity.ops('operator'), { scales: [{ eventId, scale: 'SMALL' }] });
  expect(approved.statusCode, approved.payload).toBe(200);
  await admin.pool.query("update event set open_at = now() - interval '1 hour' where id = $1", [eventId]);
  return eventId;
}
const partnerAdmin = identity.partner(TENANT);
const register = (eventId: string, at: number) => post(`/v1/partner/events/${eventId}/extra-opens`, partnerAdmin, { opensAt: new Date(at).toISOString() });
const cancel = (eventId: string) => post(`/v1/partner/events/${eventId}/extra-open-cancellations`, partnerAdmin);
const cancelByOps = (eventId: string) => post(`/v1/ops/events/${eventId}/extra-open-cancellations`, identity.ops('commander'), { reason: '결제사 점검' });
/** 대기열과 core DB 사본이 지닌 추가 오픈 시각과 판 */
async function copies(eventId: string) {
  const key = saleConfigKey(eventId);
  const [at, holdFrom, rev] = ((await redis.command(['HMGET', key, 'extraOpenAtMs', 'extraOpenHoldFromMs', 'rev'], { key })) as unknown[]).map((v) => Number(String(v)));
  const [row] = (await admin.pool.query('select c.rev, c.payload from event_sale_config c where c.event_id = $1', [eventId])).rows;
  return { queue: { at, holdFrom, rev }, db: { at: (row.payload.extraOpenAtMs as number | undefined) ?? 0, rev: Number(row.rev) } };
}
const scheduled = async (eventId: string) => (await admin.pool.query("select opens_at from event_extra_open where event_id = $1 and status = 'SCHEDULED'", [eventId])).rows.map((r) => (r.opens_at as Date).getTime());

describe('추가 오픈(PostgreSQL·Valkey)', () => {
  test('XO-T11 ① 대기열에 닿지 못하면 503이고 옛 값이 남는다. 다시 누르면 닿고, 취소하면 0으로 바뀐다', async () => {
    const eventId = await openedEvent();
    const at = nextSlot();
    const before = await copies(eventId);
    isQueueDown = true;
    const failed = await register(eventId, at);
    expect(failed.statusCode, failed.payload).toBe(503);
    expect((await copies(eventId)).queue).toEqual(before.queue);
    isQueueDown = false;
    const done = await register(eventId, at);
    expect(done.statusCode, done.payload).toBe(200);
    const after = await copies(eventId);
    expect(after.queue).toMatchObject({ at, holdFrom: at - 45 * MIN });
    expect(after.queue.rev).toBeGreaterThan(before.queue.rev);
    expect(after.db).toEqual({ at, rev: after.queue.rev });

    isQueueDown = true;
    expect((await cancelByOps(eventId)).statusCode).toBe(503);
    expect((await copies(eventId)).queue.at).toBe(at);
    isQueueDown = false;
    const cancelled = await cancelByOps(eventId);
    expect(cancelled.statusCode, cancelled.payload).toBe(200);
    expect((await copies(eventId)).queue).toMatchObject({ at: 0, holdFrom: 0 });
    expect(await scheduled(eventId)).toEqual([]);
    const inbox = (await admin.pool.query("select count(*)::int as n from partner_inbox where promoter_id = $1 and kind = 'EXTRA_OPEN_CANCELLED'", [TENANT])).rows;
    expect(inbox).toEqual([{ n: 1 }]);
  });

  test('XO-T11 ② 같은 회차에 다른 시각 둘과 취소를 함께 보내도 예정은 하나 이하이고, 대기열과 core DB 사본이 그 결과와 같다', async () => {
    const eventId = await openedEvent();
    const [a, b] = [nextSlot(), nextSlot()];
    for (let round = 0; round < 6; round += 1) {
      const answers = await Promise.all([register(eventId, a), register(eventId, b), cancel(eventId), cancelByOps(eventId)]);
      for (const r of answers) expect([200, 409], r.payload).toContain(r.statusCode);
      const left = await scheduled(eventId);
      expect(left.length).toBeLessThanOrEqual(1);
      const c = await copies(eventId);
      expect([c.queue.at, c.db.at], `${round}번째`).toEqual([left[0] ?? 0, left[0] ?? 0]);
      expect(c.db.rev).toBe(c.queue.rev);
    }
    const [{ n }] = (await admin.pool.query('select count(*)::int as n from event_extra_open_change where event_id = $1', [eventId])).rows;
    const rows = (await admin.pool.query("select count(*)::int as n, count(*) filter (where status = 'CANCELLED')::int as cancelled from event_extra_open where event_id = $1", [eventId])).rows[0];
    // 등록마다 한 줄, 취소마다 한 줄이다. 진 요청은 기록을 남기지 않는다
    expect(n).toBe(rows.n + rows.cancelled);
  }, 120_000);

  test('XO-T11 ③ 두 공연이 같은 시각을 함께 고르면 하나만 된다', async () => {
    const [x, y] = [await openedEvent(), await openedEvent()];
    const at = nextSlot();
    const answers = await Promise.all([register(x, at), register(y, at)]);
    expect(answers.map((r) => r.statusCode).sort(), answers.map((r) => r.payload).join('\n')).toEqual([200, 409]);
  });

  test('XO-T11 ④ 다른 판매자는 행 보안으로 보지 못하고, 공개 쪽 역할은 시각과 상태만 본다. 적은 까닭과 사람은 고치지 못한다', async () => {
    const eventId = await openedEvent();
    const at = nextSlot();
    expect((await register(eventId, at)).statusCode).toBe(200);
    const mine = (tenantId: string) => partner.transaction(async (tx) => (await tx.execute(`select 1 from event_extra_open where event_id = '${eventId}'`)).rows.length, { tenantId });
    expect(await mine(TENANT)).toBe(1);
    expect(await mine(randomUUID())).toBe(0);
    await expect(partner.pool.query('select 1 from event_extra_open_change')).rejects.toMatchObject({ code: '42501' });
    await expect(app.pool.query('select created_by from event_extra_open')).rejects.toMatchObject({ code: '42501' });
    await expect(app.pool.query('select 1 from event_extra_open_change')).rejects.toMatchObject({ code: '42501' });
    await expect(ops.pool.query("update event_extra_open_change set reason = '바꿈'")).rejects.toMatchObject({ code: '42501' });
    await expect(ops.pool.query('update event_extra_open set opens_at = now()')).rejects.toMatchObject({ code: '42501' });

    // 공연 상세, 알림 계획, 온세일 일정(팬 쪽과 정비 역할)이 저마다의 연결로 읽는다
    const summary = (await svc.http.inject({ method: 'GET', url: `/v1/events/${eventId}` })).json();
    expect(summary).toMatchObject({ extraOpenAt: new Date(at).toISOString() });
    const planned = await new DrizzleBroadcastEvents(app).listExtraOpening(new Date(at - MIN), new Date(at));
    expect(planned.map((e) => [e.eventId, e.extraOpenAt?.getTime()])).toEqual([[eventId, at]]);
    for (const db of [app, maintenance]) {
      const opens = await new DrizzleSaleConfigReader(db).listOnsaleOpens(new Date(at), new Date(at + 1), 10);
      expect(opens).toEqual([{ eventId, opensAtMs: at, scale: 'SMALL', extra: true }]);
    }
    const listed = (await svc.http.inject({ method: 'GET', url: `/v1/ops/events?q=${eventId}`, headers: identity.ops('viewer') })).json();
    expect(listed.items).toEqual([expect.objectContaining({ eventId, extraOpenAt: new Date(at).toISOString() })]);
    const review = (await svc.http.inject({ method: 'GET', url: `/v1/ops/sale-reviews/${listed.items[0].productionId}`, headers: identity.ops('operator') })).json();
    expect(review.events).toEqual([expect.objectContaining({ eventId, extraOpenAt: new Date(at).toISOString() })]);

    const audits = new DrizzleExtraOpenAuditStore(ops);
    const row = (await audits.unsent(50)).find((r) => r.eventId === eventId)!;
    expect(row).toMatchObject({ change: 'SCHEDULED', opensAt: new Date(at), changedByRole: 'partner_admin', reason: null });
    await audits.markSent(row.id, new Date());
    expect((await audits.unsent(50)).map((r) => r.id)).not.toContain(row.id);
    for (const phase of ['EXTRA_OPEN_EMAIL', 'EXTRA_OPEN_PUSH']) {
      await admin.pool.query("insert into notification_broadcast (id, event_id, phase, version, window_start, window_end, expires_at, created_at) values (gen_random_uuid(), $1, $2, 'v', now(), now(), now(), now())", [eventId, phase]);
    }
  });

  test('XO-T3 ③ 관제가 취소하면 그 판매자의 알림함에만 까닭이 뜨고, 다시 눌러도 한 줄이다', async () => {
    const eventId = await openedEvent();
    const at = nextSlot();
    expect((await register(eventId, at)).statusCode).toBe(200);
    for (let i = 0; i < 2; i++) expect((await cancelByOps(eventId)).statusCode).toBe(200);
    const inboxOf = async (who: Record<string, string>) => {
      const r = await svc.http.inject({ method: 'GET', url: '/v1/partner/notifications', headers: who });
      expect(r.statusCode, r.payload).toBe(200);
      return (r.json().items as { kind: string; vars: Record<string, unknown> }[]).filter((x) => x.vars.eventId === eventId);
    };
    expect(await inboxOf(partnerAdmin)).toEqual([expect.objectContaining({ kind: 'EXTRA_OPEN_CANCELLED', vars: expect.objectContaining({ productionTitle: '겨울 콘서트', openAt: new Date(at).toISOString(), reason: '결제사 점검' }) })]);
    expect(await inboxOf(identity.partner(randomUUID()))).toEqual([]);
  });

  test('XO-T9 ① 취소표 알림을 신청한 사람에게만 하루 전 메일이 한 번 가고, 보내기 전에 취소하면 가지 않는다', async () => {
    const [kept, dropped] = [await openedEvent(), await openedEvent()];
    const at = [nextSlot(), nextSlot()] as const;
    expect([(await register(kept, at[0])).statusCode, (await register(dropped, at[1])).statusCode]).toEqual([200, 200]);
    const subscribedAt = new Date(Date.now() - DAY);
    const subscribe = async (eventId: string, kind: 'OPEN' | 'CANCELLATION') => {
      const accountId = randomUUID();
      await new DrizzleFanNotifyStore(app).insertSubscription({ id: randomUUID(), accountId, eventId, kind, nightPush: false, channels: ['INBOX'], sentCount: 0, status: 'ACTIVE', endReason: null, createdAt: subscribedAt, updatedAt: subscribedAt });
      return accountId;
    };
    const waiting = await subscribe(kept, 'CANCELLATION');
    const others = [await subscribe(kept, 'OPEN'), await subscribe(dropped, 'CANCELLATION')];
    const recipients = new MemoryRecipientDirectory();
    for (const accountId of [waiting, ...others]) recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: `${accountId}@fan.example`, phone: '+821012345678' });

    // 발송기의 계획·조각·낱건을 실제 표로 돌린다. 시계만 앞으로 민다
    const clock = fakeClock({ now: at[0] - DAY - 30 * MIN });
    const [fan, store, events] = [new DrizzleFanNotifyStore(notify), new DrizzleBroadcastStore(notify), new DrizzleBroadcastEvents(app)];
    const mail = new FakeMailTransport();
    const shared = { sms: false, store, events, ledger: fan, recipients, clock };
    const planner = new BroadcastPlanner({ ...shared, slotKey: OPTOUT_KEY });
    const sender = new BroadcastSender({ ...shared, push: new FakePushTransport(), vapid: vapidKeys(), topicKey: OPTOUT_KEY });
    const worker = new FanNotificationWorker({ store: fan, mail, push: new FakePushTransport(), sms: { send: async () => ({ providerMessageId: 'unused' }) }, recipients, clock, optOutKey: OPTOUT_KEY, broadcastGuard: new BroadcastJobGuard({ store, events }) });
    const mine = () => mail.sent.filter((m) => [waiting, ...others].some((id) => m.to === `${id}@fan.example`)).map((m) => m.to);
    const runUntil = async (untilMs: number) => {
      while (clock.now() < untilMs) {
        clock.advance(5 * MIN);
        await planner.runOnce(new Date(clock.now()));
        while (await sender.runChunk());
        await worker.processRound(new Date(clock.now()));
      }
    };
    await runUntil(at[0] - DAY - 10 * MIN);
    expect(mine()).toEqual([]);
    expect((await cancelByOps(dropped)).statusCode).toBe(200);
    await runUntil(at[1] - DAY + 2 * 60 * MIN);
    expect(mine()).toEqual([`${waiting}@fan.example`]);
  }, 60_000);

  test('XO-T11 ⑤ 늦게 온 앞 판이 core DB 사본의 새 판을 덮지 않는다', async () => {
    const eventId = await openedEvent();
    const at = nextSlot();
    const store = new DrizzleSaleConfigStore(ops);
    const old = (await store.get(eventId))!;
    expect((await register(eventId, at)).statusCode).toBe(200);
    await store.put([old], []);
    expect((await store.get(eventId))!.extraOpenAtMs).toBe(at);
  });
});
