// F-04-15 관련 주문 확인 어댑터: purchase DB에서 예매번호와 계정으로 주문의 최소 칸(주문·회차·상태·등급별 매수)만 읽는다.
// 이름·전화번호·좌석 ID·결제 수단은 읽지 않는다. 없는 주문과 남의 주문은 같은 undefined다.
import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { OrderStatus } from '../../domain/order.js';
import type { OrderLookupReader, OrderLookupView } from '../../domain/ports.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BOOKING_NO = /^\d{13}$/;

interface HeadRow {
  id: string;
  booking_no: string | null;
  event_id: string;
  status: string;
}

interface TierRow {
  tier: string;
  quantity: number;
}

export class DrizzleOrderLookup implements OrderLookupReader {
  constructor(private readonly db: Database) {}

  async findByNumber(bookingNo: string, accountId: string): Promise<OrderLookupView | undefined> {
    if (!BOOKING_NO.test(bookingNo) || !UUID.test(accountId)) return undefined;
    const head = await this.db.db.execute(sql`
      select id, booking_no, event_id, status
      from purchase_order
      where booking_no = ${bookingNo} and account_id = ${accountId}::uuid
      limit 1`);
    const row = (head as unknown as { rows: HeadRow[] }).rows[0];
    if (!row || row.booking_no === null) return undefined;
    const items = await this.db.db.execute(sql`
      select tier, count(*)::int as quantity
      from order_item
      where order_id = ${row.id}::uuid
      group by tier
      order by tier`);
    const tiers = (items as unknown as { rows: TierRow[] }).rows.map((t) => ({ tierId: t.tier, quantity: Number(t.quantity) }));
    return {
      orderId: row.id,
      bookingNo: row.booking_no,
      eventId: row.event_id,
      status: row.status as OrderStatus,
      itemCount: tiers.reduce((n, t) => n + t.quantity, 0),
      tiers,
    };
  }
}
