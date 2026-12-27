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
  attributes: Record<string, unknown>;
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
  fulfillments: Fulfillment[];
  transferable?: boolean;
  status: 'DRAFT' | 'PUBLISHED';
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

/** 상품에 연결할 공연의 한 쪽 */
export async function listProductions(cursor: string | undefined, signal?: AbortSignal): Promise<{ items: ProductionOption[]; nextCursor: string | null }> {
  const { partnerApi, OPERATIONS } = await load();
  const r = await partnerApi().request<{ items: { productionId: string; title: string }[]; nextCursor: string | null }>(OPERATIONS.listPartnerProductions, {
    query: { limit: 100, ...(cursor ? { cursor } : {}) },
    signal,
  });
  return { items: r.items.map((p) => ({ productionId: p.productionId, title: p.title })), nextCursor: r.nextCursor };
}
