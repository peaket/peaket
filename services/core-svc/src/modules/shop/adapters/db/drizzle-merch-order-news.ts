import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { DEPOSIT_GRACE_MS, legacyOrderNumberOf } from '../../domain/merch-order.js';
import type { MerchOrderNews, MerchOrderNewsStore, MerchReturnRequest } from '../../domain/merch-order-news.js';

interface Row {
  order_id: string;
  account_id: string;
  result: MerchOrderNews['result'];
  amount: number | null;
  reserved_until: Date | string | null;
  tracking_no: string | null;
  seller_name: string | null;
}

export class DrizzleMerchOrderNews implements MerchOrderNewsStore {
  constructor(private readonly db: Database) {}

  async since(sinceMs: number, limit: number): Promise<readonly MerchOrderNews[]> {
    const since = new Date(sinceMs);
    const { rows } = await this.db.db.execute(sql`
      select n.*, pr.legal_name as seller_name from (
        select o.id as order_id, o.account_id, o.promoter_id, 'PAID' as result, o.amount, null::timestamptz as reserved_until, null::text as tracking_no, o.paid_at as at
          from merch_order o where o.status = 'PAID' and o.paid_at >= ${since}
        union all
        select o.id, o.account_id, o.promoter_id, 'DEPOSIT_REQUESTED', o.amount, o.stock_reserved_until, null, o.ordered_at
          from merch_order o where o.status = 'AWAITING_DEPOSIT' and o.ordered_at >= ${since}
        union all
        -- 한 송장으로 함께 보낸 상품들은 소식 하나다
        select o.id, o.account_id, o.promoter_id, 'SHIPPED', null, null, i.tracking_no, min(i.shipped_at)
          from merch_order_item i join merch_order o on o.id = i.order_id
         where i.shipped_at >= ${since} and i.tracking_no is not null
         group by o.id, i.tracking_no
      ) n join promoter pr on pr.id = n.promoter_id
      where n.account_id is not null order by n.at limit ${limit}`);
    return (rows as unknown as Row[]).map((r) => ({
      orderId: r.order_id,
      accountId: r.account_id,
      result: r.result,
      ...(r.amount === null ? {} : { amount: Number(r.amount) }),
      // 재고는 입금 기한이 지난 뒤에도 조금 더 쥐므로 그만큼 뺀 때가 입금 기한이다
      ...(r.reserved_until === null ? {} : { dueAt: new Date(new Date(r.reserved_until).getTime() - DEPOSIT_GRACE_MS).toISOString() }),
      ...(r.tracking_no === null ? {} : { trackingNo: r.tracking_no }),
      ...(r.seller_name === null ? {} : { sellerName: r.seller_name }),
    }));
  }

  async returnsRequestedSince(sinceMs: number, limit: number): Promise<readonly MerchReturnRequest[]> {
    const { rows } = await this.db.db.execute(sql`
      select o.id, o.order_number, o.promoter_id, i.return_requested_at
        from merch_order_item i join merch_order o on o.id = i.order_id
       where i.return_requested_at >= ${new Date(sinceMs)} and not i.ticket_linked
       group by o.id, i.return_requested_at
       order by i.return_requested_at limit ${limit}`);
    return (rows as unknown as { id: string; order_number: string | null; promoter_id: string; return_requested_at: Date | string }[]).map((r) => ({
      orderId: r.id,
      orderNumber: r.order_number ?? legacyOrderNumberOf(r.id),
      promoterId: r.promoter_id,
      requestedAt: new Date(r.return_requested_at),
    }));
  }
}
