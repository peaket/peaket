// F-04-15 관련 주문 확인 어댑터: purchase DB에서 예매번호 또는 주문 UUID와 계정으로 주문의 최소 칸(주문·회차·상태·등급별 매수)만 읽는다.
// 이름·전화번호·좌석 ID·결제 수단은 읽지 않는다. 없는 주문과 남의 주문은 같은 undefined다.
// 목록 N+1을 줄이는 배치 읽기는 머리 한 번·항목 한 번, 두 질의로 끝낸다. 문의의 orderRef는 예매번호와 주문 UUID 둘 다 올 수 있다.
import type { Database } from '@peaket/platform';
import type { OrderStatus } from '../../domain/order.js';
import type { OrderLookupReader, OrderLookupView } from '../../domain/ports.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BOOKING_NO = /^\d{13}$/;

type HeadRow = {
  id: string;
  booking_no: string | null;
  event_id: string;
  status: string;
};

type TierRow = {
  order_id: string;
  tier: string;
  quantity: number;
};

export class DrizzleOrderLookup implements OrderLookupReader {
  constructor(private readonly db: Database) {}

  async findByNumber(bookingNo: string, accountId: string): Promise<OrderLookupView | undefined> {
    return (await this.findByNumbers([bookingNo], accountId))[0];
  }

  async findByNumbers(bookingNos: readonly string[], accountId: string): Promise<readonly OrderLookupView[]> {
    if (!UUID.test(accountId)) return [];
    // UUID는 대소문자를 가리지 않지만 DB와 응답은 소문자다. 같은 주문을 두 번 싣지 않도록 주문 ID로 한 번 더 줄인다.
    const refs = [...new Set(bookingNos.map((ref) => (UUID.test(ref) ? ref.toLowerCase() : ref)))].filter((ref) => BOOKING_NO.test(ref) || UUID.test(ref));
    if (refs.length === 0) return [];
    const bookingRefs = refs.filter((ref) => BOOKING_NO.test(ref));
    const orderRefs = refs.filter((ref) => UUID.test(ref));

    const head = await this.db.pool.query<HeadRow>(
      `select id, booking_no, event_id, status
       from purchase_order
       where account_id = $3::uuid and (booking_no = any($1::text[]) or id = any($2::uuid[]))`,
      [bookingRefs, orderRefs, accountId],
    );
    const rows = head.rows.filter((row): row is HeadRow & { booking_no: string } => row.booking_no !== null);
    if (rows.length === 0) return [];

    const items = await this.db.pool.query<TierRow>(
      `select order_id, tier, count(*)::int as quantity
       from order_item
       where order_id = any($1::uuid[])
       group by order_id, tier
       order by order_id, tier`,
      [rows.map((row) => row.id)],
    );
    const tiersOf = new Map<string, { tierId: string; quantity: number }[]>();
    for (const row of items.rows) {
      const tiers = tiersOf.get(row.order_id) ?? [];
      tiers.push({ tierId: row.tier, quantity: Number(row.quantity) });
      tiersOf.set(row.order_id, tiers);
    }

    const byRef = new Map<string, HeadRow & { booking_no: string }>();
    for (const row of rows) {
      byRef.set(row.booking_no, row);
      byRef.set(row.id.toLowerCase(), row);
    }
    const seen = new Set<string>();
    return refs.flatMap((ref) => {
      const row = byRef.get(ref);
      if (!row || seen.has(row.id)) return [];
      seen.add(row.id);
      const tiers = tiersOf.get(row.id) ?? [];
      return [
        {
          orderId: row.id,
          bookingNo: row.booking_no,
          eventId: row.event_id,
          status: row.status as OrderStatus,
          itemCount: tiers.reduce((n, t) => n + t.quantity, 0),
          tiers,
        },
      ];
    });
  }
}
