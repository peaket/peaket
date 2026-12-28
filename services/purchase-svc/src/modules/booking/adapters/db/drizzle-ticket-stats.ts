// 표 수 조회의 purchase DB 어댑터(R-T16 ⑯, F-07-16 G-1, ADR-0434 결정 6).
// - 판매 표 수: 그날 order_event에 APPROVED가 생긴 주문의 seat_sale 행 수(주문이 여러 표여도 표마다 하나).
//   seat_sale의 지금 상태가 RETURNED여도 그 주문이 그날 승인됐으면 판 날의 판매로 센다.
// - 환급 표 수: 그날 order_cancellation.status_changed_at이 든 status=REFUNDED 행 수(한 행이 표 하나).
// - 매표소 표(ADR-0648): 온라인 주문이 없으므로 판 시각(walkup_sale.sold_at)과 취소 시각(canceled_at, 환불이 끝난 것만)으로 따로 센다.
//   금액은 결제사와 맞춘 원장에서 오므로 여기서 빠지면 금액과 장수가 어긋난 채 나간다(docs/features/box-office.md §6.3).
// 두 쿼리 모두 KST 하루 [00:00, 다음 날 00:00)을 UTC Date 두 값으로 넘긴다.
import type { Database } from '@peaket/platform';
import { kstDayRange } from '../../domain/ticket-stats.js';

interface Row {
  event_id: string;
  n: string | number;
}

const count = (row: Row): number => {
  const n = Number(row.n);
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('표 수가 범위를 벗어났다');
  return n;
};

export class DrizzleTicketStats {
  constructor(private readonly o: { database: Database }) {}

  async sold(reportDate: string): Promise<ReadonlyMap<string, number>> {
    const { from, to } = kstDayRange(reportDate);
    const r = await this.o.database.pool.query<Row>(
      `select event_id::text as event_id, sum(n)::bigint as n from (
       select ss.event_id, count(*) as n
         from seat_sale ss
        where exists (
          select 1
            from order_event oe
           where oe.order_id = ss.order_id
             and oe.to_status = 'APPROVED'
             and oe.occurred_at >= $1 and oe.occurred_at < $2
        )
        group by ss.event_id
       union all
       select s.event_id, count(*)
         from walkup_sale s join walkup_sale_item i on i.sale_id = s.id
        where s.sold_at >= $1 and s.sold_at < $2
        group by s.event_id) t group by event_id`,
      [from, to],
    );
    return new Map(r.rows.map((row) => [row.event_id, count(row)]));
  }

  async refunded(reportDate: string): Promise<ReadonlyMap<string, number>> {
    const { from, to } = kstDayRange(reportDate);
    const r = await this.o.database.pool.query<Row>(
      `select event_id::text as event_id, sum(n)::bigint as n from (
       select o.event_id, count(*) as n
         from order_cancellation oc
         join purchase_order o on o.id = oc.order_id
        where oc.status = 'REFUNDED'
          and oc.status_changed_at >= $1 and oc.status_changed_at < $2
        group by o.event_id
       union all
       select s.event_id, count(*)
         from walkup_sale s join walkup_sale_item i on i.sale_id = s.id
        where s.refund_status = 'DONE' and s.canceled_at >= $1 and s.canceled_at < $2
        group by s.event_id) t group by event_id`,
      [from, to],
    );
    return new Map(r.rows.map((row) => [row.event_id, count(row)]));
  }
}
