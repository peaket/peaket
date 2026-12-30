// 상품(openapi partner 태그의 products).
import { load } from './files.ts';
import { listPartnerProductions } from './productions.ts';

export type ProductStatus = 'DRAFT' | 'NOT_STARTED' | 'ON_SALE' | 'SOLD_OUT' | 'ENDED' | 'HIDDEN';

export type Fulfillment = 'DELIVERY' | 'PICKUP' | 'WALLET';

export interface PartnerProductSummary {
  productId: string;
  name: string;
  type: string;
  /** 대표 사진 파생본의 기준 주소. 사진이 없으면 null */
  imageUrl?: string | null;
  ticketLinked: boolean;
  status: ProductStatus;
  price: number;
  shippingFee: number | null;
  fulfillments: Fulfillment[];
  stockRemaining: number | null;
  stockTotal: number | null;
  saleStartsAt: string | null;
  saleEndsAt: string | null;
  linkedProductionId: string | null;
  linkedProductionTitle: string | null;
}

export interface PartnerProductDetail extends PartnerProductSummary {
  version: number;
  linkedEventId: string | null;
  returnShippingFee: number | null;
  returnAddress: string | null;
  limitedQty: number | null;
  transferable: boolean;
  /** 현장 수령 시간대. 지난 것도 있고 시작이 이른 순이다 */
  pickupSlots: PartnerPickupSlot[];
  attributes: Record<string, unknown>;
}

/** 저장된 현장 수령 시간대(openapi PartnerPickupSlot, ADR-0646) */
export interface PartnerPickupSlot {
  pickupSlotId: string;
  eventId: string;
  productionId: string | null;
  productionTitle: string | null;
  startsAt: string;
  endsAt: string;
  ticketHoldersOnly: boolean;
  /** 이 시간대로 주문한 적이 있다. 지우거나 줄이지 못한다 */
  hasOrders: boolean;
}

export interface PartnerPickupSlotInput {
  /** 이미 있는 시간대를 고칠 때만 */
  pickupSlotId?: string;
  eventId: string;
  startsAt: string;
  endsAt: string;
  ticketHoldersOnly?: boolean;
}

export interface PartnerProductPage {
  items: PartnerProductSummary[];
  nextCursor: string | null;
}

export interface PartnerProductCreate {
  type: string;
  name: string;
  price: number;
  shippingFee?: number | null;
  returnShippingFee?: number | null;
  returnAddress?: string | null;
  ticketLinked: boolean;
  linkedEventId?: string | null;
  limitedQty?: number | null;
  saleStartsAt?: string | null;
  saleEndsAt?: string | null;
  fulfillments: Fulfillment[];
  transferable?: boolean;
  status: 'DRAFT' | 'PUBLISHED';
  /** 보내면 저장할 목록 전체다. 고칠 때 보내지 않으면 그대로 둔다 */
  pickupSlots?: PartnerPickupSlotInput[];
  attributes?: Record<string, unknown>;
}

/** 고치기는 숨김 상태도 보낼 수 있다(openapi PartnerProductUpdate.status). */
export type PartnerProductUpdateBody = Omit<PartnerProductCreate, 'status'> & { status?: 'DRAFT' | 'PUBLISHED' | 'HIDDEN' };

export interface ProductionOption {
  productionId: string;
  title: string;
}

export async function listProducts(
  query: { ticketLinked?: boolean; status?: ProductStatus[]; linkedProductionId?: string; q?: string; cursor?: string; limit?: number },
  signal?: AbortSignal,
): Promise<PartnerProductPage> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerProductPage>(OPERATIONS.listPartnerProducts, { query, signal });
}

export async function getProduct(productId: string, signal?: AbortSignal): Promise<PartnerProductDetail> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerProductDetail>(OPERATIONS.getPartnerProduct, { params: { productId }, signal });
}

export async function createProduct(body: PartnerProductCreate, idempotencyKey: string): Promise<PartnerProductDetail> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerProductDetail>(OPERATIONS.createPartnerProduct, { body, idempotencyKey });
}

export async function updateProduct(productId: string, body: PartnerProductUpdateBody, version: number): Promise<PartnerProductDetail> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerProductDetail>(OPERATIONS.updatePartnerProduct, {
    params: { productId },
    body,
    ifMatch: `"${version}"`,
  });
}

/** 상품 사진 한 장(multipart). 있던 사진을 바꾼다. safelisted가 아닌 X-Requested-With을 단다 */
export async function putProductImage(productId: string, picture: { file: File; alt: string }, version: number): Promise<PartnerProductDetail> {
  const { partnerApi, OPERATIONS } = await load();
  const body = new FormData();
  body.append('file', picture.file, picture.file.name);
  body.append('alt', picture.alt);
  return partnerApi().request<PartnerProductDetail>(OPERATIONS.putPartnerProductImage, { params: { productId }, body, ifMatch: `"${version}"`, headers: { 'X-Requested-With': 'peaket-partner' } });
}

export async function deleteProductImage(productId: string, version: number): Promise<PartnerProductDetail> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerProductDetail>(OPERATIONS.deletePartnerProductImage, { params: { productId }, ifMatch: `"${version}"` });
}

/** 상품에 연결할 공연의 한 쪽 */
export async function listProductions(cursor: string | undefined, signal?: AbortSignal): Promise<{ items: ProductionOption[]; nextCursor: string | null }> {
  const { partnerApi, OPERATIONS } = await load();
  const r = await partnerApi().request<{ items: { productionId: string; title: string }[]; nextCursor: string | null }>(OPERATIONS.listPartnerProductions, {
    query: { limit: 100, ...(cursor ? { cursor } : {}) },
    signal,
  });
  return { items: r.items.map((p) => ({ productionId: p.productionId, title: p.title })), nextCursor: r.nextCursor };
}
