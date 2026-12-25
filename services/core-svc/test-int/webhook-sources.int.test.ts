// 파트너 웹훅 사건을 넣고 지우는 길의 실제 PostgreSQL 통합 시험(N-T41, ADR-0564, docs/data.md webhook_delivery). 역할은 운영과 같다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database, systemClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { coreMaintenanceTasks } from '../src/maintenance-tasks.js';
import { DrizzleWebhookStore, WebhookDispatcher, WebhookSources } from '../src/modules/notify/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { ensureNotifyLogin, loginFor } from './roles.js';

let pg: PostgresContainer;
let admin: Database;
let notify: Database;
let maintenance: Database;
const [PROMOTER, ENDPOINT, EVENT] = [randomUUID(), randomUUID(), randomUUID()];

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-webhook-sources-int', max: 4 });
  notify = createDatabase({ url: await ensureNotifyLogin(admin, pg), applicationName: 'core-notify-webhook-int', max: 4 });
  maintenance = await loginFor(admin, pg, 'core_maintenance_login', 'core_maintenance', 2);
  await admin.pool.query("insert into webhook_endpoint (id, promoter_id, url, event_types, status, secret, secret_issued_at, version) values ($1, $2, 'https://partner.example.com/h', array['event.sold_out'], 'ACTIVE', 'whsec_x', now(), 1)", [ENDPOINT, PROMOTER]);
}, 180_000);
afterAll(async () => {
  await Promise.all([notify?.close(), maintenance?.close()]);
  await admin?.close();
  pg?.stop();
});

const rows = async () => (await admin.pool.query('select webhook_id, status, payload from webhook_delivery order by webhook_id')).rows as { webhook_id: string; status: string; payload: { type: string; data: unknown } }[];

describe('N-T41 웹훅 사건의 저장', () => {
  test('N-T41 ⑧ 발송기 역할로 넣고, 같은 사건이 함께 와도 한 행이며, 고르지 않은 종류는 넣지 않는다', async () => {
    const sources = new WebhookSources({
      dispatcher: new WebhookDispatcher({ store: new DrizzleWebhookStore(notify), transport: { send: async () => ({ status: 200 }) }, clock: systemClock }),
      owners: { findRound: async () => ({ promoterId: PROMOTER }) },
      clock: systemClock,
    });
    const soldOutAt = new Date();
    await Promise.all([1, 2, 3].map(() => sources.soldOut({ eventId: EVENT, version: 7, soldOutAt })));
    await sources.eventCancellationConfirmed({ kind: 'CANCEL', requestId: randomUUID(), eventId: EVENT, promoterId: PROMOTER, fault: 'ORGANIZER', confirmedAt: soldOutAt });
    expect(await rows()).toEqual([{ webhook_id: `sold-out:${EVENT}:7`, status: 'PENDING', payload: { type: 'event.sold_out', timestamp: soldOutAt.toISOString(), data: { eventId: EVENT, soldOutAt: soldOutAt.toISOString() } } }]);
  });

  test('N-T41 ⑨ [ASVS v5.0.0-13.2.2] 정비는 끝난 지 30일 넘은 행만 지우고, 정비 역할은 본문을 읽거나 끝나지 않은 행을 지우지 못한다', async () => {
    const add = (id: string, status: string, finished: string) =>
      admin.pool.query(`insert into webhook_delivery (id, endpoint_id, webhook_id, event_type, status, attempt_count, created_at, finished_at) values ($1, $2, $3, 'event.sold_out', $4, 1, now() - interval '60 days', ${finished})`, [randomUUID(), ENDPOINT, id, status]);
    await add('old-ok', 'SUCCEEDED', "now() - interval '31 days'");
    await add('old-dead', 'DEAD', "now() - interval '31 days'");
    await add('recent', 'SUCCEEDED', "now() - interval '29 days'");
    await add('waiting', 'RETRYING', 'null');
    await expect(maintenance.pool.query('select payload from webhook_delivery')).rejects.toMatchObject({ code: '42501' });
    await coreMaintenanceTasks(maintenance, systemClock, {}).tasks.find((t) => t.name === 'webhook-delivery-purge')!.run(new AbortController().signal);
    expect((await rows()).map((r) => r.webhook_id)).toEqual(['recent', `sold-out:${EVENT}:7`, 'waiting']);
    expect((await maintenance.pool.query('delete from webhook_delivery where finished_at is null')).rowCount).toBe(0);
  });
});
