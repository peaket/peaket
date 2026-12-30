// shop 상품 유스케이스(BUILD_ORDER BAT-610 서버 잔여, FR-024, ADR-0101).
// 만들기·고치기는 유형이 표에 있고 켜져 있는지(422 product-type-invalid), 속성이 그 유형의 최신 판 스키마에 맞는지(422 product-attributes-invalid) 본다.
// 고치기는 합친 속성을 통째로 다시 검사하고 schema_version을 최신 판으로 적는다. 한정 수량을 고치면 남은 수 + (새 수량 − 옛 수량)으로 바꾸고(음수면 422
// product-limited-qty-invalid), 커밋한 뒤 그 상품의 Redis 카운터 키만 지운다(다음 주문이 다시 만든다)(BAT-600, ADR-0300 결정 1·3).
import { type IdempotencyRequest, ProblemError, uuidv7, type Clock } from '@peaket/platform';
import { checkProductAttributes } from '@peaket/validation/product-types';
import {
  productEtag,
  ProductProblem,
  statusOf,
  toView,
  validateInput,
  validatePatch,
  type ProductFilter,
  type ProductInput,
  type ProductPatch,
  type ProductRecord,
  type ProductStatus,
  type ProductView,
} from '../domain/product.js';
import { applySlotChange, assertPickupReady, NO_SLOT_CHANGE, pickupSlotInUse, planPickupSlots, type PickupEvent, type PickupSlotChange, type PickupSlotInput, type ProductPickupSlot } from '../domain/pickup-slot.js';
import type { CommissionRateSource, ProductEventDirectory, ProductStore, SellerMissing, SellerReadiness, StockChange } from '../domain/ports.js';
import type { MerchStock, ProductTypeDirectory } from '../domain/merch-ports.js';
import type { ShopLogger } from './shop-signals.js';

export interface ShopDeps {
  readonly store: ProductStore;
  readonly directory: ProductEventDirectory;
  readonly commission: CommissionRateSource;
  readonly sellers: SellerReadiness;
  readonly clock: Clock;
  /** 상품 유형 표(product_type) */
  readonly types: ProductTypeDirectory;
  /** 한정 재고 Redis(한정 수량을 고친 뒤 카운터 키를 지운다) */
  readonly stock: MerchStock;
  readonly logger?: ShopLogger;
}

const typeInvalid = () => new ProblemError({ type: 'product-type-invalid', status: 422, title: '쓸 수 없는 상품 유형입니다' });
const attributesInvalid = () => new ProblemError({ type: 'product-attributes-invalid', status: 422, title: '상품 속성이 상품 유형에 맞지 않습니다' });
const sellerNotReady = (missing: readonly SellerMissing[]) => new ProblemError({ type: 'product-seller-not-ready', status: 409, title: '판매자 정보나 정산 계좌가 갖춰지지 않아 게시할 수 없습니다', extensions: { missing } });
const limitedQtyInvalid = () => new ProblemError({ type: 'product-limited-qty-invalid', status: 422, title: '한정 수량이 맞지 않습니다' });

export interface ProductPage {
  items: ProductView[];
  nextCursor: string | null;
}

export const productNotFound = () => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const preconditionRequired = () => new ProblemError({ type: 'precondition-required', status: 428, title: '고칠 판(If-Match)을 보내 주세요' });
export const preconditionFailed = () => new ProblemError({ type: 'precondition-failed', status: 412, title: '다른 사람이 먼저 고쳤습니다' });
const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ProductProblem) throw new ProblemError({ type: e.type, status: e.status, title: e.title });
    throw e;
  }
};

export function parseIfMatch(value: string | undefined): number {
  if (value === undefined) throw preconditionRequired();
  const m = /^"(\d+)"$/.exec(value.trim());
  if (!m) throw preconditionFailed();
  return Number(m[1]);
}

const dateOrNull = (value: string | null | undefined): Date | null => (value ? new Date(value) : null);

/** 보낸 칸만 덮어쓴다. null은 값을 비우라는 뜻이라 undefined와 가린다 */
const applyPatch = (current: ProductRecord, patch: ProductPatch, now: Date): ProductRecord => ({
  ...current,
  ...(patch.type !== undefined ? { type: patch.type } : {}),
  ...(patch.name !== undefined ? { name: patch.name } : {}),
  ...(patch.price !== undefined ? { price: patch.price } : {}),
  ...(patch.shippingFee !== undefined ? { shippingFee: patch.shippingFee } : {}),
  ...(patch.returnShippingFee !== undefined ? { returnShippingFee: patch.returnShippingFee } : {}),
  ...(patch.returnAddress !== undefined ? { returnAddress: patch.returnAddress } : {}),
  ...(patch.ticketLinked !== undefined ? { ticketLinked: patch.ticketLinked } : {}),
  ...(patch.linkedEventId !== undefined ? { linkedEventId: patch.linkedEventId } : {}),
  ...(patch.limitedQty !== undefined ? { limitedQty: patch.limitedQty } : {}),
  ...(patch.fulfillments !== undefined ? { fulfillments: patch.fulfillments } : {}),
  ...(patch.transferable !== undefined ? { transferable: patch.transferable } : {}),
  ...(patch.status !== undefined ? { status: patch.status } : {}),
  ...(patch.saleStartsAt !== undefined ? { saleStartsAt: dateOrNull(patch.saleStartsAt) } : {}),
  ...(patch.saleEndsAt !== undefined ? { saleEndsAt: dateOrNull(patch.saleEndsAt) } : {}),
  ...(patch.attributes !== undefined ? { attributes: patch.attributes } : {}),
  updatedAt: now,
});

/** 사진 주소는 올리기(ProductPicture)로만 바뀐다. 다른 곳의 그림이나 남의 그림을 가리키지 못하게 한다(ADR-0674 결정 9) */
function assertPictureUnchanged(attributes: Record<string, unknown>, imageUrl: unknown): void {
  if ((attributes.imageUrl ?? null) !== (imageUrl ?? null)) throw attributesInvalid();
}

export class Products {
  constructor(private readonly d: ShopDeps) {}

  async list(promoterId: string, filter: ProductFilter): Promise<ProductPage> {
    const page = await this.d.store.list(promoterId, filter);
    const now = new Date(this.d.clock.now());
    const items: ProductView[] = [];
    for (const p of page.items) {
      const view = await this.#view(p, now);
      if (filter.status && filter.status.length > 0 && !filter.status.includes(view.status)) continue;
      if (filter.linkedProductionId && view.linkedProductionId !== filter.linkedProductionId) continue;
      items.push(view);
    }
    return { items, nextCursor: page.nextCursor };
  }

  async get(promoterId: string, productId: string): Promise<ProductView> {
    const p = await this.d.store.find(promoterId, productId);
    if (!p) throw productNotFound();
    return this.#detail(p, new Date(this.d.clock.now()));
  }

  /** 같은 멱등 키로 다시 온 요청에는 그사이 상품이 바뀌었어도 처음 답을 준다(ADR-0525 결정 5). HTTP는 늘 키를 넘긴다 */
  async create(promoterId: string, input: ProductInput, once?: IdempotencyRequest): Promise<ProductView> {
    return guard(async () => {
      validateInput(input);
      assertPictureUnchanged(input.attributes ?? {}, undefined);
      const schemaVersion = await this.#checkTyped(input.type, input.attributes ?? {});
      const now = new Date(this.d.clock.now());
      const published = input.status === 'PUBLISHED';
      if (published) await this.#assertReadyToSell(promoterId);
      const productId = uuidv7(this.d.clock);
      const { slots, events } = await this.#planSlots(promoterId, productId, [], input.pickupSlots ?? []);
      const pickupSlots = applySlotChange([], slots);
      assertPickupReady(input, pickupSlots.length);
      const record: ProductRecord = {
        productId,
        promoterId,
        type: input.type,
        name: input.name,
        status: input.status,
        price: input.price,
        shippingFee: input.shippingFee ?? null,
        returnShippingFee: input.returnShippingFee ?? null,
        returnAddress: input.returnAddress ?? null,
        limitedQty: input.limitedQty ?? null,
        stock: input.limitedQty ?? null,
        transferable: input.transferable ?? false,
        ticketLinked: input.ticketLinked,
        linkedEventId: input.linkedEventId ?? null,
        fulfillments: input.fulfillments,
        saleStartsAt: dateOrNull(input.saleStartsAt),
        saleEndsAt: dateOrNull(input.saleEndsAt),
        commissionRateBp: published ? await this.d.commission.rateBp(promoterId) : null,
        attributes: input.attributes ?? {},
        pickupSlots,
        schemaVersion,
        version: 1,
        publishedAt: published ? now : null,
        updatedAt: now,
      };
      // 답을 먼저 만들어 상품과 함께 남긴다. 트랜잭션 안에서 다른 연결을 기다리지 않게 하려는 것이다
      const view = await this.#detail(record, now, events);
      if (once === undefined) {
        await this.d.store.insert(record);
        return view;
      }
      return JSON.parse(await this.d.store.insertOnce(record, once, JSON.stringify(view))) as ProductView;
    });
  }

  async update(promoterId: string, productId: string, patch: ProductPatch, ifMatch: string | undefined): Promise<ProductView> {
    return guard(async () => {
      const expected = parseIfMatch(ifMatch);
      const current = await this.d.store.find(promoterId, productId);
      if (!current) throw productNotFound();
      if (current.version !== expected) throw preconditionFailed();
      const now = new Date(this.d.clock.now());
      const merged = applyPatch(current, patch, now);
      validatePatch(merged);
      assertPictureUnchanged(merged.attributes, current.attributes.imageUrl);
      merged.schemaVersion = await this.#checkTyped(merged.type, merged.attributes);
      const { slots, events } = patch.pickupSlots === undefined ? { slots: NO_SLOT_CHANGE, events: undefined } : await this.#planSlots(promoterId, productId, current.pickupSlots ?? [], patch.pickupSlots);
      merged.pickupSlots = applySlotChange(current.pickupSlots ?? [], slots);
      assertPickupReady(merged, merged.pickupSlots.length);
      const change = stockChangeOf(current, merged.limitedQty);
      if (change.kind === 'delta' && (current.stock ?? 0) + change.delta < 0) throw limitedQtyInvalid();
      if (merged.status === 'PUBLISHED' && merged.publishedAt === null) await this.#assertReadyToSell(promoterId);
      if (merged.status === 'PUBLISHED' && merged.commissionRateBp === null) merged.commissionRateBp = await this.d.commission.rateBp(promoterId);
      if (merged.status === 'PUBLISHED' && merged.publishedAt === null) merged.publishedAt = now;
      const saved = await this.d.store.save(promoterId, merged, expected, change, slots);
      if (saved === 'conflict') throw preconditionFailed();
      if (saved === 'stock-negative') throw limitedQtyInvalid();
      if (saved === 'slot-in-use') throw pickupSlotInUse();
      if (change.kind !== 'keep') await this.#clearCounter(productId);
      return this.#detail(saved, now, events);
    });
  }

  /** 처음 게시할 때만 본다. 이미 게시한 상품은 고칠 때마다 막지 않는다(ADR-0674 결정 1) */
  async #assertReadyToSell(promoterId: string): Promise<void> {
    const missing = await this.d.sellers.prepareToSell(promoterId);
    if (missing.length > 0) throw sellerNotReady(missing);
  }

  /** 보낸 시간대를 지금 것과 견주어 바꿀 것을 정한다. 읽은 회차는 답을 만들 때 다시 쓴다 */
  async #planSlots(
    promoterId: string,
    productId: string,
    current: readonly ProductPickupSlot[],
    requested: readonly PickupSlotInput[],
  ): Promise<{ slots: PickupSlotChange; events: ReadonlyMap<string, PickupEvent> }> {
    if (requested.length === 0 && current.length === 0) return { slots: NO_SLOT_CHANGE, events: new Map() };
    const eventIds = [...new Set([...current.map((s) => s.eventId), ...requested.map((r) => r.eventId.toLowerCase())])];
    const events = await this.d.directory.pickupEventsOf(eventIds);
    return { slots: planPickupSlots({ promoterId, productId, current, requested, events, nowMs: this.d.clock.now(), newId: () => uuidv7(this.d.clock) }), events };
  }

  /** 유형 표와 최신 판 스키마로 검사하고 그 판을 돌려준다 */
  async #checkTyped(type: string, attributes: Record<string, unknown>): Promise<number> {
    const row = await this.d.types.find(type);
    if (!row || !row.enabled) throw typeInvalid();
    if (!checkProductAttributes(type, row.latestSchemaVersion, attributes).ok) throw attributesInvalid();
    return row.latestSchemaVersion;
  }

  async #clearCounter(productId: string): Promise<void> {
    try {
      await this.d.stock.clearCounter(productId);
    } catch {
      // 지우지 못하면 옛 카운터가 남는다. 초과 판매는 결제 접수의 PostgreSQL 조건부 차감이 막는다
      this.d.logger?.warn({ kind: 'merch-stock-counter-clear-failed', productId }, '한정 수량을 고친 뒤 재고 카운터를 지우지 못했다');
    }
  }

  async #view(p: ProductRecord, now: Date): Promise<ProductView> {
    return toView(p, now, await this.#linkedOf(p));
  }

  /** 수령 시간대까지 실은 하나 */
  async #detail(p: ProductRecord, now: Date, known?: ReadonlyMap<string, PickupEvent>): Promise<ProductView> {
    const eventIds = [...new Set((p.pickupSlots ?? []).map((s) => s.eventId))];
    const events = known ?? (eventIds.length === 0 ? new Map() : await this.d.directory.pickupEventsOf(eventIds));
    return toView(p, now, await this.#linkedOf(p), events);
  }

  async #linkedOf(p: ProductRecord): Promise<{ productionId: string; title: string } | undefined> {
    return p.ticketLinked && p.linkedEventId ? this.d.directory.productionOf(p.linkedEventId) : undefined;
  }
}

/** 한정 수량 바꾸기 → 재고 바꾸기(ADR-0300 결정 3) */
export function stockChangeOf(current: Pick<ProductRecord, 'limitedQty' | 'stock'>, next: number | null): StockChange {
  if (current.limitedQty === next) return { kind: 'keep' };
  if (next === null) return { kind: 'remove' };
  if (current.limitedQty === null) return { kind: 'set', stock: next };
  return { kind: 'delta', delta: next - current.limitedQty };
}

export const statusLabel = (s: ProductStatus): string => s;
export { productEtag, statusOf };
