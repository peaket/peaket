// shop 저장·조회 포트. 메모리(단위 시험)와 Drizzle(운영)이 같은 모양을 쓴다.
import type { IdempotencyRef } from './merch-order.js';
import type { PickupEvent, PickupSlotChange } from './pickup-slot.js';
import type { ProductFilter, ProductRecord } from './product.js';
import type { PublicProductRecord } from './shop-product.js';

export interface ProductListPage {
  items: ProductRecord[];
  nextCursor: string | null;
}

export interface ProductStore {
  list(promoterId: string, filter: ProductFilter): Promise<ProductListPage>;
  find(promoterId: string, productId: string): Promise<ProductRecord | undefined>;
  insert(record: ProductRecord): Promise<void>;
  /**
   * 같은 멱등 키로는 한 번만 넣고, 그때의 답(answer)을 상품과 같은 트랜잭션에 남긴다(ADR-0525 결정 5).
   * 돌려주는 값은 처음 답이다. 다시 온 요청이면 아무것도 넣지 않는다. 다른 요청에 쓴 키면 422, 첫 요청이 아직 처리 중이면 409를 던진다
   */
  insertOnce(record: ProductRecord, once: IdempotencyRef, answer: string): Promise<string>;
  /**
   * 수령 시간대는 slots대로 같은 트랜잭션에서 바꾼다. slots.unused에 든 시간대에 주문이 있으면 'slot-in-use'이고 아무것도 바꾸지 않는다(ADR-0646).
   * 전체 행을 덮어쓰고 version을 1 올린다. expectedVersion이 다르면 'conflict'.
   * 한정 수량 재고(product_stock)는 stock대로 바꾼다: keep 그대로, set 새로 둠, delta 남은 수 + delta(결과가 음수면 'stock-negative'이고 아무것도 바꾸지 않는다), remove 지움(ADR-0300 결정 3)
   */
  save(promoterId: string, record: ProductRecord, expectedVersion: number, stock?: StockChange, slots?: PickupSlotChange): Promise<ProductRecord | 'conflict' | 'stock-negative' | 'slot-in-use'>;
}

/** 한정 수량을 고칠 때의 재고 바꾸기(ADR-0300 결정 3: 남은 수 + (새 수량 − 옛 수량), 덮어쓰지 않는다) */
export type StockChange = { kind: 'keep' } | { kind: 'set'; stock: number } | { kind: 'delta'; delta: number } | { kind: 'remove' };

export interface ProductEventDirectory {
  productionOf(eventId: string): Promise<{ productionId: string; title: string } | undefined>;
  /** 수령 시간대를 걸 회차들. 없는 회차는 빠진다. 누구의 회차인지는 부르는 쪽이 본다 */
  pickupEventsOf(eventIds: readonly string[]): Promise<ReadonlyMap<string, PickupEvent>>;
}

/** 파트너 회차 찾기(명단 내려받기·권한 확인). 소속 파트너의 회차만 준다. */
export interface PartnerEventDirectory {
  find(promoterId: string, eventId: string): Promise<{ eventId: string; title: string; endsAt: Date; startsAt?: Date } | undefined>;
}

/** 팬 상품 목록의 거르기(openapi listShopProducts: type·linkedEventId만 받는다) */
export interface PublicProductFilter {
  cursor?: string | undefined;
  limit: number;
  type?: string | undefined;
  linkedEventId?: string | undefined;
}

export interface PublicProductPage {
  items: PublicProductRecord[];
  nextCursor: string | null;
}

/**
 * 팬이 읽는 공개 상품 저장소. 게시(PUBLISHED)한 상품만 주고, 판매자 공개 신원정보와 연결 회차 시작을 함께 읽는다.
 * 테넌트를 받지 않는다(공개 경로). 개인화 값·재고 원장·판매자 내부 값은 읽지 않는다.
 */
export interface PublicProductStore {
  listPublic(filter: PublicProductFilter): Promise<PublicProductPage>;
  findPublic(productId: string): Promise<PublicProductRecord | undefined>;
}

/** 상품을 처음 게시할 때 고정하는 중개수수료율(만분율, ADR-0062) */
export interface CommissionRateSource {
  rateBp(promoterId: string): Promise<number>;
}

/** 굿즈를 팔기 전에 갖춰야 할 것 가운데 없는 것(openapi product-seller-not-ready의 missing) */
export type SellerMissing = 'SELLER_INFO' | 'BUSINESS_VERIFICATION' | 'PAYOUT_ACCOUNT';

/** 처음 게시할 때 보는 판매자 준비(ADR-0674 결정 1·2) */
export interface SellerReadiness {
  /**
   * 없는 것의 목록. 다 갖췄으면 빈 배열이고, 그때 정산 쪽에 판매자 확인을 적는다(없으면 상품 정산이 확인 대기로 남는다).
   * @throws ProblemError 503 payout-dependency-unavailable(payment-svc가 답하지 않음)
   */
  prepareToSell(promoterId: string): Promise<readonly SellerMissing[]>;
}

export const SELLER_READINESS = Symbol.for('peaket.shop.seller-readiness');
export const PRODUCT_STORE = Symbol.for('peaket.shop.product-store');
export const PUBLIC_PRODUCT_STORE = Symbol.for('peaket.shop.public-product-store');
export const PRODUCT_EVENT_DIRECTORY = Symbol.for('peaket.shop.product-event-directory');
export const COMMISSION_RATE_SOURCE = Symbol.for('peaket.shop.commission-rate-source');
