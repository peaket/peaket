// purchase DB 기록에서 최근 5분 홀드 성공·결제 접수 수를 세는 어댑터(F-02-5, ADR-0365 결정 11·16).
// seat_hold.held_at(성공한 홀드), payment_attempt.accepted_at(결제 접수)을 회차·시각 범위로 센다.
// 현재 스키마에는 두 칸이 있어 기록이 없어도 0을 센 값으로 돌려준다. 칸·표가 없는 DB에서는 질의가 던져
// 받는 쪽 PreviewControl 실패(receiver-unavailable)로 이어지며, 이 어댑터는 no-source를 내지 않는다.
import { Inject, Injectable } from '@nestjs/common';
import { DATABASE, type Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { SaleRecordCounter } from '../domain/preview.js';

@Injectable()
export class DrizzleSaleRecordCounter implements SaleRecordCounter {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async count(eventId: string, sinceMs: number): Promise<{ holds?: number; accepts?: number }> {
    const since = new Date(sinceMs);
    const [holds] = (await this.database.db.execute(sql`select count(*)::int as n from seat_hold where event_id = ${eventId} and held_at > ${since}::timestamptz`)).rows as { n: number }[];
    const [accepts] = (
      await this.database.db.execute(sql`
        select count(*)::int as n from payment_attempt a join purchase_order o on o.id = a.order_id
        where o.event_id = ${eventId} and a.accepted_at > ${since}::timestamptz`)
    ).rows as { n: number }[];
    return { ...(holds ? { holds: Number(holds.n) } : {}), ...(accepts ? { accepts: Number(accepts.n) } : {}) };
  }
}
