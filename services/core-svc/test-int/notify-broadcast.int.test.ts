// 대량 발송 저장소를 실제 PostgreSQL에서 본다(0097, notify §4.2·§6, ADR-0557). 운영과 같은 역할(core_notify·core_app·core_maintenance) 로그인으로 돈다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, systemClock, type Database } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { coreMaintenanceTasks } from '../src/maintenance-tasks.js';
import { DrizzleEventSaleStateStore } from '../src/modules/catalog/index.js';
import { DrizzleBroadcastEvents, DrizzleBroadcastStore, DrizzleFanNotifyStore } from '../src/modules/notify/index.js';
import { broadcastStoreContract } from '../test/broadcast-store-contract.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const HOUR = 3_600_000;
let pg: PostgresContainer;
let admin: Database;
let app: Database;
let notify: Database;
let maintenance: Database;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-broadcast-int-admin', max: 2 });
  app = await loginFor(admin, pg, 'core_app_broadcast', 'core_app', 2);
  notify = await loginFor(admin, pg, 'core_notify_broadcast', 'core_notify', 4);
  maintenance = await loginFor(admin, pg, 'core_maintenance_broadcast', 'core_maintenance', 2);
}, 180_000);
afterAll(async () => {
  await Promise.all([app?.close(), notify?.close(), maintenance?.close()]);
  await admin?.close();
  pg?.stop();
});

broadcastStoreContract('PostgreSQL', () => ({ store: new DrizzleBroadcastStore(notify), fan: new DrizzleFanNotifyStore(app) }));

test('N-T2 두 워커가 함께 집어도 같은 조각을 맡지 않고, 마지막 두 조각이 동시에 끝나도 발송이 끝난다', async () => {
  const [a, b] = [new DrizzleBroadcastStore(notify), new DrizzleBroadcastStore(notify)];
  const fan = new DrizzleFanNotifyStore(app);
  const now = new Date('2026-12-02T03:00:00Z');
  for (let round = 0; round < 10; round += 1) {
    const eventId = randomUUID();
    for (let i = 0; i < 2; i += 1) {
      await fan.insertSubscription({ id: randomUUID(), accountId: randomUUID(), eventId, kind: 'OPEN', nightPush: false, sentCount: 0, status: 'ACTIVE', endReason: null, createdAt: now, updatedAt: now });
    }
    await a.plan({ id: randomUUID(), eventId, phase: 'OPEN_EMAIL', version: 'v', start: now, end: now, expiresAt: new Date(now.getTime() + HOUR), subscribedUntil: now, chunkSize: 1, slotAt: () => now });
    const [x, y] = await Promise.all([a.leaseChunk(now, 60_000), b.leaseChunk(now, 60_000)]);
    expect([x!.chunkNo, y!.chunkNo].sort()).toEqual([0, 1]);
    await Promise.all([a.finishChunk(x!, 'DONE', now), b.finishChunk(y!, 'DONE', now)]);
    expect((await a.find({ eventId, phase: 'OPEN_EMAIL', version: 'v' }))!.status).toBe('DONE');
  }
});

describe('회차 읽기와 신청 끝내기', () => {
  const events = () => new DrizzleBroadcastEvents(app);
  async function seed(o: { openAt: number; startsAt: number; status?: string; review?: string; sale?: string }): Promise<string> {
    const [promoterId, placeId, productionId, eventId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await admin.pool.query("insert into promoter (id, legal_name) values ($1, '(주)피켓공연')", [promoterId]);
    await admin.pool.query("insert into place (id, name, address, region, created_by) values ($1, '피켓홀', '서울 중구 1', '서울', $1)", [placeId]);
    await admin.pool.query("insert into production (id, promoter_id, place_id, title, genre, sale_review, sale_approved_at) values ($1, $2, $3, '겨울 콘서트', '콘서트', $4, now())", [productionId, promoterId, placeId, o.review ?? 'APPROVED']);
    await admin.pool.query('insert into event (id, production_id, promoter_id, open_at, starts_at, ends_at, status, lobby_minutes) values ($1, $2, $3, $4, $5, $6, $7, 15)', [eventId, productionId, promoterId, new Date(o.openAt), new Date(o.startsAt), new Date(o.startsAt + 2 * HOUR), o.status ?? 'SCHEDULED']);
    if (o.sale) await admin.pool.query('insert into event_sale_state (event_id, production_id, status, version, changed_at) values ($1, $2, $3, 1, now())', [eventId, productionId, o.sale]);
    return eventId;
  }
  const subscribe = async (eventId: string, kind: 'OPEN' | 'CANCELLATION'): Promise<string> => {
    const accountId = randomUUID();
    const at = new Date(Date.now() - HOUR);
    await new DrizzleFanNotifyStore(app).insertSubscription({ id: randomUUID(), accountId, eventId, kind, nightPush: false, sentCount: 0, status: 'ACTIVE', endReason: null, createdAt: at, updatedAt: at });
    return accountId;
  };

  test('N-T9 여는 회차에서 취소·중지·미승인을 빼고, 오픈 전에 취소된 회차는 신청이 남은 것만 준다', async () => {
    const now = Date.now();
    const soon = { openAt: now + HOUR, startsAt: now + 60 * 24 * HOUR };
    const ok = await seed({ ...soon, sale: 'UPCOMING' });
    await seed({ ...soon, review: 'SUSPENDED' });
    await seed({ openAt: now - HOUR, startsAt: soon.startsAt });
    const cancelled = await seed({ ...soon, status: 'CANCELLED' });
    await seed({ ...soon, status: 'CANCELLED' });
    await subscribe(cancelled, 'OPEN');
    const opening = await events().listOpening(new Date(now), new Date(now + 2 * HOUR));
    expect(opening).toEqual([{ eventId: ok, title: '겨울 콘서트', openAt: new Date(soon.openAt), startsAt: new Date(soon.startsAt), lobbyShuffle: true, lobbyMinutes: 15, status: 'SCHEDULED', onSale: true, saleState: 'UPCOMING', extraOpenAt: null }]);
    expect((await events().listCancelledBeforeOpen(new Date(now))).map((e) => e.eventId)).toEqual([cancelled]);
    expect(await events().find(randomUUID())).toBeUndefined();
    const saleState = new DrizzleEventSaleStateStore(app);
    expect(await saleState.current(ok)).toEqual({ status: 'UPCOMING', version: 1 });
    expect(await saleState.current(cancelled)).toBeUndefined();
  });

  test('N-T10 예매한 회차만 BOOKED로, 판매가 끝난 회차만 SALE_ENDED로 끝낸다', async () => {
    const now = Date.now();
    const selling = await seed({ openAt: now - 48 * HOUR, startsAt: now + 60 * 24 * HOUR, sale: 'SOLD_OUT' });
    const over = await seed({ openAt: now - 48 * HOUR, startsAt: now + 23 * HOUR });
    const booked = await subscribe(selling, 'CANCELLATION');
    const waiting = await subscribe(selling, 'CANCELLATION');
    const late = await subscribe(over, 'CANCELLATION');
    // 예매 뒤에 만든 신청은 남는다
    await events().endOnBooking(waiting, selling, new Date(now - 2 * HOUR));
    await events().endOnBooking(booked, selling, new Date(now));
    expect(await events().endPastSale(new Date(now))).toBe(1);
    const fan = new DrizzleFanNotifyStore(app);
    expect(await fan.findSubscription(booked, selling, 'CANCELLATION')).toMatchObject({ status: 'ENDED', endReason: 'BOOKED' });
    expect(await fan.findSubscription(waiting, selling, 'CANCELLATION')).toMatchObject({ status: 'ACTIVE' });
    expect(await fan.findSubscription(late, over, 'CANCELLATION')).toMatchObject({ status: 'ENDED', endReason: 'SALE_ENDED' });
  });

  test('ADR-0557 끝난 지 30일 지난 발송만 조각과 함께 지우고, core_app은 두 표를 읽지 못한다', async () => {
    const rows = [['DONE', 31], ['CANCELLED', 31], ['DONE', 29], ['RUNNING', null]] as const;
    const ids: string[] = [];
    for (const [status, days] of rows) {
      const id = randomUUID();
      ids.push(id);
      await admin.pool.query("insert into notification_broadcast (id, event_id, phase, version, window_start, window_end, expires_at, status, created_at, finished_at) values ($1, $2, 'OPEN_EMAIL', 'v', now(), now(), now(), $3, now(), now() - make_interval(days => $4))", [id, randomUUID(), status, days]);
      await admin.pool.query("insert into notification_broadcast_chunk (broadcast_id, chunk_no, id_from, slot_at, status) values ($1, 0, $2, now(), 'DONE')", [id, randomUUID()]);
    }
    await coreMaintenanceTasks(maintenance, systemClock, {}).tasks.find((t) => t.name === 'notification-broadcast-purge')!.run(new AbortController().signal);
    const left = async (table: string, column: string) => (await admin.pool.query<{ id: string }>(`select ${column} as id from ${table} where ${column} = any($1)`, [ids])).rows.map((r) => r.id).sort();
    expect(await left('notification_broadcast', 'id')).toEqual([ids[2], ids[3]].sort());
    expect(await left('notification_broadcast_chunk', 'broadcast_id')).toEqual([ids[2], ids[3]].sort());
    for (const table of ['notification_broadcast', 'notification_broadcast_chunk']) await expect(app.pool.query(`select 1 from ${table}`)).rejects.toMatchObject({ code: '42501' });
  });
});
