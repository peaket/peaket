// 팬 상품 공개 저장소의 메모리 어댑터(단위·HTTP 시험과 개발). DrizzlePublicProductStore와 같은 규칙을 쓴다.
// 상품 행은 파트너가 쓰는 MemoryProductStore를 그대로 읽고, 판매자 신원정보·연결 회차 시작은 시험이 채운다.
import type { PublicProductFilter, PublicProductPage, PublicProductStore } from '../domain/ports.js';
import { decodeProductCursor, encodeProductCursor } from '../domain/product-cursor.js';
import type { ProductRecord } from '../domain/product.js';
import type { PublicProductRecord, SellerRecord } from '../domain/shop-product.js';
import { MemoryProductStore } from './memory-product-store.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class MemoryPublicProductStore implements PublicProductStore {
  /** 판매자 공개 신원정보(promoter). 시험이 채운다 */
  readonly sellers = new Map<string, SellerRecord>();
  /** 연결 회차(event.starts_at). 시험이 채운다 */
  readonly eventStarts = new Map<string, Date>();

  constructor(private readonly products: MemoryProductStore) {}

  async listPublic(filter: PublicProductFilter): Promise<PublicProductPage> {
    if (filter.linkedEventId !== undefined && !UUID.test(filter.linkedEventId)) return { items: [], nextCursor: null };
    const linkedEventId = filter.linkedEventId?.toLowerCase();
    const cursor = filter.cursor ? decodeProductCursor(filter.cursor) : undefined;
    let rows = [...this.products.rows.values()]
      .filter((p) => p.status === 'PUBLISHED')
      .filter((p) => filter.type === undefined || p.type === filter.type)
      .filter((p) => linkedEventId === undefined || p.linkedEventId === linkedEventId)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || b.productId.localeCompare(a.productId))
      .map((p) => this.#record(p))
      .filter((r): r is PublicProductRecord => r !== undefined);
    if (cursor) rows = rows.filter((r) => r.product.updatedAt.getTime() < cursor.at || (r.product.updatedAt.getTime() === cursor.at && r.product.productId < cursor.id));
    const page = rows.slice(0, filter.limit + 1);
    const items = page.slice(0, filter.limit);
    return { items, nextCursor: page.length > filter.limit ? encodeProductCursor(items[items.length - 1]!.product) : null };
  }

  async findPublic(productId: string): Promise<PublicProductRecord | undefined> {
    if (!UUID.test(productId)) return undefined;
    const p = this.products.rows.get(productId.toLowerCase());
    return p?.status === 'PUBLISHED' ? this.#record(p) : undefined;
  }

  #record(p: ProductRecord): PublicProductRecord | undefined {
    const seller = this.sellers.get(p.promoterId);
    if (!seller) return undefined;
    return {
      product: p,
      seller,
      linkedEventStartsAt: p.linkedEventId === null ? null : (this.eventStarts.get(p.linkedEventId) ?? null),
    };
  }
}
