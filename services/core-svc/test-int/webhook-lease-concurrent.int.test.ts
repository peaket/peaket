// OPS-02 회귀(실제 PostgreSQL 18): 두 복제가 동시에 집어도 같은 발송 행을 두 번 집지 않고,
// 집은 행에는 lease_until이 걸리며 만료 뒤에만 다른 복제가 다시 집는다.
import 'reflect-metadata';
import { createDatabase, fakeClock, type Database } from '@peaket/platform';
import { eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { DrizzleWebhookStore } from '../src/modules/notify/adapters/db/drizzle-webhook-store.js';
import { webhookDelivery } from '../src/modules/notify/adapters/db/schema.js';
import { WebhookDispatcher } from '../src/modules/notify/application/dispatcher.js';
import type { WebhookTransport } from '../src/modules/notify/domain/ports.js';
import { startPostgres, type PostgresContainer } from './postgres.js';
import { onceOf } from '../test/support.js';

const NOW = new Date('2026-11-15T00:00:00.000Z');
const PROMOTER = randomUUID();
const ENDPOINT = randomUUID();

let pg: PostgresContainer;
let db: Database;
let first: DrizzleWebhookStore;
let second: DrizzleWebhookStore;

const delivery = (id: string, nextAttemptAt: Date) => ({
  deliveryId: id,
  endpointId: ENDPOINT,
  webhookId: `wh-${id}`,
  eventType: 'order.confirmed',
  status: 'PENDING' as const,
  attemptCount: 0,
  lastHttpStatus: null,
  lastError: null,
  nextAttemptAt,
  createdAt: NOW,
  finishedAt: null,
  payload: {},
});

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  db = createDatabase({ url: pg.url, applicationName: 'core-webhook-lease-concurrent-int', max: 4 });
  first = new DrizzleWebhookStore(db);
  second = new DrizzleWebhookStore(db);
  await first.insertEndpoint({
    endpointId: ENDPOINT,
    promoterId: PROMOTER,
    url: 'https://partner.example.com/hook',
    eventTypes: ['order.confirmed'],
    status: 'ACTIVE',
    disabledReason: null,
    secret: 'whsec_test',
    previousSecret: null,
    secretIssuedAt: NOW,
    previousSecretValidUntil: null,
    version: 1,
  }, onceOf('CREATE_PARTNER_WEBHOOK'));
});

afterAll(async () => {
  await db?.close();
  pg?.stop();
});

describe('OPS-02 웹훅 임대 동시성', () => {
  test('두 복제가 동시에 집어도 행은 한 번만 임대되고, 임대 만료 전에는 다시 집히지 않는다', async () => {
    const a = randomUUID();
    const b = randomUUID();
    await first.insertDeliveries([delivery(a, NOW), delivery(b, NOW)]);

    const [left, right] = await Promise.all([first.listDueDeliveries(NOW, 10), second.listDueDeliveries(NOW, 10)]);
    const claimed = [...left, ...right];
    expect(claimed).toHaveLength(2);
    expect(new Set(claimed.map((d) => d.deliveryId)).size).toBe(2);

    const rows = await db.db.select().from(webhookDelivery).where(inArray(webhookDelivery.id, [a, b]));
    for (const row of rows) {
      expect(row.leaseUntil?.getTime()).toBe(NOW.getTime() + 2 * 60_000);
    }

    expect(await first.listDueDeliveries(new Date(NOW.getTime() + 60_000), 10)).toHaveLength(0);
    const later = await second.listDueDeliveries(new Date(NOW.getTime() + 2 * 60_000 + 1), 10);
    expect(later).toHaveLength(2);
    const reclaimed = await db.db.select().from(webhookDelivery).where(inArray(webhookDelivery.id, [a, b]));
    for (const row of reclaimed) {
      expect(row.leaseUntil?.getTime()).toBe(NOW.getTime() + 4 * 60_000 + 1);
    }
  });

  test('V-T24 워커 셋이 500·시간 초과를 받아도 같은 행을 함께 보내지 않고, 보내다 죽은 워커의 행은 임대가 끝난 뒤 같은 webhook-id로 다시 간다', async () => {
    const promoter = randomUUID();
    const target = randomUUID();
    // 끝내 실패한 웹훅은 그 파트너의 알림함에 남으므로 판매자 행이 있어야 한다
    await db.pool.query('insert into promoter (id, legal_name) values ($1, $2)', [promoter, '웹훅 시험 기획사']);
    await first.insertEndpoint({ endpointId: target, promoterId: promoter, url: 'https://v-t24.example.com/hook', eventTypes: ['order.confirmed'], status: 'ACTIVE', disabledReason: null, secret: 'whsec_test', previousSecret: null, secretIssuedAt: NOW, previousSecretValidUntil: null, version: 1 }, onceOf('CREATE_PARTNER_WEBHOOK'));
    const clock = fakeClock({ now: NOW.getTime() });
    const sent: string[] = [];
    const flying = new Set<string>();
    const overlap: string[] = [];
    let n = 0;
    const transport: WebhookTransport = {
      send: async ({ headers }) => {
        const id = headers['webhook-id']!;
        if (flying.has(id)) overlap.push(id);
        flying.add(id);
        sent.push(id);
        await new Promise((r) => setTimeout(r, 5));
        flying.delete(id);
        n += 1;
        if (n % 3 === 0) return { status: 500 };
        if (n % 3 === 1) throw new DOMException('timeout', 'TimeoutError');
        return { status: 200 };
      },
    };
    const workers = [0, 1, 2].map(() => new WebhookDispatcher({ store: new DrizzleWebhookStore(db), transport, clock }));
    const eventKeys = Array.from({ length: 12 }, () => `vt24:${randomUUID()}`);
    // 같은 사건을 두 워커가 함께 받아도 행은 하나다
    await Promise.all(eventKeys.flatMap((eventKey) => [0, 1].map((w) => workers[w]!.enqueue({ promoterId: promoter, eventType: 'order.confirmed', data: {}, occurredAt: NOW, eventKey }))));
    const rows = () => db.db.select().from(webhookDelivery).where(eq(webhookDelivery.endpointId, target));
    expect(await rows()).toHaveLength(12);

    // 워커 하나가 두 행을 집고 보내기 전에 죽었다
    const killed = (await first.listDueDeliveries(NOW, 100)).filter((d) => d.endpointId === target).slice(0, 2).map((d) => d.webhookId);
    await db.pool.query('update webhook_delivery set lease_until = null where endpoint_id = $1 and webhook_id <> all($2)', [target, killed]);

    await Promise.all(workers.map((w) => w.processDue(NOW)));
    expect(sent.filter((id) => killed.includes(id)), '임대가 살아 있는 동안은 아무도 보내지 않는다').toEqual([]);
    for (let ms = NOW.getTime() + 2 * 60_000 + 1, i = 0; i < 20; i += 1, ms += 12 * 60 * 60_000) await Promise.all(workers.map((w) => w.processDue(new Date(ms))));

    expect(overlap).toEqual([]);
    expect(killed.every((id) => sent.includes(id))).toBe(true);
    const final = await rows();
    expect(final.map((r) => r.webhookId).sort()).toEqual([...eventKeys].sort());
    expect(final.every((r) => r.status === 'SUCCEEDED' || r.status === 'DEAD')).toBe(true);
    for (const r of final) expect(sent.filter((id) => id === r.webhookId)).toHaveLength(r.attemptCount);

    // 끝까지 실패하면 DEAD이고, 다시 보내기로 PENDING이 되어 같은 webhook-id로 다시 간다
    const id = randomUUID();
    await first.insertDeliveries([{ ...delivery(id, NOW), endpointId: target, status: 'RETRYING', attemptCount: 6 }]);
    let status = 500;
    const last: string[] = [];
    const one = new WebhookDispatcher({ store: first, clock, transport: { send: async ({ headers }) => (last.push(headers['webhook-id']!), { status }) } });
    expect(await one.processDue(NOW)).toMatchObject({ dead: 1 });
    status = 200;
    expect(await first.redeliver(promoter, id, NOW)).toMatchObject({ status: 'PENDING' });
    expect(await one.processDue(NOW)).toMatchObject({ succeeded: 1 });
    expect(last).toEqual([`wh-${id}`, `wh-${id}`]);
  });

  test('터미널 상태가 된 행은 늦은 워커의 RETRYING 저장으로 되돌아가지 않는다', async () => {
    const id = randomUUID();
    await first.insertDeliveries([delivery(id, NOW)]);
    const [claimed] = await first.listDueDeliveries(NOW, 1);
    expect(claimed).toBeDefined();
    await first.saveDelivery({ ...claimed!, status: 'SUCCEEDED', attemptCount: 1, lastHttpStatus: 200, lastError: null, nextAttemptAt: null, finishedAt: NOW });
    await second.saveDelivery({ ...claimed!, status: 'RETRYING', attemptCount: 1, lastHttpStatus: 500, lastError: 'http-500', nextAttemptAt: new Date(NOW.getTime() + 60_000), finishedAt: null });

    const row = (await db.db.select().from(webhookDelivery).where(eq(webhookDelivery.id, id)))[0]!;
    expect(row.status).toBe('SUCCEEDED');
    expect(row.leaseUntil).toBeNull();
  });

  test('다시 보내기는 만료되지 않은 옛 임대를 지워 바로 집히게 한다', async () => {
    const id = randomUUID();
    await db.pool.query(
      "insert into webhook_delivery (id, endpoint_id, webhook_id, event_type, status, attempt_count, created_at, lease_until) values ($1, $2, 'wh-stale', 'order.confirmed', 'DEAD', 7, $3, $4)",
      [id, ENDPOINT, NOW, new Date(NOW.getTime() + 60 * 60_000)],
    );
    const re = await first.redeliver(PROMOTER, id, NOW);
    expect(re).toMatchObject({ deliveryId: id, status: 'PENDING' });
    const row = (await db.db.select().from(webhookDelivery).where(eq(webhookDelivery.id, id)))[0]!;
    expect(row.leaseUntil).toBeNull();
    const due = await first.listDueDeliveries(NOW, 10);
    expect(due.map((d) => d.deliveryId)).toEqual([id]);
  });
});
