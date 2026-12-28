// shop Drizzle 저장소(docs/data.md product·product_stock). 파트너 경로는 core_partner 역할(RLS)로 읽고 쓴다.
// RLS는 트랜잭션의 app.tenant_id로 거르므로 모든 질의를 테넌트 트랜잭션 안에서 한다(ADR-0241, authz-matrix §5.3).
import { and, asc, desc, eq, inArray, lt, or, sql } from 'drizzle-orm';
import { type Clock, type Database, type DbTransaction, IdempotencyStore, type IdempotencyRequest, systemClock } from '@peaket/platform';
import type { ProductListPage, ProductStore, StockChange } from '../../domain/ports.js';
import { decodeProductCursor, encodeProductCursor } from '../../domain/product-cursor.js';
import { NO_SLOT_CHANGE, type PickupEvent, type PickupSlotChange, type ProductPickupSlot } from '../../domain/pickup-slot.js';
import type { Fulfillment, ProductFilter, ProductRecord } from '../../domain/product.js';
import { merchOrder, pickupSlot, product, productStock } from './schema.js';

interface Row {
  product: typeof product.$inferSelect;
  stock: { stock: number } | null;
}

const toRecord = (row: Row): ProductRecord => ({
  productId: row.product.id,
  promoterId: row.product.promoterId,
  type: row.product.type,
  name: row.product.name,
  status: row.product.status as ProductRecord['status'],
  price: row.product.price,
  shippingFee: row.product.shippingFee,
  returnShippingFee: row.product.returnShippingFee,
  returnAddress: row.product.returnAddress,
  limitedQty: row.product.limitedQty,
  stock: row.product.limitedQty === null ? null : (row.stock?.stock ?? 0),
  schemaVersion: row.product.schemaVersion,
  transferable: row.product.transferable,
  ticketLinked: row.product.ticketLinked,
  linkedEventId: row.product.linkedEventId,
  fulfillments: row.product.fulfillments as Fulfillment[],
  saleStartsAt: row.product.saleStartsAt,
  saleEndsAt: row.product.saleEndsAt,
  commissionRateBp: row.product.commissionRateBp,
  attributes: row.product.attributes ?? {},
  version: row.product.version,
  publishedAt: row.product.publishedAt,
  updatedAt: row.product.updatedAt,
});

export class DrizzleProductStore implements ProductStore {
  readonly #idempotency: IdempotencyStore;

  constructor(
    private readonly db: Database,
    /** 멱등 기록의 시각과 보관 기간 */
    clock: Clock = systemClock,
  ) {
    this.#idempotency = new IdempotencyStore({ clock });
  }

  async list(promoterId: string, filter: ProductFilter): Promise<ProductListPage> {
    return this.db.transaction(
      async (tx) => {
        const cursor = filter.cursor ? decodeProductCursor(filter.cursor) : undefined;
        const conditions = [eq(product.promoterId, promoterId)];
        if (filter.ticketLinked !== undefined) conditions.push(eq(product.ticketLinked, filter.ticketLinked));
        if (filter.q) conditions.push(sql`${product.name} ilike ${`%${filter.q}%`}`);
        if (cursor) conditions.push(or(lt(product.updatedAt, new Date(cursor.at)), and(eq(product.updatedAt, new Date(cursor.at)), lt(product.id, cursor.id)))!);
        const rows = await tx
          .select({ product, stock: { stock: productStock.stock } })
          .from(product)
          .leftJoin(productStock, eq(productStock.productId, product.id))
          .where(and(...conditions))
          .orderBy(desc(product.updatedAt), desc(product.id))
          .limit(filter.limit + 1);
        const items = rows.slice(0, filter.limit).map((r) => toRecord(r as Row));
        return { items, nextCursor: rows.length > filter.limit ? encodeProductCursor(items[items.length - 1]!) : null };
      },
      { tenantId: promoterId, accessMode: 'read only' },
    );
  }

  async find(promoterId: string, productId: string): Promise<ProductRecord | undefined> {
    return this.db.transaction(
      async (tx) => {
        const rows = await tx
          .select({ product, stock: { stock: productStock.stock } })
          .from(product)
          .leftJoin(productStock, eq(productStock.productId, product.id))
          .where(and(eq(product.id, productId), eq(product.promoterId, promoterId)))
          .limit(1);
        return rows[0] ? { ...toRecord(rows[0] as Row), pickupSlots: await this.#slotsOf(tx, productId) } : undefined;
      },
      { tenantId: promoterId, accessMode: 'read only' },
    );
  }

  async #slotsOf(tx: DbTransaction, productId: string): Promise<ProductPickupSlot[]> {
    const rows = await tx
      // 표가 하나인 select에서 Drizzle은 칸의 표 이름을 뺀다. 안쪽 질의가 주문의 id로 읽지 않게 이름을 직접 적는다
      .select({ slot: pickupSlot, hasOrders: sql<boolean>`exists (select 1 from merch_order o where o.pickup_slot_id = pickup_slot.id)` })
      .from(pickupSlot)
      .where(eq(pickupSlot.productId, productId))
      .orderBy(asc(pickupSlot.startsAt), asc(pickupSlot.id));
    return rows.map(({ slot, hasOrders }) => ({ slotId: slot.id, productId: slot.productId, eventId: slot.eventId, startsAt: slot.startsAt, endsAt: slot.endsAt, ticketHoldersOnly: slot.ticketHoldersOnly, hasOrders }));
  }

  /** 팬의 주문은 시간대 행을 가리키며 들어오므로(외래 키), 행을 잠근 뒤에 센 주문 수는 이 트랜잭션이 끝날 때까지 늘지 않는다 */
  async #changeSlots(tx: DbTransaction, change: PickupSlotChange): Promise<void> {
    if (change.unused.length > 0) {
      await tx.select({ id: pickupSlot.id }).from(pickupSlot).where(inArray(pickupSlot.id, change.unused)).orderBy(asc(pickupSlot.id)).for('update');
      const ordered = await tx.select({ id: merchOrder.id }).from(merchOrder).where(inArray(merchOrder.pickupSlotId, change.unused)).limit(1);
      if (ordered.length > 0) throw new SlotInUse();
    }
    if (change.remove.length > 0) await tx.delete(pickupSlot).where(inArray(pickupSlot.id, change.remove));
    for (const s of change.update) {
      await tx.update(pickupSlot).set({ eventId: s.eventId, startsAt: s.startsAt, endsAt: s.endsAt, ticketHoldersOnly: s.ticketHoldersOnly }).where(eq(pickupSlot.id, s.slotId));
    }
    if (change.insert.length > 0) {
      await tx.insert(pickupSlot).values(change.insert.map((s) => ({ id: s.slotId, productId: s.productId, eventId: s.eventId, startsAt: s.startsAt, endsAt: s.endsAt, ticketHoldersOnly: s.ticketHoldersOnly })));
    }
  }

  async insert(record: ProductRecord): Promise<void> {
    await this.db.transaction((tx) => this.#insertIn(tx, record), { tenantId: record.promoterId });
  }

  async insertOnce(record: ProductRecord, once: IdempotencyRequest, answer: string): Promise<string> {
    return this.db.transaction(
      (tx) =>
        this.#idempotency.run(tx, once, {
          execute: async () => {
            await this.#insertIn(tx, record);
            return { resultRef: answer, value: answer };
          },
          replay: async (firstAnswer) => firstAnswer,
        }),
      { tenantId: record.promoterId },
    );
  }

  async #insertIn(tx: DbTransaction, record: ProductRecord): Promise<void> {
    await tx.insert(product).values({
      id: record.productId,
      promoterId: record.promoterId,
      type: record.type,
      schemaVersion: record.schemaVersion ?? 1,
      name: record.name,
      status: record.status,
      price: record.price,
      shippingFee: record.shippingFee,
      returnShippingFee: record.returnShippingFee,
      returnAddress: record.returnAddress,
      limitedQty: record.limitedQty,
      transferable: record.transferable,
      ticketLinked: record.ticketLinked,
      linkedEventId: record.linkedEventId,
      fulfillments: record.fulfillments,
      saleStartsAt: record.saleStartsAt,
      saleEndsAt: record.saleEndsAt,
      commissionRateBp: record.commissionRateBp,
      attributes: record.attributes,
      version: record.version,
      publishedAt: record.publishedAt,
      updatedAt: record.updatedAt,
    });
    if (record.limitedQty !== null) await tx.insert(productStock).values({ productId: record.productId, stock: record.stock ?? record.limitedQty, updatedAt: record.updatedAt });
    await this.#changeSlots(tx, { ...NO_SLOT_CHANGE, insert: [...(record.pickupSlots ?? [])] });
  }

  async save(promoterId: string, record: ProductRecord, expectedVersion: number, change: StockChange = { kind: 'set', stock: record.stock ?? record.limitedQty ?? 0 }, slots: PickupSlotChange = NO_SLOT_CHANGE): Promise<ProductRecord | 'conflict' | 'stock-negative' | 'slot-in-use'> {
    return this.db.transaction(
      async (tx) => {
        // 수수료율은 SET하지 않는다. DB 트리거 product_commission_from_contract가 게시 때의 계약 값으로 정하고 그 뒤 바꾸지 않으므로,
        // 돌려주는 기록의 수수료율은 DB가 정한 값이다(ADR-0338 결정 4). 그 칸 고치기 권한은 이 코드가 배포된 뒤 거둔다
        const updated = await tx
          .update(product)
          .set({
            type: record.type,
            schemaVersion: record.schemaVersion ?? 1,
            name: record.name,
            status: record.status,
            price: record.price,
            shippingFee: record.shippingFee,
            returnShippingFee: record.returnShippingFee,
            returnAddress: record.returnAddress,
            limitedQty: record.limitedQty,
            transferable: record.transferable,
            ticketLinked: record.ticketLinked,
            linkedEventId: record.linkedEventId,
            fulfillments: record.fulfillments,
            saleStartsAt: record.saleStartsAt,
            saleEndsAt: record.saleEndsAt,
            attributes: record.attributes,
            publishedAt: record.publishedAt,
            updatedAt: record.updatedAt,
            version: sql`${product.version} + 1`,
          })
          .where(and(eq(product.id, record.productId), eq(product.promoterId, promoterId), eq(product.version, expectedVersion)))
          .returning({ version: product.version, commissionRateBp: product.commissionRateBp });
        if (updated.length === 0) return 'conflict';
        await this.#changeSlots(tx, slots);
        let stock: number | null = record.stock;
        if (record.limitedQty === null || change.kind === 'remove') {
          await tx.delete(productStock).where(eq(productStock.productId, record.productId));
          stock = null;
        } else if (change.kind === 'delta') {
          // 남은 수 + (새 수량 − 옛 수량). 결제 접수의 조건부 차감과 겹쳐도 한 문장이라 잃지 않는다. 음수면 되돌린다(ADR-0300 결정 3)
          const r = await tx
            .update(productStock)
            .set({ stock: sql`${productStock.stock} + ${change.delta}`, updatedAt: record.updatedAt })
            .where(and(eq(productStock.productId, record.productId), sql`${productStock.stock} + ${change.delta} >= 0`))
            .returning({ stock: productStock.stock });
          if (r.length === 0) throw new StockNegative();
          stock = r[0]!.stock;
        } else if (change.kind === 'set') {
          await tx
            .insert(productStock)
            .values({ productId: record.productId, stock: change.stock, updatedAt: record.updatedAt })
            .onConflictDoUpdate({ target: productStock.productId, set: { stock: change.stock, updatedAt: record.updatedAt } });
          stock = change.stock;
        }
        return { ...record, stock, version: updated[0]!.version, commissionRateBp: updated[0]!.commissionRateBp };
      },
      { tenantId: promoterId },
    ).catch((e: unknown) => {
      if (e instanceof StockNegative) return 'stock-negative' as const;
      if (e instanceof SlotInUse) return 'slot-in-use' as const;
      throw e;
    });
  }
}

/** 한정 수량 고치기의 남은 수가 음수(트랜잭션째 되돌린다) */
class StockNegative extends Error {}
/** 지우거나 줄이려는 시간대에 그사이 주문이 들어왔다(트랜잭션째 되돌린다) */
class SlotInUse extends Error {}

/** 회차→공연 이름. core_app 읽기 역할로 event·production을 읽는다. */
export class DrizzleProductEventDirectory {
  constructor(private readonly db: Database) {}
  async productionOf(eventId: string): Promise<{ productionId: string; title: string } | undefined> {
    const r = await this.db.pool.query<{ production_id: string; title: string }>('select e.production_id, p.title from event e join production p on p.id = e.production_id where e.id = $1', [eventId]);
    const row = r.rows[0];
    return row ? { productionId: row.production_id, title: row.title } : undefined;
  }

  async pickupEventsOf(eventIds: readonly string[]): Promise<ReadonlyMap<string, PickupEvent>> {
    if (eventIds.length === 0) return new Map();
    const r = await this.db.pool.query<{ id: string; promoter_id: string; production_id: string; title: string; starts_at: Date; ends_at: Date; status: string }>(
      'select e.id, e.promoter_id, e.production_id, p.title, e.starts_at, e.ends_at, e.status from event e join production p on p.id = e.production_id where e.id = any($1::uuid[])',
      [[...eventIds]],
    );
    return new Map(r.rows.map((e) => [e.id, { promoterId: e.promoter_id, productionId: e.production_id, title: e.title, startsAt: e.starts_at, endsAt: e.ends_at, isCancelled: e.status === 'CANCELLED' }]));
  }
}
