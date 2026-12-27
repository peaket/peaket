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
import type { CommissionRateSource, ProductEventDirectory, ProductStore, StockChange } from '../domain/ports.js';
import type { MerchStock, ProductTypeDirectory } from '../domain/merch-ports.js';
import type { ShopLogger } from './shop-signals.js';

export interface ShopDeps {
  readonly store: ProductStore;
  readonly directory: ProductEventDirectory;
  readonly commission: CommissionRateSource;
  readonly clock: Clock;
  /** 상품 유형 표(product_type) */
  readonly types: ProductTypeDirectory;
  /** 한정 재고 Redis(한정 수량을 고친 뒤 카운터 키를 지운다) */
  readonly stock: MerchStock;
  readonly logger?: ShopLogger;
}

const typeInvalid = () => new ProblemError({ type: 'product-type-invalid', status: 422, title: '쓸 수 없는 상품 유형입니다' });
const attributesInvalid = () => new ProblemError({ type: 'product-attributes-invalid', status: 422, title: '상품 속성이 상품 유형에 맞지 않습니다' });
const limitedQtyInvalid = () => new ProblemError({ type: 'product-limited-qty-invalid', status: 422, title: '한정 수량이 맞지 않습니다' });

export interface ProductPage {
  items: ProductView[];
  nextCursor: string | null;
}

const notFound = () => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const preconditionRequired = () => new ProblemError({ type: 'precondition-required', status: 428, title: '고칠 판(If-Match)을 보내 주세요' });
const preconditionFailed = () => new ProblemError({ type: 'precondition-failed', status: 412, title: '다른 사람이 먼저 고쳤습니다' });
const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ProductProblem) throw new ProblemError({ type: e.type, status: e.status, title: e.title });
    throw e;
  }
};

function parseIfMatch(value: string | undefined): number {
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
    if (!p) throw notFound();
    return this.#view(p, new Date(this.d.clock.now()));
  }

  /** 같은 멱등 키로 다시 온 요청에는 그사이 상품이 바뀌었어도 처음 답을 준다(ADR-0525 결정 5). HTTP는 늘 키를 넘긴다 */
  async create(promoterId: string, input: ProductInput, once?: IdempotencyRequest): Promise<ProductView> {
    return guard(async () => {
      validateInput(input);
      const schemaVersion = await this.#checkTyped(input.type, input.attributes ?? {});
      const now = new Date(this.d.clock.now());
      const published = input.status === 'PUBLISHED';
      const record: ProductRecord = {
        productId: uuidv7(this.d.clock),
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
        schemaVersion,
        version: 1,
        publishedAt: published ? now : null,
        updatedAt: now,
      };
      // 답을 먼저 만들어 상품과 함께 남긴다. 트랜잭션 안에서 다른 연결을 기다리지 않게 하려는 것이다
      const view = await this.#view(record, now);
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
      if (!current) throw notFound();
      if (current.version !== expected) throw preconditionFailed();
      const now = new Date(this.d.clock.now());
      const merged = applyPatch(current, patch, now);
      validatePatch(merged);
      merged.schemaVersion = await this.#checkTyped(merged.type, merged.attributes);
      const change = stockChangeOf(current, merged.limitedQty);
      if (change.kind === 'delta' && (current.stock ?? 0) + change.delta < 0) throw limitedQtyInvalid();
      if (merged.status === 'PUBLISHED' && merged.commissionRateBp === null) merged.commissionRateBp = await this.d.commission.rateBp(promoterId);
      if (merged.status === 'PUBLISHED' && merged.publishedAt === null) merged.publishedAt = now;
      const saved = await this.d.store.save(promoterId, merged, expected, change);
      if (saved === 'conflict') throw preconditionFailed();
      if (saved === 'stock-negative') throw limitedQtyInvalid();
      if (change.kind !== 'keep') await this.#clearCounter(productId);
      return this.#view(saved, now);
    });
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
    const linked = p.ticketLinked && p.linkedEventId ? await this.d.directory.productionOf(p.linkedEventId) : undefined;
    return toView(p, now, linked);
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
