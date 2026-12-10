// 팬 굿즈 상품의 공개 투영(openapi listShopProducts·getShopProduct, FR-015, SCR-015).
// 저장 상태(DRAFT·HIDDEN)는 내보내지 않고 판매 기간·재고로 UPCOMING·ON_SALE·SOLD_OUT·ENDED를 계산한다.
// 판매자 내부 값(수수료율·반품 주소·재고 원장)·개인 값은 싣지 않는다. 유형 속성은 공개 키만 골라 낸다.
import { commonAttributesOf } from '@peaket/validation/product-types';
import { statusOf, type Fulfillment, type ProductRecord } from './product.js';

/** 계약 ShopProductSummary.saleStatus */
export type SaleStatus = 'UPCOMING' | 'ON_SALE' | 'SOLD_OUT' | 'ENDED';

/** 판매자 행(promoter). 상품의 promoter_id가 가리키는 공개 신원정보 칸만 읽는다 */
export interface SellerRecord {
  promoterId: string;
  legalName: string;
  representative: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  businessRegNo: string | null;
  mailOrderReportNo: string | null;
  exemptionBasis: string | null;
}

/** 계약 SellerInfo. 신원정보 여섯 칸과 신고번호·면제 근거 가운데 하나가 다 찼을 때만 만든다 */
export interface PublicSeller {
  legalName: string;
  representative: string;
  address: string;
  phone: string;
  email: string;
  businessRegNo: string;
  mailOrderReportNo?: string;
  exemptionBasis?: string;
}

/** 공개 목록·상세가 읽는 한 줄. 상품 행에 판매자와 연결 회차 시작을 붙인다 */
export interface PublicProductRecord {
  product: ProductRecord;
  seller: SellerRecord;
  /** 연결 회차(event.starts_at). 연동 상품이 아니거나 회차가 없으면 null */
  linkedEventStartsAt: Date | null;
}

export interface PublicProductOption {
  name: string;
  values: string[];
}

/** 계약 ShopProductSummary(상품 한 줄) */
export interface ShopProductSummaryView {
  productId: string;
  type: string;
  name: string;
  imageUrl: string | null;
  imageAlt: string | null;
  price: number;
  shippingFee: number | null;
  fulfillments: Fulfillment[];
  sellerName: string;
  saleStatus: SaleStatus;
  limitedQuantity: number | null;
  remainingQuantity: number | null;
  perAccountLimit: number | null;
  ticketHoldersOnly?: boolean;
  linkedEventId: string | null;
  linkedEventStartsAt: string | null;
  queueRequired?: boolean;
}

/** 계약 ShopProduct(상품 상세). 목록 한 줄에 상세 칸을 더한다 */
export interface ShopProductDetailView extends ShopProductSummaryView {
  descriptionText: string | null;
  schemaVersion: number;
  attributes: Record<string, unknown>;
  options?: PublicProductOption[];
  saleStartsAt: string | null;
  saleEndsAt: string | null;
  returnShippingFee: number | null;
  transferable: boolean;
  pickupSlots?: PublicPickupSlot[];
  seller?: PublicSeller;
}

export interface PublicPickupSlot {
  pickupSlotId: string;
  eventId?: string;
  startsAt: string;
  endsAt: string;
  ticketHoldersOnly?: boolean;
}

/**
 * 공개로 내보내는 유형 속성 키. 지금 유형 스키마(MERCH·PARKING 판 1)가 쓰는 perAccountLimit·options·vehicleNotice와
 * 계약이 attributes에 둔다고 적은 imageUrl·imageAlt·ticketHoldersOnly·queueRequired·descriptionText만 남긴다(ADR-0101).
 */
const PUBLIC_ATTRIBUTE_KEYS = ['perAccountLimit', 'options', 'vehicleNotice', 'imageUrl', 'imageAlt', 'ticketHoldersOnly', 'queueRequired', 'descriptionText'] as const;

const filled = (v: string | null): v is string => v !== null && v.trim() !== '';

/** 신원정보가 다 찼을 때만 판매자 정보를 준다(catalog getEventSummary의 sellerInfo와 같은 규칙, POL-037) */
export function publicSellerOf(s: SellerRecord): PublicSeller | undefined {
  if (!filled(s.representative) || !filled(s.address) || !filled(s.phone) || !filled(s.email) || !filled(s.businessRegNo)) return undefined;
  const base = { legalName: s.legalName, representative: s.representative, address: s.address, phone: s.phone, email: s.email, businessRegNo: s.businessRegNo };
  if (filled(s.mailOrderReportNo)) return { ...base, mailOrderReportNo: s.mailOrderReportNo };
  if (filled(s.exemptionBasis)) return { ...base, exemptionBasis: s.exemptionBasis };
  return undefined;
}

/** 판매 기간·재고로 계약의 saleStatus를 계산한다. 게시한 상품만 들어온다 */
export function saleStatusOf(p: Pick<ProductRecord, 'status' | 'limitedQty' | 'stock' | 'saleStartsAt' | 'saleEndsAt'>, now: Date): SaleStatus {
  const status = statusOf(p, now);
  if (status === 'NOT_STARTED') return 'UPCOMING';
  if (status === 'ON_SALE' || status === 'SOLD_OUT' || status === 'ENDED') return status;
  throw new Error(`게시하지 않은 상품(${status})의 판매 상태는 공개하지 않는다`);
}

/** 계약이 정한 공개 속성 키만 남긴다. 값의 형식이 틀리면 그 키를 뺀다(옛 행이 화면을 깨지 않게) */
export function publicAttributesOf(attributes: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of PUBLIC_ATTRIBUTE_KEYS) {
    if (!Object.hasOwn(attributes, key)) continue;
    const value = attributes[key];
    if (key === 'imageUrl') {
      const url = httpUrl(value);
      if (url !== null) out[key] = url;
    } else if (key === 'imageAlt' || key === 'descriptionText' || key === 'vehicleNotice') {
      const text = nonEmptyString(value);
      if (text !== null) out[key] = text;
    } else if (key === 'perAccountLimit') {
      const n = integerOrNull(value);
      if (n !== null) out[key] = n;
    } else if (key === 'ticketHoldersOnly' || key === 'queueRequired') {
      if (typeof value === 'boolean') out[key] = value;
    } else if (key === 'options') {
      const options = optionsOf(attributes);
      if (options) out[key] = options;
    }
  }
  return out;
}

export function summaryOf(r: PublicProductRecord, now: Date): ShopProductSummaryView {
  const p = r.product;
  const attributes = p.attributes ?? {};
  const queueRequired = attributes.queueRequired;
  const ticketHoldersOnly = attributes.ticketHoldersOnly;
  return {
    productId: p.productId,
    type: p.type,
    name: p.name,
    imageUrl: httpUrl(attributes.imageUrl),
    imageAlt: nonEmptyString(attributes.imageAlt),
    price: p.price,
    // 계약: 택배를 받지 않으면 배송비는 null이다
    shippingFee: p.fulfillments.includes('DELIVERY') ? p.shippingFee : null,
    fulfillments: [...new Set(p.fulfillments)],
    sellerName: r.seller.legalName,
    saleStatus: saleStatusOf(p, now),
    limitedQuantity: p.limitedQty,
    remainingQuantity: p.limitedQty === null ? null : (p.stock ?? 0),
    perAccountLimit: integerOrNull(commonAttributesOf(attributes).perAccountLimit),
    ...(typeof ticketHoldersOnly === 'boolean' ? { ticketHoldersOnly } : {}),
    linkedEventId: p.linkedEventId,
    linkedEventStartsAt: r.linkedEventStartsAt?.toISOString() ?? null,
    ...(typeof queueRequired === 'boolean' ? { queueRequired } : {}),
  };
}

export function detailOf(r: PublicProductRecord, now: Date, pickupSlots: readonly PublicPickupSlot[]): ShopProductDetailView {
  const p = r.product;
  const attributes = p.attributes ?? {};
  const options = optionsOf(attributes);
  const seller = publicSellerOf(r.seller);
  return {
    ...summaryOf(r, now),
    descriptionText: nonEmptyString(attributes.descriptionText),
    schemaVersion: p.schemaVersion ?? 1,
    attributes: publicAttributesOf(attributes),
    ...(options ? { options } : {}),
    saleStartsAt: p.saleStartsAt?.toISOString() ?? null,
    saleEndsAt: p.saleEndsAt?.toISOString() ?? null,
    returnShippingFee: p.returnShippingFee,
    transferable: p.transferable,
    ...(pickupSlots.length > 0 ? { pickupSlots: [...pickupSlots] } : {}),
    ...(seller ? { seller } : {}),
  };
}

/** 옵션을 계약 모양으로 다듬는다. 모양이 틀린 항목은 뺀다(옛 행이 응답 직렬화를 깨지 않게) */
function optionsOf(attributes: Record<string, unknown>): PublicProductOption[] | undefined {
  const raw = attributes.options;
  if (!Array.isArray(raw)) return undefined;
  const out: PublicProductOption[] = [];
  for (const item of raw.slice(0, 10)) {
    if (item === null || typeof item !== 'object') continue;
    const { name, values } = item as { name?: unknown; values?: unknown };
    if (typeof name !== 'string' || !Array.isArray(values)) continue;
    const list = values.filter((v): v is string => typeof v === 'string');
    if (list.length === 0) continue;
    out.push({ name, values: list });
  }
  return out.length > 0 ? out : undefined;
}

function integerOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** 사진 주소는 http(s)만 공개한다. 형식이 틀리면 null이다 */
function httpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? value : null;
  } catch {
    return null;
  }
}
