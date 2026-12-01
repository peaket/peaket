// 팬 상품 공개 저장소의 Drizzle 어댑터(openapi listShopProducts·getShopProduct, FR-015, SCR-015).
// core_app 읽기 역할로 product·product_stock·promoter·event를 한 번에 읽는다(product의 product_app_read 정책은 모두 허용, 0014).
// 게시(PUBLISHED)한 행만 주고, 판매자 내부 값(promoter_id·commission_rate_bp·return_address)은 응답 투영에서 뺀다.
// 테넌트 트랜잭션을 열지 않는다: 공개 경로이고 RLS 정책이 core_app에 읽기를 허용한다.
import type { Database } from '@peaket/platform';
import type { PublicProductFilter, PublicProductPage, PublicProductStore } from '../../domain/ports.js';
import { decodeProductCursor, encodeProductCursor } from '../../domain/product-cursor.js';
import type { Fulfillment, ProductRecord } from '../../domain/product.js';
import type { PublicProductRecord, SellerRecord } from '../../domain/shop-product.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Row {
  id: string;
  promoter_id: string;
  type: string;
  schema_version: number;
  name: string;
  status: string;
  price: number;
  shipping_fee: number | null;
  return_shipping_fee: number | null;
  return_address: string | null;
  limited_qty: number | null;
  transferable: boolean;
  ticket_linked: boolean;
  linked_event_id: string | null;
  fulfillments: string[];
  sale_starts_at: Date | string | null;
  sale_ends_at: Date | string | null;
  commission_rate_bp: number | null;
  attributes: Record<string, unknown> | null;
  version: number;
  published_at: Date | string | null;
  updated_at: Date | string;
  stock: number | null;
  legal_name: string;
  representative: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  business_reg_no: string | null;
  mail_order_report_no: string | null;
  exemption_basis: string | null;
  linked_event_starts_at: Date | string | null;
}

// 판매자(promoter)는 상품을 게시한 파트너이고 늘 있어야 한다. 없으면 공개하지 않는다(inner join).
// product_stock은 한정 상품만 행이 있어 left join한다(0014, docs/data.md product_stock).
const SELECT = `
  select p.id, p.promoter_id, p.type, p.schema_version, p.name, p.status, p.price,
         p.shipping_fee, p.return_shipping_fee, p.return_address, p.limited_qty,
         p.transferable, p.ticket_linked, p.linked_event_id, p.fulfillments,
         p.sale_starts_at, p.sale_ends_at, p.commission_rate_bp, p.attributes,
         p.version, p.published_at, p.updated_at,
         s.stock,
         pr.legal_name, pr.representative, pr.address, pr.phone, pr.email,
         pr.business_reg_no, pr.mail_order_report_no, pr.exemption_basis,
         e.starts_at as linked_event_starts_at
    from product p
    join promoter pr on pr.id = p.promoter_id
    left join product_stock s on s.product_id = p.id
    left join event e on e.id = p.linked_event_id`;

// 거르기는 모두 매개변수다. 없는 거르기는 null로 보내 `($1 is null or …)`로 건너뛴다(값을 SQL 글자에 잇지 않는다, ADR-0037).
const LIST_SQL = `${SELECT}
   where p.status = 'PUBLISHED'
     and ($1::text is null or p.type = $1)
     and ($2::uuid is null or p.linked_event_id = $2)
     and ($3::timestamptz is null or p.updated_at < $3 or (p.updated_at = $3 and p.id < $4::uuid))
   order by p.updated_at desc, p.id desc
   limit $5`;

const FIND_SQL = `${SELECT} where p.id = $1::uuid and p.status = 'PUBLISHED' limit 1`;

export class DrizzlePublicProductStore implements PublicProductStore {
  constructor(private readonly db: Database) {}

  async listPublic(filter: PublicProductFilter): Promise<PublicProductPage> {
    // UUID가 아닌 연결 회차는 어떤 상품과도 같지 않다. 잘못된 값을 uuid 칸에 캐스팅해 500이 되지 않게 빈 쪽으로 답한다.
    if (filter.linkedEventId !== undefined && !UUID.test(filter.linkedEventId)) return { items: [], nextCursor: null };
    const cursor = filter.cursor ? decodeProductCursor(filter.cursor) : undefined;
    const params: unknown[] = [
      filter.type ?? null,
      filter.linkedEventId?.toLowerCase() ?? null,
      cursor ? new Date(cursor.at) : null,
      cursor?.id ?? null,
      filter.limit + 1,
    ];
    const r = await this.db.pool.query<Row>(LIST_SQL, params);
    const items = r.rows.slice(0, filter.limit).map(toPublicRecord);
    return { items, nextCursor: r.rows.length > filter.limit ? encodeProductCursor(items[items.length - 1]!.product) : null };
  }

  async findPublic(productId: string): Promise<PublicProductRecord | undefined> {
    if (!UUID.test(productId)) return undefined;
    const r = await this.db.pool.query<Row>(FIND_SQL, [productId.toLowerCase()]);
    return r.rows[0] ? toPublicRecord(r.rows[0]) : undefined;
  }
}

function toPublicRecord(r: Row): PublicProductRecord {
  const seller: SellerRecord = {
    promoterId: r.promoter_id,
    legalName: r.legal_name,
    representative: r.representative,
    address: r.address,
    phone: r.phone,
    email: r.email,
    businessRegNo: r.business_reg_no,
    mailOrderReportNo: r.mail_order_report_no,
    exemptionBasis: r.exemption_basis,
  };
  const product: ProductRecord = {
    productId: r.id,
    promoterId: r.promoter_id,
    type: r.type,
    name: r.name,
    status: r.status as ProductRecord['status'],
    price: r.price,
    shippingFee: r.shipping_fee,
    returnShippingFee: r.return_shipping_fee,
    returnAddress: r.return_address,
    limitedQty: r.limited_qty,
    stock: r.limited_qty === null ? null : (r.stock ?? 0),
    schemaVersion: r.schema_version,
    transferable: r.transferable,
    ticketLinked: r.ticket_linked,
    linkedEventId: r.linked_event_id,
    fulfillments: r.fulfillments as Fulfillment[],
    saleStartsAt: dateOrNull(r.sale_starts_at),
    saleEndsAt: dateOrNull(r.sale_ends_at),
    commissionRateBp: r.commission_rate_bp,
    attributes: r.attributes ?? {},
    version: r.version,
    publishedAt: dateOrNull(r.published_at),
    updatedAt: dateOf(r.updated_at),
  };
  return { product, seller, linkedEventStartsAt: dateOrNull(r.linked_event_starts_at) };
}

/** node-postgres는 timestamptz를 Date로 주지만, 어댑터를 바꿔도 깨지지 않게 글자도 받는다 */
function dateOf(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function dateOrNull(value: Date | string | null): Date | null {
  return value === null ? null : dateOf(value);
}
