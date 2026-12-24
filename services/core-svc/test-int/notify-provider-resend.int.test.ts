// F-06-9 core PostgreSQL 통합: 0065 제공자 이벤트·제공자 상태·다시 보내기 칸·core_notify 권한.
// 실제 PostgreSQL 18 컨테이너에 마이그레이션을 올리고 Drizzle 저장소로 넣고 읽는다.
import { randomUUID } from 'node:crypto';
import { createDatabase, ensureMonthlyPartitions, fakeClock, type Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { DrizzleFanNotifyStore, type NotificationJob } from '../src/modules/notify/index.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

let pg: PostgresContainer;
let db: Database;
const NOW = new Date('2026-12-24T01:00:00.000Z');
const ACCOUNT = randomUUID();
const ORDER = randomUUID();
const DELIVERY = randomUUID();

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  db = createDatabase({ url: pg.url, applicationName: 'f069-notify-int', max: 3 });
  // 파티션은 시험 날짜의 달로 만든다. 시스템 시계로 만들면 달이 바뀐 뒤 고정 날짜 행이 갈 파티션이 없다
  await ensureMonthlyPartitions(db, fakeClock({ now: NOW.getTime() }), { table: 'notification_delivery', key: 'timestamptz' });
}, 180_000);

afterAll(async () => {
  await db?.close();
  pg?.stop();
});

const delivery = () => ({
  dedupKey: `BOOKING_CONFIRMED:${ORDER}:CONFIRMED:${ACCOUNT}:ALIMTALK`,
  deliveryId: DELIVERY,
  sentAt: new Date(NOW.getTime() + 1_000),
  kind: 'BOOKING_CONFIRMED',
  targetId: ORDER,
  accountId: ACCOUNT,
  channel: 'SMS' as const,
  requestedChannel: 'ALIMTALK' as const,
  resendNo: 0,
  status: 'SENT' as const,
  providerMessageId: 'solapi-1',
  templateVersion: 'v1',
  createdAt: NOW,
});

const resendJob = (no: number): NotificationJob => ({
  dedupKey: `BOOKING_CONFIRMED:${ORDER}:CONFIRMED:${ACCOUNT}:ALIMTALK:resend:${no}`,
  kind: 'BOOKING_CONFIRMED',
  targetId: ORDER,
  accountId: ACCOUNT,
  channel: 'ALIMTALK',
  requestedChannel: 'ALIMTALK',
  vars: { productionName: '겨울 콘서트', amount: 220000, bookingNoLast4: '0001', orderId: ORDER, seatSummary: 'R석 1매', venueName: '피켓홀', eventStartsAt: '2026-12-24T19:30:00+09:00' },
  templateVersion: 'v1',
  resendOf: DELIVERY,
  resendNo: no,
  status: 'PENDING',
  attempts: 0,
  nextAttemptAt: NOW,
  leaseUntil: null,
  expiresAt: new Date(NOW.getTime() + 24 * 60 * 60 * 1_000),
  createdAt: NOW,
});

describe('F-06-9 core PostgreSQL 제공자 결과·다시 보내기', () => {
  test('N-T29 ⑧ 0065가 제공자 사건을 멱등하게 적고 원장의 provider_* 칸만 더 새로운 사건으로 바꾼다', async () => {
    const store = new DrizzleFanNotifyStore(db);
    await store.insertDelivery(delivery());
    expect(await store.insertProviderEvent({ provider: 'solapi', providerEventId: 'report-1', providerMessageId: 'solapi-1', eventType: 'SINGLE-REPORT', resultCode: '4000', occurredAt: NOW, receivedAt: NOW, appliedAt: null })).toBe(true);
    expect(await store.insertProviderEvent({ provider: 'solapi', providerEventId: 'report-1', providerMessageId: 'solapi-1', eventType: 'SINGLE-REPORT', resultCode: '4000', occurredAt: NOW, receivedAt: NOW, appliedAt: null })).toBe(false);

    expect(await store.applyProviderResult({ dedupKey: delivery().dedupKey, sentAt: delivery().sentAt, providerStatus: 'DELIVERED', providerResultCode: '4000', providerEventId: 'report-1', occurredAt: NOW })).toBe(true);
    // 늦은 사건(더 오래된 occurredAt)은 반영하지 않는다
    expect(await store.applyProviderResult({ dedupKey: delivery().dedupKey, sentAt: delivery().sentAt, providerStatus: 'FAILED', providerResultCode: '3001', providerEventId: 'report-0', occurredAt: new Date(NOW.getTime() - 5_000) })).toBe(false);
    const found = await store.findDelivery(delivery().dedupKey);
    expect(found).toMatchObject({ channel: 'SMS', requestedChannel: 'ALIMTALK', providerStatus: 'DELIVERED', providerResultCode: '4000', providerEventId: 'report-1' });
    await store.markProviderEventApplied('solapi', 'report-1', NOW);
    const rows = (await db.db.execute(sql`select applied_at from notification_provider_event where provider = 'solapi' and provider_event_id = 'report-1'`)) as unknown as { rows: { applied_at: Date | null }[] };
    expect(rows.rows[0]?.applied_at).not.toBeNull();
  });

  test('N-T30 ⑧ 0065가 resend_of·resend_no를 읽고 배송·주문 상한을 센다', async () => {
    const store = new DrizzleFanNotifyStore(db);
    expect(await store.enqueue(resendJob(1), NOW)).toEqual({ created: true });
    expect(await store.countResendsForDelivery(DELIVERY)).toBe(1);
    expect(await store.countResendsForOrderSince(ORDER, new Date(NOW.getTime() - 24 * 60 * 60 * 1_000))).toBe(1);
    expect(await store.hasPendingResendForDelivery(DELIVERY)).toBe(true);
    const found = await store.findJob(resendJob(1).dedupKey);
    expect(found).toMatchObject({ resendOf: DELIVERY, resendNo: 1 });
    await store.deleteJob(resendJob(1).dedupKey);
  });

  test('N-T29 ⑨ core_notify는 제공자 사건을 넣고 applied_at만, 원장은 provider_*만 고칠 수 있다', async () => {
    const rows = (await db.db.execute(sql`
      select has_table_privilege('core_notify', 'notification_provider_event', 'INSERT') as pe_insert,
             has_column_privilege('core_notify', 'notification_provider_event', 'applied_at', 'UPDATE') as pe_applied,
             has_column_privilege('core_notify', 'notification_delivery', 'provider_status', 'UPDATE') as d_status,
             has_column_privilege('core_notify', 'notification_delivery', 'status', 'UPDATE') as d_own_status,
             has_column_privilege('core_notify', 'notification_job', 'resend_of', 'INSERT') as j_resend
    `)) as unknown as { rows: Record<string, boolean>[] };
    expect(rows.rows[0]).toMatchObject({ pe_insert: true, pe_applied: true, d_status: true, d_own_status: false, j_resend: true });
  });
});
