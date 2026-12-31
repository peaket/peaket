// 매표소가 예매번호로 온라인 주문을 찾는다(ADR-0708). 이름과 번호는 견주는 쪽만 쓰고, 이 파일은 로그에 남기지 않는다.
import type { Database } from '@peaket/platform';

interface BookedOrderRow {
  order_id: string;
  buyer_name: string | null;
  buyer_phone: string | null;
  seat_id: string;
  unit_price: number;
}

export class DrizzleBookedOrders {
  constructor(private readonly database: Database) {}

  /** 그 회차의 주문과 좌석마다 산 값. 없으면 undefined */
  async find(q: { readonly eventId: string; readonly bookingNumber: string }) {
    const { rows } = await this.database.pool.query<BookedOrderRow>(
      `select o.id as order_id, o.buyer_name, o.buyer_phone, i.seat_id, i.unit_price
         from purchase_order o join order_item i on i.order_id = o.id
        where o.booking_no = $1 and o.event_id = $2::uuid
        order by i.line_no`,
      [q.bookingNumber, q.eventId],
    );
    const [order] = rows;
    if (!order) return undefined;
    return {
      orderId: order.order_id,
      ...(order.buyer_name === null ? {} : { buyerName: order.buyer_name }),
      ...(order.buyer_phone === null ? {} : { buyerPhone: order.buyer_phone }),
      prices: new Map(rows.map((r) => [r.seat_id, r.unit_price])),
    };
  }
}
