// shop 메모리 저장소(단위 시험·개발). Drizzle과 같은 포트를 쓴다.
import { timingSafeEqual } from 'node:crypto';
import { idempotencyKeyReused, type IdempotencyRequest } from '@peaket/platform';
import type { ProductListPage, ProductStore, StockChange } from '../domain/ports.js';
import { decodeProductCursor, encodeProductCursor } from '../domain/product-cursor.js';
import { applySlotChange, NO_SLOT_CHANGE, type PickupEvent, type PickupSlotChange } from '../domain/pickup-slot.js';
import type { ProductFilter, ProductRecord } from '../domain/product.js';

export class MemoryProductStore implements ProductStore {
  readonly rows = new Map<string, ProductRecord>();
  readonly #answers = new Map<string, { requestHash: Buffer; answer: string }>();

  // 정렬은 수정 시각 내림차순, 같으면 상품 ID 내림차순이다. 커서는 그 두 값을 함께 담아
  // 같은 시각의 상품이 페이지 경계에서 빠지거나 겹치지 않게 한다.
  async list(promoterId: string, filter: ProductFilter): Promise<ProductListPage> {
    const cursor = filter.cursor ? decodeProductCursor(filter.cursor) : undefined;
    let rows = [...this.rows.values()]
      .filter((p) => p.promoterId === promoterId)
      .filter((p) => filter.ticketLinked === undefined || p.ticketLinked === filter.ticketLinked)
      .filter((p) => !filter.q || p.name.toLowerCase().includes(filter.q.toLowerCase()))
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || b.productId.localeCompare(a.productId));
    if (cursor) rows = rows.filter((p) => p.updatedAt.getTime() < cursor.at || (p.updatedAt.getTime() === cursor.at && p.productId < cursor.id));
    // 한 건 더 읽어 다음 쪽이 있는지 본다. 있으면 이번 쪽 마지막 행을 커서로 삼는다.
    const page = rows.slice(0, filter.limit + 1);
    const items = page.slice(0, filter.limit);
    return { items, nextCursor: page.length > filter.limit ? encodeProductCursor(items[items.length - 1]!) : null };
  }

  async find(promoterId: string, productId: string): Promise<ProductRecord | undefined> {
    const p = this.rows.get(productId);
    return p?.promoterId === promoterId ? p : undefined;
  }

  async insert(record: ProductRecord): Promise<void> {
    if (this.rows.has(record.productId)) throw new Error('duplicate product');
    this.rows.set(record.productId, { ...record, attributes: { ...record.attributes }, fulfillments: [...record.fulfillments] });
  }

  async insertOnce(record: ProductRecord, once: IdempotencyRequest, answer: string): Promise<string> {
    const key = `${once.accountRef}|${once.operation}|${once.key}`;
    const requestHash = Buffer.from(once.requestHash);
    const first = this.#answers.get(key);
    if (first) {
      if (first.requestHash.length !== requestHash.length || !timingSafeEqual(first.requestHash, requestHash)) throw idempotencyKeyReused();
      return first.answer;
    }
    await this.insert(record);
    this.#answers.set(key, { requestHash, answer });
    return answer;
  }

  // 낙관적 잠금: 읽을 때의 판 번호(expectedVersion)와 다르면 conflict를 돌려준다.
  // 재고는 change로만 바꾼다(직접 대입 금지). 한정 수량이 아니면(limitedQty null) 재고도 null이다.
  async save(promoterId: string, record: ProductRecord, expectedVersion: number, change: StockChange = { kind: 'set', stock: record.stock ?? 0 }, slots: PickupSlotChange = NO_SLOT_CHANGE): Promise<ProductRecord | 'conflict' | 'stock-negative' | 'slot-in-use'> {
    const current = await this.find(promoterId, record.productId);
    if (!current) throw new Error('not-found');
    if (current.version !== expectedVersion) return 'conflict';
    const currentSlots = current.pickupSlots ?? [];
    if (currentSlots.some((s) => s.hasOrders && slots.unused.includes(s.slotId))) return 'slot-in-use';
    let stock: number | null = current.stock;
    if (change.kind === 'set') stock = change.stock;
    else if (change.kind === 'remove') stock = null;
    else if (change.kind === 'delta') {
      stock = (current.stock ?? 0) + change.delta;
      if (stock < 0) return 'stock-negative';
    }
    if (record.limitedQty === null) stock = null;
    const next = { ...record, pickupSlots: applySlotChange(currentSlots, slots), stock, promoterId, version: current.version + 1, attributes: { ...record.attributes }, fulfillments: [...record.fulfillments] };
    this.rows.set(record.productId, next);
    return next;
  }
}

/** 시험·개발용 회차→공연 이름. 운영은 DrizzleProductEventDirectory가 core DB를 읽는다. */
export class MemoryProductEventDirectory {
  readonly rows = new Map<string, { productionId: string; title: string }>();
  /** 수령 시간대를 걸 수 있는 회차 */
  readonly events = new Map<string, PickupEvent>();
  async productionOf(eventId: string) {
    return this.rows.get(eventId);
  }
  async pickupEventsOf(eventIds: readonly string[]) {
    return new Map(eventIds.flatMap((id) => (this.events.has(id) ? [[id, this.events.get(id)!] as const] : [])));
  }
}

/** 시험·개발용 고정 수수료율. 운영은 계약 표를 읽는 어댑터로 바꾼다. */
export class FixedCommissionRate {
  constructor(private readonly bp = 1000) {}
  async rateBp(): Promise<number> {
    return this.bp;
  }
}
