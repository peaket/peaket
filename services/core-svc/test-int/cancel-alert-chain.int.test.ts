// N-T10 ⑤ 취소표 알림을 purchase-svc의 판매 상태 판정부터 발송 직전까지 한 번 잇는다(notify §6, ADR-0122, ADR-0557).
// 실제 Valkey의 좌석 비트와 purchase PostgreSQL의 판매 행으로 purchase-svc 판정기를 돌리고, 그 Outbox의 바이트를 그대로 core-svc 소비자 처리기에 넣는다.
// core-svc 쪽은 실제 PostgreSQL에 운영과 같은 역할(core_app·core_notify)로 붙는다. 가짜는 시계, 받는 사람 조회, 메일·푸시 전송기뿐이다. Kafka 나르기는 소비자 시험이 따로 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, createHotRedis, type ConsumedMessage, type Database, ensureMonthlyPartitions, ensureOutboxPartitions, fakeClock, type HotRedis } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { migratePurchase } from '../../purchase-svc/scripts/migrate.mjs';
import { DrizzleSalePaying } from '../../purchase-svc/src/modules/booking/index.js';
import { DrizzleEventSale, RedisSaleCounts, RedisSeatStore, RedisSweepLeases, SaleStateJudge, seatKeys } from '../../purchase-svc/src/modules/inventory/index.js';
import { startValkey, type ValkeyContainer } from '../../purchase-svc/test-int/valkey.js';
import { migrateCore } from '../scripts/migrate.mjs';
import { CoreEventSaleChangedHandler, DrizzleEventSaleStateStore } from '../src/modules/catalog/index.js';
import {
  BroadcastJobGuard,
  BroadcastPlanner,
  BroadcastSender,
  DrizzleBroadcastEvents,
  DrizzleBroadcastStore,
  DrizzleFanNotifyStore,
  FanNotificationWorker,
  MemoryRecipientDirectory,
} from '../src/modules/notify/index.js';
import { OPTOUT_KEY, pushKeyPair, vapidKeys } from '../test/fan-notify-support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';
import { seatsEventReaderFromEnv } from '../src/consumers/seats-event-reader.js';

const SEC = 1_000;
const MIN = 60 * SEC;
const DAY = 24 * 60 * MIN;
const SEATS = 4;
interface SaleEvent {
  status: string;
  previousStatus?: string;
}

let corePg: PostgresContainer;
let purchasePg: PostgresContainer;
let valkey: ValkeyContainer;
let redis: HotRedis;
let coreAdmin: Database;
let app: Database;
let notify: Database;
let purchase: Database;

beforeAll(async () => {
  [corePg, purchasePg, valkey] = await Promise.all([startPostgres(), startPostgres(), startValkey()]);
  await migrateCore(corePg.url);
  await migratePurchase(purchasePg.url);
  redis = await createHotRedis({ url: valkey.url });
  purchase = createDatabase({ url: purchasePg.url, applicationName: 'cancel-chain-purchase', max: 4 });
  coreAdmin = createDatabase({ url: corePg.url, applicationName: 'cancel-chain-core-admin', max: 2 });
  app = await loginFor(coreAdmin, corePg, 'core_app_chain', 'core_app', 2);
  notify = await loginFor(coreAdmin, corePg, 'core_notify_chain', 'core_notify', 4);
  const today = fakeClock({ now: Date.now() });
  await ensureOutboxPartitions(purchase, today, { daysAhead: 3 });
  await ensureMonthlyPartitions(coreAdmin, today, { table: 'notification_delivery', key: 'timestamptz' });
}, 240_000);
afterAll(async () => {
  await Promise.allSettled([redis?.close(), purchase?.close(), app?.close(), notify?.close()]);
  await coreAdmin?.close();
  valkey?.stop();
  purchasePg?.stop();
  corePg?.stop();
});

async function seedEvent(eventId: string, now: number): Promise<void> {
  const [promoterId, placeId, productionId] = [randomUUID(), randomUUID(), randomUUID()];
  await coreAdmin.pool.query("insert into promoter (id, legal_name) values ($1, '(주)피켓공연')", [promoterId]);
  await coreAdmin.pool.query("insert into place (id, name, address, region, created_by) values ($1, '피켓홀', '서울 중구 1', '서울', $1)", [placeId]);
  await coreAdmin.pool.query("insert into production (id, promoter_id, place_id, title, genre, sale_review, sale_approved_at) values ($1, $2, $3, '겨울 콘서트', '콘서트', 'APPROVED', now())", [productionId, promoterId, placeId]);
  await coreAdmin.pool.query('insert into event (id, production_id, promoter_id, open_at, starts_at, ends_at) values ($1, $2, $3, $4, $5, $6)', [eventId, productionId, promoterId, new Date(now - DAY), new Date(now + 60 * DAY), new Date(now + 61 * DAY)]);
}

test('N-T10 ⑤ 팔린 좌석이 돌아오면 purchase-svc 사건 하나가 취소표 알림 한 번이 되고, 보내기 전에 다시 매진되면 가지 않는다', async () => {
  const clock = fakeClock({ now: Date.now() });
  const eventId = randomUUID();
  await seedEvent(eventId, clock.now());

  // 신청한 팬 하나. 시험을 밤에 돌려도 웹 푸시가 가도록 '밤에도 받기'를 켠다
  const accountId = randomUUID();
  const appFan = new DrizzleFanNotifyStore(app);
  const subscribedAt = new Date(clock.now() - 60 * MIN);
  await appFan.insertSubscription({ id: randomUUID(), accountId, eventId, kind: 'CANCELLATION', nightPush: true, sentCount: 0, status: 'ACTIVE', endReason: null, createdAt: subscribedAt, updatedAt: subscribedAt });
  const keys = pushKeyPair();
  const deviceId = randomUUID();
  await appFan.insertPushSubscription({ id: deviceId, accountId, endpoint: `https://fcm.googleapis.com/send/${deviceId}`, endpointHash: deviceId.replaceAll('-', '').padEnd(43, 'x'), service: 'FCM', p256dh: keys.p256dh, auth: keys.auth, expiresAt: null, boundAt: subscribedAt, createdAt: subscribedAt }, 10);

  // purchase-svc: 좌석 넷(등급 R·S 둘씩)
  const seats = new RedisSeatStore(redis);
  await seats.openSale({ eventId, seatCount: SEATS, keepUntilMs: clock.now() + 7 * DAY });
  const judge = new SaleStateJudge({
    events: seats,
    counts: new RedisSaleCounts(redis),
    paying: new DrizzleSalePaying({ database: purchase }),
    store: new DrizzleEventSale({ database: purchase, clock }),
    seatMap: {
      config: async () => ({ eventId, layoutVersion: 'v1', seatCount: SEATS, perAccountLimit: 4, saleEndsAtMs: clock.now() + 50 * DAY }),
      saleLayout: async () => ({ sellableSeats: SEATS, tiers: [{ tierId: 'R', indexes: [0, 1] }, { tierId: 'S', indexes: [2, 3] }] }),
    },
    leases: new RedisSweepLeases(redis),
    clock,
    podId: 'pod-a',
  });
  const seatIds = Array.from({ length: SEATS }, () => randomUUID());
  const setSold = async (index: number, sold: boolean): Promise<void> => {
    if (sold) await purchase.pool.query("insert into seat_sale (event_id, seat_id, order_id, account_id, status) values ($1, $2, gen_random_uuid(), gen_random_uuid(), 'SOLD')", [eventId, seatIds[index]]);
    else await purchase.pool.query("update seat_sale set status = 'RETURNED' where event_id = $1 and seat_id = $2 and status = 'SOLD'", [eventId, seatIds[index]]);
    await redis.command(['SETBIT', seatKeys.bitmap(eventId), String(index), sold ? '1' : '0'], { key: seatKeys.bitmap(eventId) });
  };

  // core-svc
  const store = new DrizzleBroadcastStore(notify);
  const events = new DrizzleBroadcastEvents(app);
  const ledger = new DrizzleFanNotifyStore(notify);
  const recipients = new MemoryRecipientDirectory();
  recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'fan@example.com' });
  const mails: string[] = [];
  let pushes = 0;
  const push = {
    send: async () => {
      pushes += 1;
      return { status: 201 };
    },
  };
  const vapid = vapidKeys();
  const planner = new BroadcastPlanner({ store, events, ledger, recipients, clock, slotKey: OPTOUT_KEY });
  const sender = new BroadcastSender({ store, events, ledger, recipients, push, vapid, topicKey: OPTOUT_KEY, clock });
  const worker = new FanNotificationWorker({
    store: ledger,
    mail: { send: async (m) => ({ providerMessageId: `m-${mails.push(m.subject)}` }) },
    push,
    recipients,
    clock,
    optOutKey: OPTOUT_KEY,
    vapid,
    broadcastGuard: new BroadcastJobGuard({ store, events }),
  });
  const rounds: string[] = [];
  const handler = new CoreEventSaleChangedHandler(new DrizzleEventSaleStateStore(app), seatsEventReaderFromEnv({ PEAKET_ENV: 'local' }), { onReopened: async (e) => rounds.push(await planner.saleReopened(e)) });

  /** 1초마다 판정하고, 새 Outbox 줄의 바이트를 그대로 core 소비자에 넣는다 */
  let delivered = 0;
  const payloads: Buffer[] = [];
  const judgeFor = async (ticks: number): Promise<SaleEvent[]> => {
    for (let i = 0; i < ticks; i += 1) {
      clock.advance(SEC + 100);
      await judge.tick();
    }
    const rows = (await purchase.pool.query<{ payload: Buffer }>("select payload from outbox where topic = 'trade.seats' and msg_key = $1 order by seq", [eventId])).rows;
    const fresh = rows.slice(delivered).map((r) => r.payload);
    delivered = rows.length;
    payloads.push(...fresh);
    for (const value of fresh) await deliver(value);
    return fresh.map((p) => JSON.parse(p.toString('utf8')) as SaleEvent);
  };
  const deliver = async (value: Buffer): Promise<void> => {
    const message = { topic: 'trade.seats', partition: 0, offset: 0n, key: eventId, value, headers: {} } as unknown as ConsumedMessage;
    await handler.handle(await handler.decode(message), message);
  };
  const notifyFor = async (ms: number): Promise<void> => {
    for (const until = clock.now() + ms; clock.now() < until; clock.advance(30 * SEC)) {
      await planner.runOnce(new Date(clock.now()));
      while (await sender.runChunk());
      await worker.processRound(new Date(clock.now()));
    }
  };

  expect(await judgeFor(1)).toMatchObject([{ status: 'ON_SALE' }]);
  for (let i = 0; i < SEATS; i += 1) await setSold(i, true);
  expect((await judgeFor(4)).at(-1)).toMatchObject({ status: 'SOLD_OUT' });
  await notifyFor(MIN);
  expect([rounds, mails, pushes]).toEqual([[], [], 0]);

  // R 좌석 하나가 돌아와 매진이 풀린다
  await setSold(0, false);
  expect((await judgeFor(1)).at(-1)).toMatchObject({ status: 'ON_SALE', previousStatus: 'SOLD_OUT' });
  expect(rounds).toEqual(['scheduled']);
  // S 등급의 매진만 풀린 사건도 '앞 상태 SOLD_OUT'을 그대로 싣고 온다. 매진이 또 풀린 것이 아니므로 차례를 부르지 않는다
  await setSold(2, false);
  expect((await judgeFor(2)).at(-1)).toMatchObject({ status: 'ON_SALE', previousStatus: 'SOLD_OUT' });
  expect(rounds).toEqual(['scheduled']);
  // Kafka가 처음부터 다시 주어도 차례는 그대로다
  for (const value of payloads) await deliver(value);
  expect(rounds.filter((r) => r === 'scheduled')).toHaveLength(1);
  await notifyFor(5 * MIN);
  expect(mails).toEqual(['겨울 콘서트 취소표가 나왔습니다']);
  expect(pushes).toBe(1);
  expect(await appFan.findSubscription(accountId, eventId, 'CANCELLATION')).toMatchObject({ sentCount: 1, status: 'ACTIVE' });

  // 다시 매진됐다가 풀렸지만, 다음 차례(앞 차례 10분 뒤)를 보내기 전에 또 팔린다
  await setSold(0, true);
  await setSold(2, true);
  expect((await judgeFor(4)).at(-1)).toMatchObject({ status: 'SOLD_OUT' });
  await setSold(1, false);
  expect((await judgeFor(1)).at(-1)).toMatchObject({ status: 'ON_SALE' });
  expect(rounds.at(-1)).toBe('scheduled');
  await setSold(1, true);
  expect((await judgeFor(4)).at(-1)).toMatchObject({ status: 'SOLD_OUT' });
  await notifyFor(20 * MIN);
  expect(mails).toHaveLength(1);
  expect(pushes).toBe(1);
  expect((await appFan.findSubscription(accountId, eventId, 'CANCELLATION'))!.sentCount).toBe(1);
  const statuses = await coreAdmin.pool.query<{ version: string; status: string }>('select distinct version, status from notification_broadcast where event_id = $1 order by version', [eventId]);
  expect(statuses.rows).toEqual([{ version: '1', status: 'DONE' }, { version: '2', status: 'CANCELLED' }]);
}, 120_000);
