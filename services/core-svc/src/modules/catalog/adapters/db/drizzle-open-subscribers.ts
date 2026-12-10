// 수요 예측의 구독 수 원천(LCH-090 ㉥, ADR-0078 결정 1, ADR-0401 결정 3).
// 정본: '구독 수는 core-svc가 회차별 수만 넘긴다(계정 없음)'. 그 회차의 오픈 알림 신청(kind OPEN) 가운데 ACTIVE인 것만 센다.
// 운영 역할(core_ops) 연결로 읽고, 그 역할은 notification_subscription의 event_id·kind·status 칸만 읽을 수 있다(0071).
// 색인 notification_subscription (event_id, kind, id)를 탄다(docs/data.md 알림 발송 워커 줄).
import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 회차 하나의 오픈 알림 구독 수. 모양이 틀린 ID는 0이다 */
export function openSubscriberCounter(db: Pick<Database, 'db'>): (eventId: string) => Promise<number> {
  return async (eventId) => {
    if (!UUID.test(eventId)) return 0;
    const r = await db.db.execute(sql`
      select count(*)::int as n
        from notification_subscription
       where event_id = ${eventId}::uuid and kind = 'OPEN' and status = 'ACTIVE'`);
    const n = (r.rows[0] as { n?: unknown } | undefined)?.n;
    return typeof n === 'number' ? n : Number(n ?? 0);
  };
}
