// F-06-9 GAT-252 T1: 실제 PostgreSQL 18에서 알림 원장 비용 읽기(N-T32 ⑪).
// 정본: docs/features/notify.md §4.10.4, docs/data.md notification_delivery(월 파티션), docs/review/plans/F-06-9-t1.md §6.
// - KST 달 경계 [12월 1일 0시, 1월 1일 0시)와 UTC 하루·KST 하루를 서로 바꾸지 않는다.
// - status='SENT'만 세고 FAILED·DEAD·EXPIRED는 0원이다. LMS도 SMS와 구분해 그대로 센다.
// - EXPLAIN으로 이번 달 파티션만 읽는지 본다. Docker가 필요해 이 묶음에서는 실행하지 않고 작성만 한다.
import { randomUUID } from 'node:crypto';
import { createDatabase, ensureMonthlyPartitions, fakeClock, type Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import {
  DrizzleNotifyUsageLedger,
  notifyCostKrwOfCounts,
  notifyKstDayRange,
  notifyMonthRangeKst,
  notifyUtcDayRange,
  type NotifyUsageWindow,
} from '../src/modules/notify/index.js';
import { startPostgres, type PostgresContainer } from './postgres.js';
import { ensureNotifyLogin } from './roles.js';

const KST = 9 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
/** 11월 파티션을 만들기 위한 시작 시각. 이 묶음의 시험은 11월 말~12월 초 경계를 본다 */
const PARTITION_NOW = Date.parse('2026-11-15T00:00:00+09:00');
/** 원장을 읽는 시각: 2026-12-01 00:30 KST(UTC로는 2026-11-30 15:30Z) */
const NOW = Date.parse('2026-12-01T00:30:00+09:00');
const BALANCE_AT = Date.parse('2026-12-01T00:00:00+09:00');
const ACCOUNT = '0190f3a1-7c2e-7c00-8000-0000000000aa';

let pg: PostgresContainer;
let admin: Database;
let notify: Database;
let ledger: DrizzleNotifyUsageLedger;

/** notification_delivery 한 행. 파티션 표라 dedup_key·sent_at이 그 달 파티션으로 간다 */
async function insertDelivery(o: { id: string; sentAt: string; channel: 'EMAIL' | 'ALIMTALK' | 'SMS' | 'LMS'; status: 'SENT' | 'FAILED' | 'DEAD' | 'EXPIRED' }): Promise<void> {
  await notify.db.execute(sql`
    insert into notification_delivery
      (dedup_key, sent_at, kind, target_id, account_id, channel, requested_channel, resend_no, status, provider_message_id, created_at)
    values
      (${`BOOKING_CONFIRMED:${o.id}:CONFIRMED:${ACCOUNT}:${o.channel}`}, ${o.sentAt}::timestamptz, 'BOOKING_CONFIRMED',
       ${randomUUID()}, ${ACCOUNT}, ${o.channel}, ${o.channel}, 0, ${o.status}, null, ${o.sentAt}::timestamptz)
  `);
}

/** SES 결과 사건 한 행. 본문·주소 없이 종류와 받은 시각만 둔다 */
async function insertSesEvent(o: { id: string; eventType: 'Bounce' | 'Complaint'; receivedAt: string }): Promise<void> {
  await notify.db.execute(sql`
    insert into notification_provider_event
      (provider, provider_event_id, provider_message_id, event_type, result_code, occurred_at, received_at, applied_at)
    values
      ('ses', ${o.id}, ${`ses-${o.id}`}, ${o.eventType}, ${o.eventType === 'Bounce' ? 'Permanent' : 'abuse'},
       ${o.receivedAt}::timestamptz, ${o.receivedAt}::timestamptz, null)
  `);
}

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'f069-t1-notify-cost-admin', max: 3 });
  // 운영과 같은 권한(core_notify)으로 읽는다. 파티션 DDL은 관리자 연결이 한다
  await ensureMonthlyPartitions(admin, fakeClock({ now: PARTITION_NOW }), { table: 'notification_delivery', key: 'timestamptz' });
  notify = createDatabase({ url: await ensureNotifyLogin(admin, pg), applicationName: 'f069-t1-notify-cost', max: 3 });
  ledger = new DrizzleNotifyUsageLedger(notify);

  // 11월 30일 23:59:59 KST — 11월 파티션. 12월 달 비용에는 들지 않는다
  await insertDelivery({ id: 'nov-email', sentAt: '2026-11-30T23:59:59+09:00', channel: 'EMAIL', status: 'SENT' });
  await insertDelivery({ id: 'nov-email-failed', sentAt: '2026-11-30T23:00:00+09:00', channel: 'EMAIL', status: 'FAILED' });
  // 12월 1일 0시 KST — 12월 파티션의 첫 순간
  await insertDelivery({ id: 'dec-email', sentAt: '2026-12-01T00:00:00+09:00', channel: 'EMAIL', status: 'SENT' });
  await insertDelivery({ id: 'dec-sms', sentAt: '2026-12-01T00:00:01+09:00', channel: 'SMS', status: 'SENT' });
  await insertDelivery({ id: 'dec-lms', sentAt: '2026-12-01T00:00:02+09:00', channel: 'LMS', status: 'SENT' });
  // 실패·죽은 행은 제공자가 받지 않았으므로 0원이다
  await insertDelivery({ id: 'dec-lms-failed', sentAt: '2026-12-01T00:00:03+09:00', channel: 'LMS', status: 'FAILED' });
  await insertDelivery({ id: 'dec-sms-dead', sentAt: '2026-12-01T00:00:04+09:00', channel: 'SMS', status: 'DEAD' });
  // 이번 달 안이지만 KST 오늘·UTC 오늘 밖인 행. 달 비용에는 들고 하루 지표에는 들지 않는다
  await insertDelivery({ id: 'dec15-email', sentAt: '2026-12-15T10:00:00+09:00', channel: 'EMAIL', status: 'SENT' });
  await insertDelivery({ id: 'dec15-lms', sentAt: '2026-12-15T10:00:00+09:00', channel: 'LMS', status: 'SENT' });

  // 24시간 SES 평판: 11월 30일 23:00 KST와 12월 1일 00:10 KST는 창 안, 11월 29일은 창 밖이다
  await insertSesEvent({ id: 'bounce-inside', eventType: 'Bounce', receivedAt: '2026-11-30T23:00:00+09:00' });
  await insertSesEvent({ id: 'complaint-inside', eventType: 'Complaint', receivedAt: '2026-12-01T00:10:00+09:00' });
  await insertSesEvent({ id: 'bounce-outside', eventType: 'Bounce', receivedAt: '2026-11-29T23:00:00+09:00' });
}, 180_000);

afterAll(async () => {
  await Promise.allSettled([notify?.close(), admin?.close()]);
  pg?.stop();
});

const window = (): NotifyUsageWindow => {
  const month = notifyMonthRangeKst(NOW);
  const utcDay = notifyUtcDayRange(NOW);
  const kstDay = notifyKstDayRange(NOW);
  return {
    monthStart: month.start,
    monthEnd: month.end,
    utcDayStart: utcDay.start,
    kstDayStart: kstDay.start,
    now: new Date(NOW),
    balanceAt: new Date(BALANCE_AT),
  };
};

describe('F-06-9 N-T32 ⑪ 실제 PostgreSQL 알림 원장 비용', () => {
  test('N-T32 ⑪ KST 달 경계·채널(LMS 포함)·SENT만 세어 원장 비용을 돌려주고 현재 달 파티션만 읽는다', async () => {
    const w = window();
    // 경계 자체를 먼저 고정한다: 12월 1일 0시 KST는 UTC로 11월 30일 15시다
    expect(w.monthStart).toEqual(new Date('2026-12-01T00:00:00+09:00'));
    expect(w.monthEnd).toEqual(new Date('2027-01-01T00:00:00+09:00'));
    expect(w.utcDayStart).toEqual(new Date('2026-11-30T00:00:00.000Z'));
    expect(w.kstDayStart).toEqual(new Date('2026-12-01T00:00:00+09:00'));

    const snap = await ledger.read(w);
    // 11월 30일 23:59:59 KST와 FAILED·DEAD는 12월 달 비용에 없다. LMS는 SMS와 따로 센다
    expect(snap.monthByChannel.EMAIL).toBe(2);
    expect(snap.monthByChannel.SMS).toBe(1);
    expect(snap.monthByChannel.LMS).toBe(2);
    expect(snap.monthByChannel.ALIMTALK ?? 0).toBe(0);
    expect(
      (snap.monthByChannel.EMAIL ?? 0) + (snap.monthByChannel.SMS ?? 0) + (snap.monthByChannel.LMS ?? 0) + (snap.monthByChannel.ALIMTALK ?? 0),
    ).toBe(5);
    // SES 쿼터는 UTC 하루: 11월 30일 23:59:59 KST(14:59:59Z)와 12월 1일 0시 KST(15:00:00Z)가 모두
    // UTC 11월 30일 안이다. 다음 UTC 하루는 12월 1일 00:00Z = 09:00 KST에 시작한다
    expect(snap.emailUtcDay).toBe(2);
    // 24시간 창은 경계의 두 이메일을 모두 넣는다
    expect(snap.email24h).toBe(2);
    // Solapi 일일 한도는 KST 하루: SMS 1 + LMS 1, FAILED는 없다
    expect(snap.textKstDay).toBe(2);
    // 잔액 확인 시각(12월 1일 0시 KST) 뒤 보낸 문자만 뺀다
    expect(snap.textSinceBalance).toBe(2);
    expect(snap.sesBounce24h).toBe(1);
    expect(snap.sesComplaint24h).toBe(1);

    // 12월 비용: 이메일 2통(0.224원×2) + SMS 18원 + LMS 45원×2 = 108.448원
    expect(notifyCostKrwOfCounts(snap.monthByChannel, 1400)).toBeCloseTo(108.448, 10);

    // 현재 달 파티션만 훑는다. 파티션을 만들었으므로 12월 파티션이 플랜에 보이고 11월 파티션은 빠진다
    const explained = await notify.db.execute(sql`
      explain (costs off)
      select channel, count(*)::int
      from notification_delivery
      where status = 'SENT'
        and sent_at >= '2026-12-01T00:00:00+09:00'::timestamptz
        and sent_at < '2027-01-01T00:00:00+09:00'::timestamptz
      group by channel
    `);
    const plan = (explained as unknown as { rows: Record<string, string>[] }).rows.map((r) => Object.values(r)[0]).join('\n');
    expect(plan).toContain('notification_delivery_p202612');
    expect(plan, '11월 파티션은 KST 달 범위 밖이라 읽지 않는다').not.toContain('notification_delivery_p202611');
  });

  test('N-T32 ⑪-b 달 경계의 아래·위를 가른다: 11월 30일 23:59:59 KST는 11월, 12월 1일 0시 KST는 12월이다', async () => {
    const nov = notifyMonthRangeKst(Date.parse('2026-11-30T23:59:59+09:00'));
    const dec = notifyMonthRangeKst(Date.parse('2026-12-01T00:00:00+09:00'));
    expect(nov).toEqual({ start: new Date('2026-11-01T00:00:00+09:00'), end: new Date('2026-12-01T00:00:00+09:00') });
    expect(dec).toEqual({ start: new Date('2026-12-01T00:00:00+09:00'), end: new Date('2027-01-01T00:00:00+09:00') });
    // 24시간과 하루 경계는 서로 바뀌지 않는다
    expect(notifyUtcDayRange(NOW).start).toEqual(new Date('2026-11-30T00:00:00.000Z'));
    expect(notifyKstDayRange(NOW).start).toEqual(new Date('2026-12-01T00:00:00+09:00'));
    expect(notifyKstDayRange(NOW).start.getTime() - notifyUtcDayRange(NOW).start.getTime()).toBe(15 * HOUR);
    expect(notifyKstDayRange(NOW).end.getTime() - notifyKstDayRange(NOW).start.getTime()).toBe(24 * HOUR);
    expect(notifyMonthRangeKst(NOW).end.getTime() - notifyMonthRangeKst(NOW).start.getTime()).toBe(31 * 24 * HOUR);
    // KST 상수는 시험의 경계 계산이 9시간인지 확인한다(정본 notify-cost.ts와 같은 값)
    expect(KST).toBe(9 * HOUR);
  });
});
