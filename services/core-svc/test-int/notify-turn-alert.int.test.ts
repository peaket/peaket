// N-T39 차례 임박 웹 푸시의 실제 PostgreSQL·gRPC 통합 시험(ADR-0533): queue-svc가 부르는 계약 → 중복 키 → 발송 워커.
// 가짜는 푸시 서비스(FakePushTransport)와 시계뿐이다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import * as grpc from '@grpc/grpc-js';
import { createDatabase, type Database, ensureMonthlyPartitions, fakeClock, INTERNAL_GRPC_TOKEN_HEADER, PlatformMetrics, type StartedGrpcServer } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { startGrpcServer } from '../src/grpc-server.js';
import { DrizzleFanNotifyStore, DrizzleNotificationInboxStore, DrizzleNotificationIntakeWriter, FakeMailTransport, FakePushTransport, FanNotificationWorker, MemoryRecipientDirectory, NotificationIntake, turnAlertHandlers, turnAlertServiceDefinition } from '../src/modules/notify/index.js';
import { OPTOUT_KEY, pushKeyPair, vapidKeys } from '../test/fan-notify-support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { ensureNotifyLogin, loginFor } from './roles.js';

const clock = fakeClock({ now: Date.now() });
const TOKEN: string = randomUUID();
let pg: PostgresContainer;
let admin: Database;
/** 신청·작업을 적는 API 연결(core_app)과 보내는 워커 연결(core_notify)은 운영처럼 역할이 다르다 */
let app: Database;
let notify: Database;
let store: DrizzleFanNotifyStore;
let push: FakePushTransport;
let server: StartedGrpcServer;
let client: grpc.Client;
const workers: FanNotificationWorker[] = [];

type Alert = { account_id: string; queue_entry_id: string; valid_until_ms: number };
const send = (alerts: Alert[], token = TOKEN) =>
  new Promise<{ created: number; duplicate: number; expired: number }>((resolve, reject) => {
    const def = turnAlertServiceDefinition().SendTurnAlerts!;
    const md = new grpc.Metadata();
    md.set(INTERNAL_GRPC_TOKEN_HEADER, token);
    client.makeUnaryRequest(def.path, def.requestSerialize, def.responseDeserialize, { event_id: 'event-1', alerts }, md, (e, v) => (e ? reject(e) : resolve(v as { created: number; duplicate: number; expired: number })));
  });
const alert = (accountId: string, validForMs = 900_000): Alert => ({ account_id: accountId, queue_entry_id: randomUUID(), valid_until_ms: clock.now() + validForMs });
async function subscriber(): Promise<string> {
  const accountId = randomUUID();
  const k = pushKeyPair();
  const at = new Date(clock.now());
  await store.insertPushSubscription({ id: randomUUID(), accountId, endpoint: `https://fcm.googleapis.com/fcm/send/${accountId}`, endpointHash: accountId.replaceAll('-', '').padEnd(43, 'x'), service: 'FCM', p256dh: k.p256dh, auth: k.auth, expiresAt: null, boundAt: at, createdAt: at }, 10);
  return accountId;
}
const rows = async (sqlText: string, args: unknown[]) => (await admin.pool.query(sqlText, args)).rows as Record<string, unknown>[];

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-turn-alert-int', max: 4 });
  await ensureMonthlyPartitions(admin, clock, { table: 'notification_delivery', key: 'timestamptz' });
  notify = createDatabase({ url: await ensureNotifyLogin(admin, pg), applicationName: 'core-notify-turn-alert-int', max: 4 });
  app = await loginFor(admin, pg, 'core_app_login', 'core_app', 4);
  store = new DrizzleFanNotifyStore(app);
  const sending = new DrizzleFanNotifyStore(notify);
  push = new FakePushTransport();
  const intake = new NotificationIntake({ store, jobWriter: new DrizzleNotificationIntakeWriter(notify), clock, optOutKey: OPTOUT_KEY });
  const inbox = new DrizzleNotificationInboxStore(notify);
  for (let i = 0; i < 2; i++) workers.push(new FanNotificationWorker({ store: sending, inbox, mail: new FakeMailTransport(), push, recipients: new MemoryRecipientDirectory(), clock, optOutKey: OPTOUT_KEY, vapid: vapidKeys() }));
  server = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    metrics: new PlatformMetrics('core-svc-turn-alert-int'),
    internal: { token: TOKEN, services: ['peaket.core.v1.TurnAlertService'] },
    services: [{ definition: turnAlertServiceDefinition(), handlers: turnAlertHandlers(intake, () => undefined) }],
  });
  client = new grpc.Client(`127.0.0.1:${server.port}`, grpc.credentials.createInsecure());
}, 180_000);
afterAll(async () => {
  client?.close();
  await server?.close();
  await Promise.all([app?.close(), notify?.close()]);
  await admin?.close();
  pg?.stop();
});

describe('N-T39 차례 임박 웹 푸시 [PostgreSQL]', () => {
  test('N-T39 ⑤ 같은 묶음이 동시에 여러 번 와도 사람마다 한 번 보내고 알림함에는 남기지 않는다', async () => {
    const a = alert(await subscriber());
    const b = alert(await subscriber());
    const results = await Promise.all(Array.from({ length: 5 }, () => send([a, b])));
    expect(results.reduce((n, r) => n + r.created, 0)).toBe(2);
    expect(results.reduce((n, r) => n + r.duplicate, 0)).toBe(8);
    await Promise.all(workers.map((w) => w.processRound(new Date(clock.now()))));
    expect(await send([a, b])).toEqual({ created: 0, duplicate: 2, expired: 0 });
    await workers[0]!.processRound(new Date(clock.now()));
    expect(push.sent.map((m) => m.endpoint).sort()).toEqual([a, b].map((x) => `https://fcm.googleapis.com/fcm/send/${x.account_id}`).sort());
    const accounts = [a.account_id, b.account_id];
    expect(await rows('select status, channel from notification_delivery where account_id = any($1::uuid[])', [accounts])).toEqual([
      { status: 'SENT', channel: 'WEB_PUSH' },
      { status: 'SENT', channel: 'WEB_PUSH' },
    ]);
    expect(await rows('select 1 from notification_inbox where account_id = any($1::uuid[])', [accounts])).toEqual([]);
  });

  test('N-T39 ⑥ 늦은 알림은 적지 않고, 적었어도 1분이 지나면 보내지 않는다', async () => {
    const before = push.sent.length;
    const accountId = await subscriber();
    expect(await send([alert(accountId, 0)])).toEqual({ created: 0, duplicate: 0, expired: 1 });
    expect(await send([alert(accountId)])).toEqual({ created: 1, duplicate: 0, expired: 0 });
    clock.advance(60_000);
    await workers[0]!.processRound(new Date(clock.now()));
    expect(push.sent).toHaveLength(before);
    expect(await rows('select status from notification_delivery where account_id = $1', [accountId])).toEqual([{ status: 'EXPIRED' }]);
  });

  test('N-T39 ⑦ 내부 토큰이 틀리면 UNAUTHENTICATED, 모양이 틀리면 INVALID_ARGUMENT이고 아무것도 적지 않는다', async () => {
    const accountId = await subscriber();
    await expect(send([alert(accountId)], 'wrong')).rejects.toMatchObject({ code: grpc.status.UNAUTHENTICATED });
    await expect(send([alert(accountId), alert('x')])).rejects.toMatchObject({ code: grpc.status.INVALID_ARGUMENT });
    expect(await rows('select 1 from notification_job where account_id = $1', [accountId])).toEqual([]);
  });
});
