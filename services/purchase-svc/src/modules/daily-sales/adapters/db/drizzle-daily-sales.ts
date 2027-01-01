// 날짜별 판매표의 purchase DB 읽기(ADR-0720 결정 3). 한 좌석이 팔린 때와 판매에서 빠진 때를 저마다 한 번씩 세므로
// 판매에서 취소를 뺀 수가 지금 팔린 좌석(seat_sale SOLD)과 같다. 회차가 취소되면 좌석은 팔린 채로 두고 여기서는 취소로 센다.
// - 온라인 판매: 주문이 승인(APPROVED)된 때. 입금이 되돌려졌다가(T21) 다시 승인되면 취소 하나와 판매 하나가 더해진다
// - 온라인 취소: 표의 취소를 받은 때(무효로 끝낸 취소는 뺀다), 발권하지 못해 돌려준 주문은 좌석을 되돌린 때
// - 매표소: 판 때와 취소한 때
// - 금액은 좌석마다 팔 때의 가격이다. 날짜는 한국 시각이다
import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { DailySalesReader, DailySalesRow } from '../../domain/daily-sales.js';

interface Row extends Record<string, unknown> {
  readonly date: string;
  readonly sold_count: string;
  readonly sold_amount: string;
  readonly canceled_count: string;
  readonly canceled_amount: string;
  readonly invitation_issued_count: string;
  readonly invitation_ended_count: string;
}

export class DrizzleDailySales implements DailySalesReader {
  constructor(private readonly o: { readonly database: Database }) {}

  async read(eventId: string): Promise<readonly DailySalesRow[]> {
    const { rows } = await this.o.database.db.execute<Row>(sql`
      with item as (
        select i.order_id, i.ticket_id, i.unit_price
          from seat_sale s join order_item i on i.order_id = s.order_id and i.seat_id = s.seat_id
         where s.event_id = ${eventId}::uuid and s.channel = 'ONLINE'
      ), walkup as (
        select w.sold_at, w.canceled_at, i.unit_price
          from walkup_sale w join walkup_sale_item i on i.sale_id = w.id
         where w.event_id = ${eventId}::uuid and w.sold_at is not null
      ), fact (at, kind, price) as (
        select e.occurred_at, case when e.to_status = 'APPROVED' then 'SOLD' else 'CANCELED' end, item.unit_price
          from item join order_event e on e.order_id = item.order_id and (e.to_status = 'APPROVED' or e.cause = 'T21')
        union all
        select c.created_at, 'CANCELED', item.unit_price
          from item join order_cancellation c on c.order_id = item.order_id and c.ticket_id = item.ticket_id and c.status <> 'VOIDED'
        union all
        select coalesce(c.seats_returned_at, c.canceled_at), 'CANCELED', item.unit_price
          from item join order_compensation c on c.order_id = item.order_id and c.status = 'COMPENSATED'
         where c.seats_returned_at is not null or c.reason = 'EVENT_CANCELLED'
        union all select sold_at, 'SOLD', unit_price from walkup
        union all select canceled_at, 'CANCELED', unit_price from walkup where canceled_at is not null
        union all select issued_at, 'INVITED', 0 from invitation where event_id = ${eventId}::uuid and issued_at is not null
        union all select ended_at, 'INVITATION_ENDED', 0 from invitation where event_id = ${eventId}::uuid and issued_at is not null and ended_at is not null
      )
      select to_char(at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as date,
             count(*) filter (where kind = 'SOLD') as sold_count, coalesce(sum(price) filter (where kind = 'SOLD'), 0) as sold_amount,
             count(*) filter (where kind = 'CANCELED') as canceled_count, coalesce(sum(price) filter (where kind = 'CANCELED'), 0) as canceled_amount,
             count(*) filter (where kind = 'INVITED') as invitation_issued_count, count(*) filter (where kind = 'INVITATION_ENDED') as invitation_ended_count
        from fact group by 1 order by 1`);
    return rows.map((r) => ({
      date: r.date,
      soldCount: Number(r.sold_count),
      soldAmount: Number(r.sold_amount),
      canceledCount: Number(r.canceled_count),
      canceledAmount: Number(r.canceled_amount),
      invitationIssuedCount: Number(r.invitation_issued_count),
      invitationEndedCount: Number(r.invitation_ended_count),
    }));
  }
}
