// BAT-455 N-T19 통합: 0045 적용·notification_delivery 파티션·core_app/core_notify 권한·동시 임대(실제 PostgreSQL).
import 'reflect-metadata';
import { createDatabase, type Database, ensureMonthlyPartitions, fakeClock } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { DrizzleFanNotifyStore } from '../src/modules/notify/index.js';
import type { NotificationJob } from '../src/modules/notify/domain/fan-notify-records.js';
import { contractJob, saveJobDoesNotResurrectDeletedJob } from '../test/fan-notify-store-contract.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const NOW = new Date('2026-11-22T00:00:00.000Z');
const ACCOUNT = randomUUID();
const EVENT = randomUUID();
let pg: PostgresContainer;
let admin: Database;
let app: Database;
let notify: Database;
let notify2: Database;

const job = (): NotificationJob => ({
  dedupKey: `REFUNDED:${randomUUID()}:${ACCOUNT}:EMAIL`,
  kind: 'REFUNDED',
  targetId: randomUUID(),
  accountId: ACCOUNT,
  channel: 'EMAIL',
  vars: { refundAmount: 110_000 },
  status: 'PENDING',
  attempts: 0,
  nextAttemptAt: new Date(NOW.getTime() - 1000),
  leaseUntil: null,
  expiresAt: new Date(NOW.getTime() + 24 * 60 * 60 * 1000),
  createdAt: new Date(NOW.getTime() - 2000),
});

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-fan-notify-int-admin', max: 2 });
  // migrateCore는 마이그레이션만 돈다(운영 CLI가 파티션을 만든다). 시험은 같은 일을 여기서 한 번 한다
  // 파티션은 시험 날짜의 달로 만든다. 시스템 시계로 만들면 달이 바뀐 뒤 고정 날짜 행이 갈 파티션이 없다
  await ensureMonthlyPartitions(admin, fakeClock({ now: NOW.getTime() }), { table: 'notification_delivery', key: 'timestamptz' });
  // 시험이 쓰는 고정 시각(2026-11)의 파티션은 오늘 기준 생성 범위 밖이라 따로 만든다
  await admin.db.execute(sql`create table if not exists notification_delivery_p202611 (like notification_delivery including defaults including constraints)`);
  await admin.db.execute(sql`alter table notification_delivery attach partition notification_delivery_p202611 for values from ('2026-11-01T00:00:00+09:00') to ('2026-12-01T00:00:00+09:00')`).catch(() => undefined);
  app = await loginFor(admin, pg, 'core_app_login', 'core_app', 2);
  notify = await loginFor(admin, pg, 'core_notify_login', 'core_notify', 2);
  notify2 = await loginFor(admin, pg, 'core_notify_login2', 'core_notify', 2);
}, 180_000);
afterAll(async () => {
  await Promise.all([app?.close(), notify?.close(), notify2?.close()]);
  await admin?.close();
  pg?.stop();
});

describe('BAT-455 팬 알림 원장(0045)', () => {
  test('N-T19 ⑦ core_app은 신청·푸시·중복 키·작업을 쓰고 core_notify는 원장을 집어 결과만 쓴다', async () => {
    const appStore = new DrizzleFanNotifyStore(app);
    const id = randomUUID();
    await appStore.insertSubscription({
      id,
      accountId: ACCOUNT,
      eventId: EVENT,
      kind: 'OPEN',
      nightPush: true,
      sentCount: 0,
      status: 'ACTIVE',
      endReason: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(await appStore.findSubscription(ACCOUNT, EVENT, 'OPEN')).toMatchObject({ id, nightPush: true });
    expect(await appStore.countActiveSubscriptions(ACCOUNT)).toBe(1);

    const pushId = randomUUID();
    await appStore.insertPushSubscription(
      {
        id: pushId,
        accountId: ACCOUNT,
        endpoint: 'https://fcm.googleapis.com/send/int',
        endpointHash: 'h'.repeat(43),
        service: 'FCM',
        p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString('base64url'),
        auth: Buffer.alloc(16).toString('base64url'),
        expiresAt: null,
        boundAt: NOW,
        createdAt: NOW,
      },
      10,
    );

    const j = job();
    expect(await appStore.enqueue(j, NOW)).toEqual({ created: true });
    expect(await appStore.enqueue(j, NOW)).toEqual({ created: false });

    const sender = new DrizzleFanNotifyStore(notify);
    const sender2 = new DrizzleFanNotifyStore(notify2);
    expect(await sender.findSubscription(ACCOUNT, EVENT, 'OPEN')).toMatchObject({ id, nightPush: true });
    expect(await sender.listPushSubscriptions(ACCOUNT)).toHaveLength(1);
    // 두 워커가 같은 행을 동시에 집어도 하나만 가져간다
    const [a, b] = await Promise.all([sender.leaseDueJobs(NOW, 10, 120_000), sender2.leaseDueJobs(NOW, 10, 120_000)]);
    expect(a.length + b.length).toBe(1);
    const leased = (a[0] ?? b[0])!;
    expect(leased.leaseUntil).toEqual(new Date(NOW.getTime() + 120_000));

    await sender.insertDelivery({
      dedupKey: j.dedupKey,
      sentAt: NOW,
      kind: j.kind,
      targetId: j.targetId,
      accountId: ACCOUNT,
      channel: 'EMAIL',
      status: 'SENT',
      providerMessageId: 'msg-int',
      createdAt: j.createdAt,
    });
    await sender.deleteJob(j.dedupKey);
    await sender.deletePushSubscriptionById(pushId);

    const rows = await admin.pool.query('select status, provider_message_id, tableoid::regclass::text as part from notification_delivery where dedup_key = $1', [j.dedupKey]);
    expect(rows.rows[0]).toMatchObject({ status: 'SENT', provider_message_id: 'msg-int' });
    expect(rows.rows[0].part).toMatch(/^notification_delivery_p\d{6}$/);
    expect((await admin.pool.query('select 1 from notification_job where dedup_key = $1', [j.dedupKey])).rowCount).toBe(0);
    expect((await admin.pool.query('select 1 from push_subscription where id = $1', [pushId])).rowCount).toBe(0);
  });

  test('N-T19 ⑧ core_notify는 신청의 보낸 횟수만 고치고 다른 칸·다른 표는 고치지 못한다', async () => {
    // 신청 저장(saveSubscription)은 팬의 요청을 받는 core_app만 부른다. 발송기 역할은 0046이 준 칸만 고친다
    const sender = new DrizzleFanNotifyStore(notify);
    await notify.pool.query("update notification_subscription set sent_count = 3, status = 'ENDED', end_reason = 'BOOKED', updated_at = $2 where event_id = $1", [EVENT, NOW]);
    expect(await sender.findSubscription(ACCOUNT, EVENT, 'OPEN')).toMatchObject({ sentCount: 3, status: 'ENDED' });
    await expect(notify.pool.query("update notification_subscription set channels = array['INBOX'] where event_id = $1", [EVENT])).rejects.toThrow(/42501|permission denied/);
    await expect(admin.pool.query("update notification_subscription set account_id = gen_random_uuid() where event_id = $1", [EVENT])).resolves.toBeTruthy();
    await expect(notify.pool.query('update notification_subscription set event_id = gen_random_uuid() where event_id = $1', [EVENT])).rejects.toThrow(/42501|permission denied/);
    await expect(notify.pool.query('select 1 from wish limit 1')).rejects.toThrow(/42501|permission denied/);
    await expect(notify.pool.query('update notification_delivery set status = $1', ['FAILED'])).rejects.toThrow(/42501|permission denied/);
  });

  // F-06-1 RECLASS 남은 몫(시험 리뷰 RV-K1-02): 단위 시험의 메모리 어댑터와 같은 계약 몸통을 진짜 어댑터(발송기 역할 core_notify)에 돌린다
  test('N-T19 ⑲ 발송 원장 저장소 계약: 지운 작업에 saveJob을 불러도 되살아나지 않는다(drizzle 어댑터, 실제 PostgreSQL)', async () => {
    await saveJobDoesNotResurrectDeletedJob(new DrizzleFanNotifyStore(notify), contractJob(ACCOUNT, NOW));
  });
});
