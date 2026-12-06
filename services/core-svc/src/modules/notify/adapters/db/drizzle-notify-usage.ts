// F-06-9 GAT-252 T1: 알림 원장(notification_delivery·notification_provider_event)을 읽는 Drizzle 어댑터.
// - core_notify 풀로 읽는다(0046·0065가 SELECT를 준다). status='SENT'만 세고 실패·DEAD·EXPIRED는 0이다 [가정].
// - notification_delivery는 sent_at 월 파티션이라 KST 달 범위가 파티션 하나에 떨어진다. 새 인덱스를 만들지 않는다.
// - 읽기 실패는 그대로 던진다. 부르는 쪽이 0으로 바꾸지 않는다.
import { and, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import type { Database } from '@peaket/platform';
import type { NotifyUsageLedger, NotifyUsageSnapshot, NotifyUsageWindow } from '../../domain/notify-usage.js';
import { notificationDelivery, notificationProviderEvent } from './schema.js';

const HOUR_MS = 60 * 60 * 1000;
const TEXT_CHANNELS = ['ALIMTALK', 'SMS', 'LMS'] as const;

const countOf = sql<number>`count(*)::int`;

export class DrizzleNotifyUsageLedger implements NotifyUsageLedger {
  constructor(private readonly db: Database) {}

  async read(window: NotifyUsageWindow): Promise<NotifyUsageSnapshot> {
    const utcDayEnd = new Date(window.utcDayStart.getTime() + 24 * HOUR_MS);
    const kstDayEnd = new Date(window.kstDayStart.getTime() + 24 * HOUR_MS);
    const since24h = new Date(window.now.getTime() - 24 * HOUR_MS);
    const sent = eq(notificationDelivery.status, 'SENT');

    const [monthRows, emailUtcRows, email24hRows, textKstRows, textSinceRows, sesRows] = await Promise.all([
      // KST 이번 달 SENT를 실제 채널로 나눈다. LMS도 SMS와 따로 센다
      this.db.db
        .select({ channel: notificationDelivery.channel, n: countOf })
        .from(notificationDelivery)
        .where(and(sent, gte(notificationDelivery.sentAt, window.monthStart), lt(notificationDelivery.sentAt, window.monthEnd)))
        .groupBy(notificationDelivery.channel),
      // SES 쿼터: UTC 하루
      this.db.db
        .select({ n: countOf })
        .from(notificationDelivery)
        .where(and(sent, eq(notificationDelivery.channel, 'EMAIL'), gte(notificationDelivery.sentAt, window.utcDayStart), lt(notificationDelivery.sentAt, utcDayEnd))),
      // SES 반송·스팸 분모: 최근 24시간
      this.db.db
        .select({ n: countOf })
        .from(notificationDelivery)
        .where(and(sent, eq(notificationDelivery.channel, 'EMAIL'), gte(notificationDelivery.sentAt, since24h), lte(notificationDelivery.sentAt, window.now))),
      // Solapi 일일 한도: KST 하루
      this.db.db
        .select({ n: countOf })
        .from(notificationDelivery)
        .where(
          and(
            sent,
            inArray(notificationDelivery.channel, [...TEXT_CHANNELS]),
            gte(notificationDelivery.sentAt, window.kstDayStart),
            lt(notificationDelivery.sentAt, kstDayEnd),
          ),
        ),
      // 잔액 차감: 확인 시각 뒤에 지금까지 보낸 문자만. 미래 시각 행은 달 비용에만 든다
      window.balanceAt
        ? this.db.db
            .select({ n: countOf })
            .from(notificationDelivery)
            .where(
              and(
                sent,
                inArray(notificationDelivery.channel, [...TEXT_CHANNELS]),
                gte(notificationDelivery.sentAt, window.balanceAt),
                lte(notificationDelivery.sentAt, window.now),
              ),
            )
        : Promise.resolve([{ n: 0 }]),
      // SES 평판 사건: received_at 기준 최근 24시간. Bounce·Complaint만
      this.db.db
        .select({ eventType: notificationProviderEvent.eventType, n: countOf })
        .from(notificationProviderEvent)
        .where(
          and(
            eq(notificationProviderEvent.provider, 'ses'),
            inArray(notificationProviderEvent.eventType, ['Bounce', 'Complaint']),
            gte(notificationProviderEvent.receivedAt, since24h),
            lte(notificationProviderEvent.receivedAt, window.now),
          ),
        )
        .groupBy(notificationProviderEvent.eventType),
    ]);

    const monthByChannel: Partial<Record<'EMAIL' | 'ALIMTALK' | 'SMS' | 'LMS', number>> = {};
    for (const row of monthRows) {
      if (row.channel === 'EMAIL' || row.channel === 'ALIMTALK' || row.channel === 'SMS' || row.channel === 'LMS') monthByChannel[row.channel] = row.n;
    }
    const sesCount = (type: string): number => sesRows.find((r) => r.eventType === type)?.n ?? 0;

    return {
      monthByChannel,
      emailUtcDay: emailUtcRows[0]?.n ?? 0,
      email24h: email24hRows[0]?.n ?? 0,
      textKstDay: textKstRows[0]?.n ?? 0,
      ...(window.balanceAt ? { textSinceBalance: textSinceRows[0]?.n ?? 0 } : {}),
      sesBounce24h: sesCount('Bounce'),
      sesComplaint24h: sesCount('Complaint'),
    };
  }
}
