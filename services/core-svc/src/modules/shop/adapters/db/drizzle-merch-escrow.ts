// 결제대금예치 맞추기의 PostgreSQL 저장소(core_app, ADR-0632).
import { sql } from 'drizzle-orm';
import type { Database } from '@peaket/platform';
import type { EscrowDue, EscrowShipment, EscrowUpdate, MerchEscrowStore } from '../../domain/merch-escrow.js';
import { trackingPartsOf } from '../../domain/merch-partner.js';

type Row = Record<string, unknown>;
const rowsOf = (r: { rows: unknown[] }): Row[] => r.rows as Row[];

export class DrizzleMerchEscrowStore implements MerchEscrowStore {
  constructor(private readonly db: Database) {}

  async due(nowMs: number, limit: number): Promise<EscrowDue[]> {
    const now = new Date(nowMs);
    const r = await this.db.db.execute(sql`
      select o.id, coalesce((
        select json_agg(json_build_object('itemId', i.id, 'productId', i.product_id, 'tracking', i.tracking_no, 'shippedAtMs', (extract(epoch from i.shipped_at) * 1000)::bigint) order by i.id)
        from merch_order_item i where i.order_id = o.id and i.tracking_no is not null and i.shipped_at is not null), '[]'::json) as shipped
      from merch_order o
      where o.pg_store = 'ESCROW' and o.status = 'PAID' and o.purchase_confirmed_at is null and (o.escrow or o.escrow_checked_at is null) and (o.escrow_next_at is null or o.escrow_next_at <= ${now})
        and exists (select 1 from merch_order_item i where i.order_id = o.id and i.status not in ('CANCELLED', 'REFUNDED'))
      order by o.escrow_next_at nulls first, o.id limit ${limit}`);
    return rowsOf(r).map((o) => ({ orderId: String(o.id), shipments: (o.shipped as ShippedRow[]).flatMap(shipmentOf) }));
  }

  async apply(orderId: string, u: EscrowUpdate, nowMs: number): Promise<void> {
    const now = new Date(nowMs);
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`
        update merch_order set escrow = ${u.escrow}, escrow_checked_at = coalesce(escrow_checked_at, ${now}), purchase_confirmed_at = coalesce(purchase_confirmed_at, ${u.confirmedAt}), escrow_next_at = ${u.nextAt}
        where id = ${orderId}`);
      // 그사이 반품을 요청했거나 취소한 항목의 상태는 바꾸지 않고, 받은 때만 적는다
      for (const d of u.delivered) {
        await tx.execute(sql`
          update merch_order_item set delivered_at = ${d.at}, status = case when status = 'SHIPPED' then 'DELIVERED' else status end
          where id = ${d.itemId} and order_id = ${orderId} and delivered_at is null`);
      }
    });
  }

  async postpone(orderId: string, untilMs: number): Promise<void> {
    await this.db.db.execute(sql`update merch_order set escrow_next_at = ${new Date(untilMs)} where id = ${orderId}`);
  }
}

interface ShippedRow {
  readonly itemId: string;
  readonly productId: string;
  readonly tracking: string;
  readonly shippedAtMs: number;
}

/** 저장 칸은 `택배사:번호`다. 택배사가 없는 옛 줄은 결제사에 알릴 수 없다 */
export function shipmentOf(r: ShippedRow): EscrowShipment[] {
  const { carrier, number } = trackingPartsOf(r.tracking);
  return carrier && number ? [{ itemId: r.itemId, productId: r.productId, carrier, trackingNumber: number, shippedAtMs: Number(r.shippedAtMs) }] : [];
}
