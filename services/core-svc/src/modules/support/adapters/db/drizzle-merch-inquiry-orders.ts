// core support 문의의 굿즈 주문번호 확인(ADR-0396 결정 7). core 논리 DB의 merch_order·merch_order_item만 읽는다.
// 응답에는 상품 이름·수량·상태만 싣고 이름·전화·주소·배송지·결제 참조는 만들지 않는다.
import { sql } from 'drizzle-orm';
import type { Database } from '@peaket/platform';
import type { MerchInquiryOrders } from '../../domain/ports.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 화면에 보이는 굿즈 주문번호(0070 이전 주문은 M+UUID 앞 12자리, 겹치면 M+md5 앞 12자리를 쓴다) */
const ORDER_NUMBER = /^M[0-9A-Z]{12}$/;
/** 한 번에 확인하는 주문 참조 상한. 문의 목록 한 쪽의 주문을 함께 묻고, 넘는 것은 확인하지 않는다 */
const MAX_REFS = 50;

const STATUS_LABEL: Readonly<Record<string, string>> = {
  CREATED: '결제 확인 중',
  AWAITING_DEPOSIT: '입금 대기',
  PAID: '결제 완료',
  EXPIRED: '주문 만료',
  FAILED: '결제 실패',
};

type Row = {
  id: string;
  order_number: string;
  status: string;
  item_count: number;
  quantity: number;
  first_name: string | null;
};

function summaryOf(row: Row): string {
  const name = row.first_name ?? '굿즈 주문';
  const extra = Number(row.item_count) > 1 ? ` 외 ${Number(row.item_count) - 1}건` : '';
  return `${name}${extra} · ${Number(row.quantity)}개 · ${STATUS_LABEL[row.status] ?? row.status}`;
}

export class DrizzleMerchInquiryOrders implements MerchInquiryOrders {
  constructor(private readonly db: Database) {}

  async resolve(accountId: string, orderRef: string): Promise<{ summary: string } | null> {
    const row = (await this.#rows(accountId, [orderRef]))[0];
    return row ? { summary: summaryOf(row) } : null;
  }

  async resolveMany(accountId: string, orderRefs: readonly string[]): Promise<ReadonlyMap<string, { summary: string }>> {
    const refs = [...new Set(orderRefs.map((ref) => ref.trim()).filter((ref) => ref !== ''))].slice(0, MAX_REFS);
    const rows = await this.#rows(accountId, refs);
    const out = new Map<string, { summary: string }>();
    for (const ref of refs) {
      const key = ref.toLowerCase();
      const row = rows.find((r) => r.order_number.toLowerCase() === key || r.id.toLowerCase() === key);
      if (row) out.set(ref, { summary: summaryOf(row) });
    }
    return out;
  }

  async #rows(accountId: string, refs: readonly string[]): Promise<Row[]> {
    if (!UUID.test(accountId)) return [];
    const numbers = [...new Set(refs.map((ref) => ref.trim().toUpperCase()).filter((ref) => ORDER_NUMBER.test(ref)))];
    const ids = [...new Set(refs.map((ref) => ref.trim().toLowerCase()).filter((ref) => UUID.test(ref)))];
    if (numbers.length === 0 && ids.length === 0) return [];
    const r = await this.db.db.execute(sql`
      select o.id,
        coalesce(o.order_number, 'M' || upper(substr(replace(o.id::text, '-', ''), 1, 12))) as order_number,
        o.status,
        count(i.id)::int as item_count,
        coalesce(sum(i.quantity), 0)::int as quantity,
        (array_agg(i.product_name order by i.id))[1] as first_name
      from merch_order o
      left join merch_order_item i on i.order_id = o.id
      where o.account_id = ${accountId.toLowerCase()}
        and (
          o.order_number = any(${sql.param(numbers)}::text[])
          or o.id = any(${sql.param(ids)}::uuid[])
          -- 0070 이전 주문은 order_number가 비어 있고 화면은 M+UUID 앞 12자리를 보여 준다. 그 값으로도 찾는다.
          or (
            o.order_number is null
            and ('M' || upper(substr(replace(o.id::text, '-', ''), 1, 12))) = any(${sql.param(numbers)}::text[])
          )
        )
      group by o.id
      order by o.ordered_at desc, o.id desc
      limit ${MAX_REFS}`);
    return r.rows as unknown as Row[];
  }
}
