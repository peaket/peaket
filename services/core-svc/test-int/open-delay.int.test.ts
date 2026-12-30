// 오픈 미루기를 실제 PostgreSQL 권한(core_ops·core_app)과 Valkey로 한 번 돈다(S-T62 ⑦, ADR-0706, 0185).
// 규칙과 응답은 test/open-delay.http.test.ts가 메모리로 본다. 여기서는 열 권한, 사본의 판, 대기열이 새 시각을 받는지, 알림 계획이 읽는 줄을 본다.
import 'reflect-metadata';
import { createDatabase, createHotRedis, createService, type Database, type HotRedis, systemClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { CompositeSaleConfigStore, DrizzleOpenDelayAuditStore, DrizzleSaleConfigStore, QueueSaleConfigStore, saleConfigKey } from '../src/modules/catalog/index.js';
import { SCALE_CHANGE_REAUTH, type ScaleChangeReauth } from '../src/modules/catalog/domain/scale-change-reauth.js';
import { DrizzleBroadcastEvents } from '../src/modules/notify/index.js';
import { publishLayoutRow } from '../test/published-layout.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { startValkey, type ValkeyContainer } from '../../queue-svc/test-int/valkey.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const MIN = 60_000;
const DAY = 86_400_000;
/** 세 시간 뒤의 정각에 가까운 5분 눈금. 정비 창(수요일 새벽)을 피해 하루 안의 낮 시각으로 둔다 */
const OPEN = (() => {
  const noon = new Date(Date.now() + 2 * DAY);
  noon.setUTCHours(3, 0, 0, 0);
  return noon.getTime();
})();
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
let svc: Awaited<ReturnType<typeof createService>>;
let isQueueDown = false;

beforeAll(async () => {
  [pg, valkey] = await Promise.all([startPostgres(), startValkey()]);
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-open-delay-it', max: 2 });
  app = await loginFor(admin, pg, 'od_core_app', 'core_app', 2);
  partner = await loginFor(admin, pg, 'od_core_partner', 'core_partner', 2);
  ops = await loginFor(admin, pg, 'od_core_ops', 'core_ops', 4);
  redis = await createHotRedis({ url: valkey.url });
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
    name: 'core-svc-open-delay',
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
  await Promise.allSettled([redis?.close(), app?.close(), partner?.close(), ops?.close()]);
  await admin?.close();
  pg?.stop();
  valkey?.stop();
});

/** 판매 승인까지 마쳐 대기열에 사본이 있는 회차 */
async function approvedEvent(): Promise<{ productionId: string; eventId: string }> {
  const [productionId, eventId] = [randomUUID(), randomUUID()];
  await admin.pool.query("insert into production (id, promoter_id, place_id, title, genre, sale_review, sale_submitted_at) values ($1, $2, $3, '겨울 콘서트', '콘서트', 'SUBMITTED', now())", [productionId, TENANT, PLACE]);
  await publishLayoutRow(admin, productionId);
  await admin.pool.query('insert into event (id, production_id, promoter_id, venue_id, open_at, starts_at, ends_at) select $1, $2, $3, id, $4, $5, $6 from venue where promoter_id = $3 order by id desc limit 1', [
    eventId,
    productionId,
    TENANT,
    new Date(OPEN),
    new Date(OPEN + 30 * DAY),
    new Date(OPEN + 30 * DAY + 120 * MIN),
  ]);
  return { productionId, eventId };
}
const post = (url: string, body: unknown, role: 'operator' | 'commander' = 'commander') =>
  svc.http.inject({ method: 'POST', url, headers: { ...identity.ops(role), 'content-type': 'application/json', 'x-reauth-token': 'ok' }, payload: JSON.stringify(body) });
const delay = (eventId: string, at: number) => post(`/v1/ops/events/${eventId}/open-delays`, { openAt: new Date(at).toISOString(), reason: '결제사 장애', partnerConfirmation: '담당자 전화 확인' });
const queued = async (eventId: string) => {
  const key = saleConfigKey(eventId);
  const [opensAtMs, rev] = (await redis.command(['HMGET', key, 'opensAtMs', 'rev'], { key })) as unknown[];
  return { opensAtMs: Number(String(opensAtMs)), rev: Number(String(rev)) };
};

describe('오픈 미루기(PostgreSQL·Valkey)', () => {
  test('S-T62 ⑦ 대기열에 닿지 못하면 옛 시각이 남아 503이고, 다시 누르면 새 시각을 받는다. 사본·알림·감사 줄이 함께 남는다', async () => {
    const { productionId, eventId } = await approvedEvent();
    const approved = await post(`/v1/ops/sale-reviews/${productionId}/approvals`, { scales: [{ eventId, scale: 'SMALL' }] }, 'operator');
    expect(approved.statusCode, approved.payload).toBe(200);
    const before = await queued(eventId);
    expect(before.opensAtMs).toBe(OPEN);

    isQueueDown = true;
    const failed = await delay(eventId, OPEN + 30 * MIN);
    expect(failed.statusCode, failed.payload).toBe(503);
    expect((await queued(eventId)).opensAtMs).toBe(OPEN);
    isQueueDown = false;
    const done = await delay(eventId, OPEN + 30 * MIN);
    expect(done.statusCode, done.payload).toBe(200);
    const after = await queued(eventId);
    expect(after.opensAtMs).toBe(OPEN + 30 * MIN);
    expect(after.rev).toBeGreaterThan(before.rev);

    const [row] = (await admin.pool.query('select e.open_at, e.open_delayed_from, e.version, c.rev, c.payload from event e join event_sale_config c on c.event_id = e.id where e.id = $1', [eventId])).rows;
    expect(row).toMatchObject({ open_at: new Date(OPEN + 30 * MIN), open_delayed_from: new Date(OPEN), version: after.rev, rev: after.rev });
    expect(row.payload.opensAtMs).toBe(OPEN + 30 * MIN);
    const inbox = (await admin.pool.query("select kind, target_id, vars from partner_inbox where promoter_id = $1 and kind = 'EVENT_OPEN_DELAYED'", [TENANT])).rows;
    expect(inbox).toEqual([{ kind: 'EVENT_OPEN_DELAYED', target_id: productionId, vars: expect.objectContaining({ fromOpenAt: new Date(OPEN).toISOString(), openAt: new Date(OPEN + 30 * MIN).toISOString() }) }]);
    const search = (await admin.pool.query('select count(*)::int as n from event_open_delay where event_id = $1', [eventId])).rows;
    expect(search).toEqual([{ n: 1 }]);
  });

  test('S-T62 ⑧ 알림 계획은 방금 미룬 회차만 읽고 사유와 사람은 읽지 못한다. 관제 역할은 보낸 표시만 고친다', async () => {
    const { productionId, eventId } = await approvedEvent();
    await admin.pool.query("update production set sale_review = 'APPROVED', sale_approved_at = now() where id = $1", [productionId]);
    expect((await delay(eventId, OPEN + 60 * MIN)).statusCode).toBe(200);
    const events = new DrizzleBroadcastEvents(app);
    const now = new Date();
    const listed = async (since: number) => (await events.listDelayed(new Date(now.getTime() - since), now)).map((e) => e.eventId);
    expect(await listed(60 * MIN)).toContain(eventId);
    expect(await listed(-MIN)).toEqual([]);
    await expect(app.pool.query('select reason from event_open_delay')).rejects.toMatchObject({ code: '42501' });
    await expect(ops.pool.query("update event_open_delay set reason = '바꿈'")).rejects.toMatchObject({ code: '42501' });

    const audits = new DrizzleOpenDelayAuditStore(ops);
    const mine = (await audits.unsent(10)).find((r) => r.eventId === eventId)!;
    expect(mine).toMatchObject({ promoterId: TENANT, fromOpenAt: new Date(OPEN), toOpenAt: new Date(OPEN + 60 * MIN), reason: '결제사 장애', partnerConfirmation: '담당자 전화 확인' });
    expect(await audits.refuse(mine.id, now)).toEqual({ refusedCount: 1, failed: false });
    await audits.markSent(mine.id, now);
    expect((await audits.unsent(10)).map((r) => r.eventId)).not.toContain(eventId);

    // 두 새 단계의 발송 줄을 DB가 받는다
    for (const phase of ['OPEN_DELAYED_PUSH', 'OPEN_DELAYED_EMAIL']) {
      await admin.pool.query("insert into notification_broadcast (id, event_id, phase, version, window_start, window_end, expires_at, created_at) values (gen_random_uuid(), $1, $2, 'v', now(), now(), now(), now())", [eventId, phase]);
    }
  });
});
