// 상품 주문의 배송·수령·반품.
import { asBlob, type DownloadedFile, filenameOf, load } from './files.ts';
import type { Fulfillment } from './products.ts';

export interface MerchOrderItem {
  itemId: string;
  orderId: string;
  /** 사람이 읽는 주문 번호(예: M261203000001) */
  orderNumber: string;
  version: number;
  status:
    | 'READY'
    | 'SHIPPED'
    | 'DELIVERED'
    | 'PICKED_UP'
    | 'LOCKED'
    | 'RETURN_REQUESTED'
    | 'RETURN_RECEIVED'
    | 'DISPUTED'
    | 'CANCELLED'
    | 'REFUNDED';
  fulfillment: Fulfillment;
  productId: string;
  productName: string;
  ticketLinked: boolean;
  optionSummary: string | null;
  quantity: number;
  orderedAt: string;
  escrow: boolean;
  recipient: { nameMasked: string; phoneMasked: string } | null;
  trackingCarrier: string | null;
  trackingNo: string | null;
  deliveredAt: string | null;
  pickedUpAt: string | null;
  returnReason: 'CHANGE_OF_MIND' | 'DEFECT_OR_MISMATCH' | null;
  returnTrackingCarrier: string | null;
  returnTrackingNo: string | null;
  returnReceivedAt: string | null;
  /** 지금 반품을 거절할 수 있다. 환급이 시작됐으면 거짓이다 */
  returnRejectable: boolean;
  /** 끝나지 않은 반품 환급의 모습. 환급을 만들지 않았거나 끝났으면 null */
  returnRefund: 'IN_PROGRESS' | 'WAITING_ACCOUNT' | 'FAILED' | null;
}

export interface MerchOrderItemPage {
  items: MerchOrderItem[];
  nextCursor: string | null;
}

/** 주문 하나의 배송지 원문. 저장소·주소·로그에 남기지 않는다 */
export interface MerchDeliveryAddress {
  recipientName: string;
  recipientPhone: string;
  /** 우편번호부터 상세 주소까지 한 줄 */
  address: string;
  retentionEndsAt: string | null;
}

export interface ArrivalRejection {
  reasonCode: 'DAMAGED_BY_BUYER' | 'VALUE_LOST_BY_USE';
  evidence: string;
}

/** 수령을 마친 교환권의 주문 항목. 주문 번호도 오지만 화면은 보이지 않는다 */
export interface PickupResult {
  pickedUpAt: string;
  items: { itemId: string; productName: string; optionSummary: string | null; quantity: number }[];
}

export interface ShipmentImportResult {
  totalRows: number;
  appliedCount: number;
  /** 주문 번호로 적은 파일이면 orderNumber, 항목 번호로 적은 파일이면 itemId가 있다 */
  failedRows: { row: number; itemId?: string | null; orderNumber?: string | null; reason: string }[];
}

/** 한 상자의 송장. items는 이 상자에 담은 상품과 화면이 본 판이다 */
export interface OrderShipmentInput {
  carrier: string;
  trackingNo: string;
  items: { itemId: string; version: number }[];
  /** 주문 여러 건을 한 상자로 보냈다. 다른 주문에 쓴 송장도 받는다 */
  sharedBox: boolean;
}

export interface MerchOrderStats {
  totals: {
    orderCount: number;
    quantity: number;
    deliveryOrderCount: number;
    pickupOrderCount: number;
    cancelReturnCount: number;
  };
  daily: { date: string; orderCount: number }[];
  items: {
    productId: string;
    productName: string;
    orderCount: number;
    quantity: number;
    deliveryQuantity: number;
    pickupQuantity: number;
    cancelCount: number;
    returnCount: number;
  }[];
  nextCursor: string | null;
}

export async function listMerchOrderStats(
  query: { from?: string; to?: string; linkedProductionId?: string; cursor?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<MerchOrderStats> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<MerchOrderStats>(OPERATIONS.listPartnerMerchOrderStats, { query, signal });
}

export async function listMerchOrderItems(
  query: { orderNumber?: string; status?: string[]; fulfillment?: Fulfillment; productId?: string; from?: string; to?: string; cursor?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<MerchOrderItemPage> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<MerchOrderItemPage>(OPERATIONS.listPartnerMerchOrderItems, { query, signal });
}

/** 부를 때마다 개인정보 접속기록이 남는다. 미리 읽지 않는다 */
export async function getMerchDeliveryAddress(orderId: string, signal?: AbortSignal): Promise<MerchDeliveryAddress> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<MerchDeliveryAddress>(OPERATIONS.getPartnerMerchOrderDelivery, { params: { orderId }, signal });
}

export async function putShipment(itemId: string, body: { carrier: string; trackingNo: string }, version: number): Promise<{ itemId: string; version: number; status: MerchOrderItem['status'] }> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request(OPERATIONS.putPartnerMerchOrderItemShipment, { params: { itemId }, body, ifMatch: `"${version}"` });
}

/** 송장 하나를 주문의 상품 여럿에 한 번에 넣는다. 이미 같은 송장이면 쓰지 않고 성공이라, 답을 잃으면 그대로 다시 보낸다(ADR-0649) */
export async function putOrderShipment(orderId: string, body: OrderShipmentInput): Promise<void> {
  const { partnerApi, OPERATIONS } = await load();
  await partnerApi().request(OPERATIONS.putPartnerMerchOrderShipment, { params: { orderId }, body });
}

/** 판매자가 부른 반품 택배의 송장. 함께 요청한(한 상자로 오는) 상품에 같은 송장이 적힌다 */
export async function putReturnShipment(itemId: string, body: { carrier: string; trackingNo: string }, version: number): Promise<{ itemId: string; version: number; status: MerchOrderItem['status'] }> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request(OPERATIONS.putPartnerMerchOrderItemReturnShipment, { params: { itemId }, body, ifMatch: `"${version}"` });
}

/* 아래 쓰기의 멱등 키는 화면이 준다. 답을 잃고 다시 보낼 때 처음 키를 쓰기 위해서다(shared/lib/use-attempt-keys.ts) */

/** isBuyerPaid: 구매자가 반품 택배비를 직접 냈다. 그러면 환급액에서 반품 배송비를 빼지 않는다 */
export async function confirmArrival(itemId: string, isBuyerPaid: boolean, idempotencyKey: string): Promise<{ itemId: string; version: number; status: MerchOrderItem['status'] }> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request(OPERATIONS.createPartnerMerchOrderItemArrivalConfirmation, {
    params: { itemId },
    body: { buyerPaidShipping: isBuyerPaid },
    idempotencyKey,
  });
}

export async function rejectArrival(itemId: string, body: ArrivalRejection, idempotencyKey: string): Promise<{ itemId: string; version: number; status: MerchOrderItem['status'] }> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request(OPERATIONS.createPartnerMerchOrderItemArrivalRejection, {
    params: { itemId },
    body,
    idempotencyKey,
  });
}

export async function confirmPickup(voucherToken: string, idempotencyKey: string): Promise<PickupResult> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request(OPERATIONS.createPartnerMerchPickup, { body: { voucherToken }, idempotencyKey });
}

export async function importShipments(file: File, idempotencyKey: string): Promise<ShipmentImportResult> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request(OPERATIONS.createPartnerMerchShipmentImport, { ...shipmentFileRequest(file), idempotencyKey });
}

/** 지금 importShipments를 부르면 받을 답. 아무것도 바꾸지 않는다 */
export async function previewShipments(file: File): Promise<ShipmentImportResult> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request(OPERATIONS.createPartnerMerchShipmentImportPreview, shipmentFileRequest(file));
}

function shipmentFileRequest(file: File) {
  const body = new FormData();
  body.append('file', file, file.name);
  return { body, headers: { 'X-Requested-With': 'peaket-partner' }, timeoutMs: 60_000 };
}

export async function createDeliveryExport(
  token: string,
  body: { reason: string; format: 'CSV' | 'XLSX' | 'PDF'; status?: string[] },
): Promise<DownloadedFile> {
  const { partnerApi, OPERATIONS } = await load();
  const r = await partnerApi().send<Blob | string>(OPERATIONS.createPartnerMerchDeliveryExport, {
    body,
    headers: { 'X-Reauth-Token': token },
    timeoutMs: 60_000,
  });
  return { blob: asBlob(r.data, r.headers), filename: filenameOf(r.headers, `배송명단.${body.format.toLowerCase()}`) };
}

/** 보낼 수 없는 항목을 취소하고 환급을 시작한다. itemIds가 없으면 아직 보내지 않은 항목 모두다. 같은 항목을 다시 보내면 지금 상태를 준다 */
export async function cancelUnavailableItems(orderId: string, itemIds?: readonly string[]): Promise<{ status: 'REFUNDED' | 'REFUND_PENDING' }> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request(OPERATIONS.createPartnerMerchOrderCancellation, { params: { orderId }, body: itemIds ? { itemIds } : {} });
}
