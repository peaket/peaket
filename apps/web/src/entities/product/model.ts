// 굿즈·티켓 연동 부가 상품(SCR-015, d5 §5.15). 판매자는 상품 빌더(SCR-023)로 상품을 올린 파트너다(POL-037).
// 목업(PRODUCTS)은 ?state= 미리보기 보드·/preview 갤러리·마이 티켓의 부가 상품 화면이 쓴다. 실제 경로(/shop, /shop/[productId])는
// 서버 API 응답(ShopProductSummary·ShopProduct, openapi listShopProducts·getShopProduct)을 toProductView·toProductDetail로
// 화면 값(ProductView·ShopProductDetailView)으로 바꿔 그린다. 그래서 카드·시트·상세가 받는 값은 ProductView다.
// 금액은 원 단위 정수. 다른 entities를 가져오지 않으므로 공연·회차·판매자는 id와 표시 글만 들고 있다(합치기는 페이지에서).
import type { ShopProduct, ShopProductPage, ShopProductSummary } from '@peaket/api-client/model';
import { dateTimeText, parseTime } from '../../shared/lib/kst.ts';
import { formatWon as won } from '../../shared/lib/won.ts';

/** goods: 공식 굿즈 · addon: 티켓 연동 부가 상품(현장·월렛 이용권, 택배 없음) */
export type ProductKind = 'goods' | 'addon';
/** 칩 '상품 종류'(미리보기 보드) */
export type ProductCategory = 'lightstick' | 'apparel' | 'parking' | 'etc';
/** 수령 방식: ship-only(택배만) · ship-or-site(택배 + 현장 수령) · site-only(현장 수령만) · pass(부가 상품: 현장·월렛 이용권) */
export type ProductDelivery = 'ship-only' | 'ship-or-site' | 'site-only' | 'pass';
/** 판매 상태(계약 ShopProductSummary.saleStatus). 화면 배지 문구는 saleStatusBadge가 정한다 */
export type ShopSaleStatus = 'UPCOMING' | 'ON_SALE' | 'SOLD_OUT' | 'ENDED';

export interface ProductOption {
  /** '사이즈' */
  label: string;
  values: readonly string[];
  defaultValue: string;
}

/**
 * 목록·상세가 그리는 상품 값. 서버 응답으로 만든 값(live)과 미리보기 목업이 함께 쓴다.
 * 서버에 없는 칸(아이콘·미리보기 종류)은 화면이 정한 표시 값이다.
 */
export interface ProductView {
  id: string;
  title: string;
  /** 자리 그림 아이콘(사진이 없을 때, 키트 ic-box·ic-bag). 실제 서비스에서는 파트너가 올린 상품 사진(imageUrl) */
  icon: 'box' | 'bag';
  price: number;
  /** 택배 배송비(택배가 되는 상품만) */
  shippingFee?: number;
  /** 단순 변심 반품 배송비 */
  returnShippingFee?: number;
  delivery: ProductDelivery;
  /** 고를 옵션(옵션 ▾). API의 options는 이름과 값만 주므로 첫 값을 기본값으로 둔다 */
  options?: readonly ProductOption[];
  /** 계정당 최대 구매 수량. 서버가 정하지 않았으면 null(한도 없음) */
  perAccountLimit: number | null;
  /** 한정 재고 배지 '한정 120개 남음' */
  stockText?: string;
  /** 한정 수량 전체(인기 MD 안내 '한정 120개') */
  limitedTotal?: number;
  /** 남은 수량(근사, 화면이 다시 읽어 얹는다) */
  remainingQuantity?: number;
  soldOut?: boolean;
  /** 티켓 보유자 전용(부가 상품) */
  ticketOnly?: boolean;
  /** 연결 회차(티켓 소지자 전용 수령 시간대·부가 상품 연결 판단) */
  performanceId?: string;
  /** 연결 회차 줄 '10/25(일) 18:00 회차' */
  roundText?: string;
  /** 판매자 상호(카드 줄·고지 문장) */
  sellerName: string;
  /** 판매 상태. 미리보기 목업에는 없다 */
  saleStatus?: ShopSaleStatus;
  /** 대표 사진(파생본 묶음의 기준 주소) */
  imageUrl?: string;
  imageAlt?: string;
  /** 유형 필터 키(계약 product_type.code, 실제 경로) */
  type?: string;
  /** 미리보기 목업의 상품 종류(보드 칩) */
  category?: ProductCategory;
}

/** 현장 수령 시간대(상세 계약 pickupSlots). 끝난 시간대는 서버가 뺀다 */
export interface PickupSlotView {
  pickupSlotId: string;
  eventId?: string;
  startsAt: string;
  endsAt: string;
  /** 티켓 소지자 전용(자격이 아니라 혜택, FR-015) */
  ticketHoldersOnly?: boolean;
}

/** 현장 수령 시간대가 가리키는 회차의 공개 정보(서버가 getEvent로 읽어 붙인다) */
export interface PickupEventView {
  eventId: string;
  title: string;
  startsAt: string;
  placeName: string;
  placeAddress?: string;
}

/** 판매자 신원정보(전자상거래법 §20②, POL-037) */
export interface ShopSellerView {
  legalName: string;
  representative: string;
  address: string;
  phone: string;
  email: string;
  businessNo: string;
  /** 통신판매업 신고번호(없으면 면제 근거) */
  mailOrderNo: string;
}

/** 상품 상세가 그리는 값(목록 한 줄에 상세 칸을 더한다) */
export interface ShopProductDetailView extends ProductView {
  descriptionText?: string;
  /** 판매 기간(계약 saleStartsAt·saleEndsAt) */
  saleStartsAt?: string;
  saleEndsAt?: string;
  pickupSlots: readonly PickupSlotView[];
  /** 현장 수령 회차의 공연장·공연 일시(서버 화면이 읽어 붙인다) */
  pickupEvents?: readonly PickupEventView[];
  /** 판매자 신원정보가 다 찼을 때만 있다(계약 seller) */
  seller?: ShopSellerView;
  transferable?: boolean;
}

export interface Product extends ProductView {
  id: string;
  title: string;
  kind: ProductKind;
  category: ProductCategory;
  /** 자리 그림 아이콘(키트 ic-box·ic-bag). 실제 서비스에서는 파트너가 올린 상품 사진 */
  icon: 'box' | 'bag';
  price: number;
  /** 택배 배송비(택배가 되는 상품만) */
  shippingFee?: number;
  /** 단순 변심 반품 배송비 */
  returnShippingFee?: number;
  delivery: ProductDelivery;
  options?: readonly ProductOption[];
  /** 계정당 최대 구매 수량 */
  perAccountLimit: number;
  /** 한정 재고 배지 '한정 120개 남음' */
  stockText?: string;
  /** 한정 수량 전체(인기 MD 안내 '한정 120개') */
  limitedTotal?: number;
  soldOut?: boolean;
  /** 티켓 보유자 전용(부가 상품) */
  ticketOnly?: boolean;
  /** 연결 공연(티켓 소지자 전용 수령 시간대·부가 상품 연결 판단) */
  productionId: string;
  /** 부가 상품의 연결 회차 */
  performanceId?: string;
  /** 연결 회차 줄 '10/25(일) 18:00 회차' */
  roundText?: string;
  sellerId: string;
  /** 판매자 상호(카드 줄·고지 문장) */
  sellerName: string;
  /** 인기 MD: 오픈 때 대기실 경량 페이지의 굿즈 대기(/shop/[productId]/queue)를 먼저 거친다 */
  popularQueue?: boolean;
}

const STELLA = { sellerId: 'sel-stella', sellerName: '(주)스텔라엔터테인먼트' } as const;

export const PRODUCT_CATEGORIES: readonly { key: ProductCategory | 'all'; label: string }[] = [
  { key: 'all', label: '전체' },
  { key: 'lightstick', label: '응원봉' },
  { key: 'apparel', label: '의류' },
  { key: 'parking', label: '주차권' },
];

/** 티켓 소지자 전용 수령 시간대(보드의 [수령 시간대]를 지어 넣었다) */
export const TICKET_PICKUP_SLOT = { dateText: '10/25(일)', slotText: '15:00~16:30' } as const;

export const PRODUCTS: readonly Product[] = [
  {
    id: 'gds-lumen-lightstick',
    title: 'LUMEN 공식 응원봉',
    kind: 'goods',
    category: 'lightstick',
    icon: 'box',
    price: 35000,
    shippingFee: 3000,
    returnShippingFee: 3000,
    delivery: 'ship-or-site',
    perAccountLimit: 2,
    stockText: '한정 120개 남음',
    limitedTotal: 120,
    productionId: 'prd-lumen',
    popularQueue: true,
    ...STELLA,
  },
  {
    id: 'gds-lumen-tee',
    title: 'LUMEN 투어 티셔츠',
    kind: 'goods',
    category: 'apparel',
    icon: 'bag',
    price: 45000,
    shippingFee: 3000,
    returnShippingFee: 3000,
    delivery: 'ship-or-site',
    options: [{ label: '사이즈', values: ['S', 'M', 'L', 'XL'], defaultValue: 'L' }],
    perAccountLimit: 2,
    productionId: 'prd-lumen',
    ...STELLA,
  },
  {
    id: 'gds-lumen-photocard',
    title: 'LUMEN 포토카드 세트',
    kind: 'goods',
    category: 'etc',
    icon: 'box',
    price: 15000,
    shippingFee: 3000,
    returnShippingFee: 3000,
    delivery: 'ship-only',
    perAccountLimit: 2,
    soldOut: true,
    productionId: 'prd-lumen',
    ...STELLA,
  },
  {
    id: 'gds-lumen-hoodie',
    title: 'LUMEN 투어 후드',
    kind: 'goods',
    category: 'apparel',
    icon: 'bag',
    price: 79000,
    shippingFee: 3000,
    returnShippingFee: 3000,
    delivery: 'ship-only',
    options: [{ label: '사이즈', values: ['S', 'M', 'L', 'XL'], defaultValue: 'L' }],
    perAccountLimit: 2,
    productionId: 'prd-lumen',
    ...STELLA,
  },
  {
    id: 'add-lumen-parking-1025',
    title: 'LUMEN 콘서트 주차권',
    kind: 'addon',
    category: 'parking',
    icon: 'box',
    price: 20000,
    delivery: 'pass',
    perAccountLimit: 1,
    ticketOnly: true,
    productionId: 'prd-lumen',
    performanceId: 'evt-lumen-1025',
    roundText: '10/25(일) 18:00 회차',
    ...STELLA,
  },
  {
    id: 'add-lumen-parking-1026',
    title: 'LUMEN 콘서트 주차권',
    kind: 'addon',
    category: 'parking',
    icon: 'box',
    price: 20000,
    delivery: 'pass',
    perAccountLimit: 1,
    ticketOnly: true,
    productionId: 'prd-lumen',
    performanceId: 'evt-lumen-1026',
    roundText: '10/26(월) 17:00 회차',
    ...STELLA,
  },
  {
    id: 'add-lumen-vip-1025',
    title: 'VIP 라운지 이용권',
    kind: 'addon',
    category: 'etc',
    icon: 'box',
    price: 50000,
    delivery: 'pass',
    perAccountLimit: 1,
    ticketOnly: true,
    productionId: 'prd-lumen',
    performanceId: 'evt-lumen-1025',
    roundText: '10/25(일) 18:00 회차',
    ...STELLA,
  },
  {
    id: 'add-lumen-fasttrack-1025',
    title: '패스트 트랙',
    kind: 'addon',
    category: 'etc',
    icon: 'box',
    price: 30000,
    delivery: 'pass',
    perAccountLimit: 1,
    ticketOnly: true,
    productionId: 'prd-lumen',
    performanceId: 'evt-lumen-1025',
    roundText: '10/25(일) 18:00 회차',
    ...STELLA,
  },
];

/** 굿즈 상세 예시 id(화면 목록의 경로) */
export const DEMO_PRODUCT_ID = 'gds-lumen-lightstick';

export function getProduct(id: string): Product | undefined {
  return PRODUCTS.find((p) => p.id === id);
}

/** 한 회차에 연결된 부가 상품(마이 티켓 ③ → /my/tickets/[ticketId]/addons) */
export function listAddonsForPerformance(performanceId: string): Product[] {
  return PRODUCTS.filter((p) => p.kind === 'addon' && p.performanceId === performanceId);
}

export function productHref(id: string): string {
  return `/shop/${encodeURIComponent(id)}`;
}

/** 상품용 중개자 고지(POL-037 원문 그대로, 판매자 = 상품을 등록한 파트너). 상품 상세 ③·주문서 결제 직전에 싣는다 */
export function productBrokerNotice(sellerName: string): string {
  return `판매자: ${sellerName}. PEAKET은 통신판매중개자로서 이 상품 거래의 당사자가 아닙니다. 상품의 제공(배송·이용)과 품질에 따른 책임은 판매자에게 있고, 주문 취소·반품과 환불은 PEAKET이 처리합니다`;
}

/** 원화 표기 '₩35,000'(공연·장바구니와 같은 함수) */
export { won };

/**
 * 목록 카드의 표시 가격 ⑬(전자상거래법 §21의2①1호, POL-016, ADR-0063): 가격이 처음 보이는 곳이라 필수 비용을 포함한 총금액.
 * 택배만 되면 '배송비 포함 ₩총액' + 작게 '상품 ₩n + 배송비 ₩n', 현장 수령(무료)도 되면 '₩n' + '택배 배송비 ₩n 별도(현장 수령 무료)'.
 */
export function displayPrice(p: Pick<ProductView, 'price' | 'shippingFee' | 'delivery'>): { main: string; sub?: string } {
  if (p.delivery === 'ship-only' && p.shippingFee) {
    return { main: `배송비 포함 ${won(p.price + p.shippingFee)}`, sub: `상품 ${won(p.price)} + 배송비 ${won(p.shippingFee)}` };
  }
  if (p.delivery === 'ship-or-site' && p.shippingFee) {
    return { main: won(p.price), sub: `택배 배송비 ${won(p.shippingFee)} 별도(현장 수령 무료)` };
  }
  return { main: won(p.price) };
}

/** 판매 상태 배지(계약 saleStatus → 화면 문구·모양). 문구는 화면이 정한다(홈·검색의 공연 상태와 같은 말투) */
const SALE_BADGE: Record<ShopSaleStatus, { text: string; cls: string }> = {
  UPCOMING: { text: '판매 예정', cls: 'badge badge-primary' },
  ON_SALE: { text: '판매 중', cls: 'badge badge-success' },
  SOLD_OUT: { text: '품절', cls: 'badge badge-danger' },
  ENDED: { text: '판매 종료', cls: 'badge' },
};

export function saleStatusBadge(status: ShopSaleStatus): { text: string; cls: string } {
  return SALE_BADGE[status];
}

const SALE_STATUSES: readonly ShopSaleStatus[] = ['UPCOMING', 'ON_SALE', 'SOLD_OUT', 'ENDED'];

/**
 * 받을 수 있는 수령 방식(계약 fulfillments) → 화면의 수령 방식.
 * 택배와 현장 수령이 모두 되면 ship-or-site, 택배만이면 ship-only, 현장 수령만이면 site-only, 월렛 이용권뿐이면 pass다.
 */
export function deliveryOf(fulfillments: readonly string[]): ProductDelivery {
  const delivery = fulfillments.includes('DELIVERY');
  if (delivery) return fulfillments.includes('PICKUP') || fulfillments.includes('WALLET') ? 'ship-or-site' : 'ship-only';
  return fulfillments.includes('PICKUP') ? 'site-only' : 'pass';
}

const finiteNumber = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/**
 * 계약 ShopProductSummary → 목록 카드 값. 화면에 꼭 필요한 칸(상품 ID·이름·가격)이 없으면 그리지 않는다(undefined).
 * 남은 수량은 근사이고 늦을 수 있어, 상세는 브라우저가 다시 읽어 얹는다(LiveStock).
 */
export function toProductView(s: ShopProductSummary): ProductView | undefined {
  if (!s.productId || !s.name || finiteNumber(s.price) === undefined || s.price < 0) return undefined;
  const status: ShopSaleStatus = (SALE_STATUSES as readonly string[]).includes(s.saleStatus) ? s.saleStatus : 'ON_SALE';
  const limited = finiteNumber(s.limitedQuantity);
  const remaining = finiteNumber(s.remainingQuantity);
  const limit = finiteNumber(s.perAccountLimit);
  const startsAt = parseTime(s.linkedEventStartsAt);
  const stockText = limited !== undefined && remaining !== undefined && status === 'ON_SALE' && remaining > 0 ? `한정 ${remaining.toLocaleString('ko-KR')}개 남음` : undefined;
  return {
    id: s.productId,
    title: s.name,
    icon: 'box',
    price: s.price,
    ...(finiteNumber(s.shippingFee) !== undefined ? { shippingFee: s.shippingFee as number } : {}),
    delivery: deliveryOf(s.fulfillments ?? []),
    perAccountLimit: limit ?? null,
    ...(s.type ? { type: s.type } : {}),
    ...(limited !== undefined ? { limitedTotal: limited } : {}),
    ...(remaining !== undefined ? { remainingQuantity: remaining } : {}),
    ...(stockText ? { stockText } : {}),
    ...(status === 'SOLD_OUT' ? { soldOut: true } : {}),
    ...(s.ticketHoldersOnly ? { ticketOnly: true } : {}),
    ...(s.linkedEventId ? { performanceId: s.linkedEventId } : {}),
    ...(startsAt !== undefined ? { roundText: `${dateTimeText(startsAt)} 회차` } : {}),
    sellerName: s.sellerName || '',
    saleStatus: status,
    ...(s.imageUrl ? { imageUrl: s.imageUrl } : {}),
    ...(s.imageAlt ? { imageAlt: s.imageAlt } : {}),
  };
}

/** 계약 ShopProduct.options → 화면의 옵션들. 이름·값이 빈 항목은 뺀다. 없으면 undefined */
function optionsOf(raw: ShopProduct['options']): ProductOption[] | undefined {
  const out: ProductOption[] = [];
  for (const o of raw ?? []) {
    if (!o.name || !Array.isArray(o.values)) continue;
    const values = o.values.filter((v): v is string => typeof v === 'string' && v !== '');
    if (values.length === 0) continue;
    out.push({ label: o.name, values, defaultValue: values[0]! });
  }
  return out.length > 0 ? out : undefined;
}

/** 계약 SellerInfo → 화면의 판매자 정보. 여섯 칸이 다 차지 않았으면 그리지 않는다(서버 투영과 같은 규칙) */
function sellerOf(s: ShopProduct['seller']): ShopSellerView | undefined {
  if (!s) return undefined;
  const filled = [s.legalName, s.representative, s.address, s.phone, s.email, s.businessRegNo].every((v) => typeof v === 'string' && v.trim() !== '');
  if (!filled) return undefined;
  return {
    legalName: s.legalName,
    representative: s.representative,
    address: s.address,
    phone: s.phone,
    email: s.email,
    businessNo: s.businessRegNo,
    mailOrderNo: s.mailOrderReportNo || s.exemptionBasis || '—',
  };
}

/** 계약 ShopProduct → 상세 값. 목록 값에 옵션·판매 기간·수령 시간대·판매자 정보를 더한다 */
export function toProductDetail(p: ShopProduct): ShopProductDetailView | undefined {
  const base = toProductView(p);
  if (!base) return undefined;
  const options = optionsOf(p.options);
  const pickupSlots = (p.pickupSlots ?? []).flatMap((s): PickupSlotView[] => {
    if (!s.pickupSlotId || parseTime(s.startsAt) === undefined || parseTime(s.endsAt) === undefined) return [];
    return [
      {
        pickupSlotId: s.pickupSlotId,
        ...(s.eventId ? { eventId: s.eventId } : {}),
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        ...(s.ticketHoldersOnly ? { ticketHoldersOnly: true } : {}),
      },
    ];
  });
  const seller = sellerOf(p.seller);
  const pickupEvents = (p as ShopProduct & { pickupEvents?: readonly PickupEventView[] }).pickupEvents;
  return {
    ...base,
    ...(options ? { options } : {}),
    ...(finiteNumber(p.returnShippingFee) !== undefined ? { returnShippingFee: p.returnShippingFee as number } : {}),
    ...(p.saleStartsAt ? { saleStartsAt: p.saleStartsAt } : {}),
    ...(p.saleEndsAt ? { saleEndsAt: p.saleEndsAt } : {}),
    ...(p.descriptionText ? { descriptionText: p.descriptionText } : {}),
    pickupSlots,
    ...(pickupEvents && pickupEvents.length > 0 ? { pickupEvents } : {}),
    ...(seller ? { seller } : {}),
    ...(typeof p.transferable === 'boolean' ? { transferable: p.transferable } : {}),
  };
}

/* ---------- 목록 한 쪽(SCR-015 /shop, openapi listShopProducts) ---------- */

/** 한 번에 받을 건수(계약 limit 최대 100). 4열 격자 세 줄이면 첫 화면이 넉넉하다 */
export const SHOP_PAGE_LIMIT = 12;

/** 유형 칩 하나(계약 product_type.code). 'all'은 type 쿼리 없이 부른다 */
export interface ShopFilter {
  key: string;
  label: string;
}

/** 계약 product_type.code 가운데 화면이 지금 여는 유형(DB product_type 시드: MERCH·PARKING·VIP). 유형이 늘면 여기에 더한다 */
export const SHOP_TYPE_FILTERS: readonly ShopFilter[] = [
  { key: 'all', label: '전체' },
  { key: 'MERCH', label: '굿즈' },
  { key: 'PARKING', label: '주차권' },
  { key: 'VIP', label: 'VIP 패키지' },
];

/** 목록 한 쪽(서버 → 클라이언트로 넘기는 값. 함수가 없어 직렬화된다) */
export interface ShopPageData {
  products: readonly ProductView[];
  /** 다음 쪽 커서(계약 nextCursor). 없으면 마지막 쪽이다 */
  nextCursor: string | null;
}

/** 원본에 닿지 못했을 때(빌드에 원본이 없을 때)의 빈 목록: '판매 중인 상품이 없습니다'를 그린다 */
export const EMPTY_SHOP_PAGE: ShopPageData = { products: [], nextCursor: null };

/** 계약 응답 → 화면 값. 그릴 수 없는 줄(필수 칸 없음)은 빼고, 남은 줄이 없으면 빈 목록이다 */
export function toShopPage(page: ShopProductPage): ShopPageData {
  const products = (page.items ?? []).flatMap((s): ProductView[] => {
    const v = toProductView(s);
    return v ? [v] : [];
  });
  return { products, nextCursor: page.nextCursor ?? null };
}

/** 카드의 유형 필터 키: 실제 경로는 계약 type, 미리보기 목업은 상품 종류(category) */
export function filterKeyOf(p: ProductView): string {
  return p.type ?? p.category ?? '';
}

/** API 오류에서 화면이 쓰는 값만 꺼낸다(서버 title·detail은 쓰지 않는다) */
export interface ShopApiFailure {
  status?: number;
  traceId?: string;
}

export function apiFailureOf(e: unknown): ShopApiFailure {
  const o = typeof e === 'object' && e !== null ? (e as { status?: unknown; traceId?: unknown }) : {};
  return {
    ...(typeof o.status === 'number' ? { status: o.status } : {}),
    ...(typeof o.traceId === 'string' && o.traceId !== '' ? { traceId: o.traceId } : {}),
  };
}
