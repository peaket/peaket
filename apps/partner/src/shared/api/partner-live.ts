// 파트너 화면이 부르는 실제 API(openapi partner 태그). 계약의 operationId만 쓰고, 화면마다 fetch를 만들지 않는다.
// 실행부는 늦게 가져온다(await import) — 첫 화면 JS에 API 실행부를 싣지 않는다(docs/frontend.md §4.1).
import type {
  AdminInvitationAcceptance,
  AdminInvitationProgress,
  AdminInvitationTotpConfirmed,
  AdminInvitationTotpEnrollment,
  AdminPasskey,
  AdminPasskeyRegistration,
  WebAuthnAttestation,
} from '@peaket/api-client/model';
import type { ProblemShape } from './problem';

export type ProductStatus = 'DRAFT' | 'NOT_STARTED' | 'ON_SALE' | 'SOLD_OUT' | 'ENDED' | 'HIDDEN';
export type Fulfillment = 'DELIVERY' | 'PICKUP' | 'WALLET';
export type WebhookEventType =
  | 'order.confirmed'
  | 'order.cancelled'
  | 'event.sold_out'
  | 'event.cancelled'
  | 'event.postponed'
  | 'statement.notified'
  | 'payout.completed'
  | 'payout.failed';

export interface PartnerProductSummary {
  productId: string;
  name: string;
  type: string;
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

export interface WebhookEndpoint {
  endpointId: string;
  url: string;
  eventTypes: WebhookEventType[];
  status: 'ACTIVE' | 'DISABLED';
  disabledReason: 'PARTNER' | 'FAILING' | null;
  secretIssuedAt: string;
  previousSecretValidUntil: string | null;
  version: number;
}

export interface WebhookDelivery {
  deliveryId: string;
  webhookId: string;
  eventType: string;
  status: 'PENDING' | 'RETRYING' | 'SUCCEEDED' | 'DEAD';
  attemptCount: number;
  lastHttpStatus: number | null;
  lastError: string | null;
  nextAttemptAt: string | null;
  createdAt: string;
  finishedAt: string | null;
}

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
  returnTrackingNo: string | null;
  returnReceivedAt: string | null;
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
  failedRows: { row: number; itemId: string | null; reason: string }[];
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

export interface SettlementStatement {
  statementId?: string;
  kind?: 'EVENT' | 'PRODUCT';
  eventId?: string | null;
  pg?: 'TOSS' | 'PORTONE';
  pgStore?: 'STANDARD' | 'ESCROW';
  periodStart?: string;
  periodEnd?: string;
  grossAmount?: number;
  refundAmount?: number;
  commissionAmount?: number;
  commissionVat?: number;
  offsetAmount?: number;
  payoutAmount?: number;
  revision?: number;
  supersedesId?: string | null;
  status?:
    | 'CALCULATED'
    | 'NOTIFIED'
    | 'DISPUTED'
    | 'CONFIRMED'
    | 'HELD'
    | 'SCHEDULED'
    | 'FAILED'
    | 'PAID'
    | 'CARRIED_OVER'
    | 'SUPERSEDED';
  holdReason?: 'KYC' | 'ACCOUNT_CHANGE' | 'BALANCE' | 'ACCOUNT_MISMATCH' | 'SALE_SUSPENDED';
  disputeDueAt?: string;
  payoutDate?: string;
  payoutBankCode?: string;
  payoutAccountLast4?: string;
  /** 토스페이먼츠 정산서의 KYC 예고(파트너 응답만, 포트원은 늘 false, ADR-0370 결정 9) */
  kycNotice?: boolean;
}

/** GET /v1/partner/payout-account 200(계좌번호 전체는 없다, ADR-0370 결정 5) */
export interface PartnerPayoutAccount {
  bankCode: string | null;
  payoutAccountLast4: string | null;
  holderVerified: boolean;
  holdUntil: string | null;
  agencySyncPending: boolean;
  version: number;
}

/** PUT /v1/partner/payout-account 본문(계좌번호는 저장하지 않고 결제사 요청에 바로 넘긴다) */
export interface PayoutAccountChangeBody {
  bankCode: string;
  accountNumber: string;
  holderName: string;
}

export interface ProductSettlementPage {
  items: SettlementStatement[];
  nextCursor: string | null;
  /** 정산서에 들지 않은 금액. 서버가 세지 못했거나 커서로 이어 읽은 쪽이면 null */
  awaitingSettlementAmount?: number | null;
}

export interface AttendeeRow {
  orderId: string;
  buyerNameMasked: string;
  buyerPhoneMasked: string;
  eventId: string;
  seats: { seatLabel: string; tier: string }[];
  ticketCount: number;
}

export interface AttendeePage {
  items: AttendeeRow[];
  nextCursor: string | null;
  bookingCount: number;
  ticketCount: number;
  asOf: string;
}

export interface AttendeeExport {
  exportId: string;
  exportedAt: string;
  actorDisplayName: string;
  actorRole: string;
  reason: string;
  count: number;
  format: 'CSV' | 'XLSX' | 'PDF';
  result: 'COMPLETED' | 'FAILED';
}

export interface AttendeeExportPage {
  items: AttendeeExport[];
  nextCursor: string | null;
}

export interface ProductionOption {
  productionId: string;
  title: string;
}

export interface EventOption {
  eventId: string;
  startsAt: string;
}

export interface DownloadedFile {
  blob: Blob;
  filename: string;
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // 시험·아주 오래된 브라우저의 대체값. 서버는 UUIDv4만 받는다.
  const b = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') crypto.getRandomValues(b);
  else for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** CSV는 api-client가 text로 읽고, XLSX·PDF는 Blob으로 읽는다. 화면은 둘 다 파일로 내려받는다. */
export function asBlob(data: Blob | string, headers: Headers): Blob {
  if (data instanceof Blob) return data;
  return new Blob([data], { type: headers.get('content-type') ?? 'text/csv; charset=utf-8' });
}

/**
 * Content-Disposition에서 파일 이름을 고른다. `filename*=UTF-8''…`(RFC 5987, 한글 이름)을 먼저 보고,
 * 없으면 `filename="…"`을 쓴다. 둘 다 없으면 fallback이다.
 */
function filenameOf(headers: Headers, fallback: string): string {
  const cd = headers.get('content-disposition');
  if (!cd) return fallback;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(cd);
  if (star?.[1]) return decodeURIComponent(star[1]);
  const plain = /filename="?([^";]+)"?/i.exec(cd);
  return plain?.[1] ? decodeURIComponent(plain[1]) : fallback;
}

const load = () => import('@/shared/api');

/* ---------- 상품 ---------- */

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

export async function listProductionEvents(productionId: string, signal?: AbortSignal): Promise<EventOption[]> {
  const { partnerApi, OPERATIONS } = await load();
  const r = await partnerApi().request<{ events: { eventId: string; startsAt: string }[] }>(OPERATIONS.getPartnerProduction, {
    params: { productionId },
    signal,
  });
  return r.events.map((e) => ({ eventId: e.eventId, startsAt: e.startsAt }));
}

/* ---------- 웹훅 ---------- */

export async function listWebhooks(signal?: AbortSignal): Promise<WebhookEndpoint[]> {
  const { partnerApi, OPERATIONS } = await load();
  const r = await partnerApi().request<{ items: WebhookEndpoint[] }>(OPERATIONS.listPartnerWebhooks, { query: { limit: 100 }, signal });
  return r.items;
}

export async function createWebhook(body: { url: string; eventTypes: WebhookEventType[] }): Promise<WebhookEndpoint & { secret: string }> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<WebhookEndpoint & { secret: string }>(OPERATIONS.createPartnerWebhook, { body });
}

export async function updateWebhook(
  endpointId: string,
  body: { url?: string; eventTypes?: WebhookEventType[]; status?: 'ACTIVE' | 'DISABLED' },
  version: number,
): Promise<WebhookEndpoint> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<WebhookEndpoint>(OPERATIONS.updatePartnerWebhook, { params: { endpointId }, body, ifMatch: `"${version}"` });
}

export async function rotateWebhookSecret(endpointId: string): Promise<{ secret: string; previousSecretValidUntil: string }> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<{ secret: string; previousSecretValidUntil: string }>(OPERATIONS.createPartnerWebhookSecretRotation, {
    params: { endpointId },
    timeoutMs: 20_000,
  });
}

export async function listWebhookDeliveries(
  endpointId: string,
  query: { status?: string[]; cursor?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<{ items: WebhookDelivery[]; nextCursor: string | null }> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<{ items: WebhookDelivery[]; nextCursor: string | null }>(OPERATIONS.listPartnerWebhookDeliveries, {
    params: { endpointId },
    query,
    signal,
  });
}

export async function redeliverWebhook(deliveryId: string): Promise<WebhookDelivery> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<WebhookDelivery>(OPERATIONS.createPartnerWebhookDeliveryRedelivery, { params: { deliveryId } });
}

/* ---------- 배송·반품 ---------- */

export async function listMerchOrderStats(
  query: { from?: string; to?: string; linkedProductionId?: string; cursor?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<MerchOrderStats> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<MerchOrderStats>(OPERATIONS.listPartnerMerchOrderStats, { query, signal });
}

export async function listMerchOrderItems(
  query: { status?: string[]; fulfillment?: Fulfillment; productId?: string; from?: string; to?: string; cursor?: string; limit?: number } = {},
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

/* 아래 쓰기의 멱등 키는 화면이 준다. 답을 잃고 다시 보낼 때 처음 키를 쓰기 위해서다(shared/lib/use-attempt-keys.ts) */

export async function confirmArrival(itemId: string, idempotencyKey: string): Promise<{ itemId: string; version: number; status: MerchOrderItem['status'] }> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request(OPERATIONS.createPartnerMerchOrderItemArrivalConfirmation, {
    params: { itemId },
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
  const body = new FormData();
  body.append('file', file, file.name);
  return partnerApi().request(OPERATIONS.createPartnerMerchShipmentImport, {
    body,
    headers: { 'X-Requested-With': 'peaket-partner' },
    idempotencyKey,
    timeoutMs: 60_000,
  });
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

/* ---------- 상품 정산 ---------- */

export async function listProductSettlements(
  query: { from?: string; to?: string; pgStore?: 'STANDARD' | 'ESCROW'; cursor?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<ProductSettlementPage> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<ProductSettlementPage>(OPERATIONS.listPartnerProductSettlements, { query, signal });
}

export async function createSettlementDispute(
  statementId: string,
  body: { reasonCode: 'GROSS_AMOUNT' | 'REFUND_AMOUNT' | 'COMMISSION' | 'OFFSET' | 'OTHER'; detail?: string },
  idempotencyKey: string,
): Promise<void> {
  const { partnerApi, OPERATIONS } = await load();
  await partnerApi().request(OPERATIONS.createPartnerSettlementDispute, {
    params: { statementId },
    body,
    idempotencyKey,
  });
}

/* ---------- 정산 계좌(SCR-020)·회차 정산서(SCR-027) ---------- */

export async function getPayoutAccount(signal?: AbortSignal): Promise<PartnerPayoutAccount> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerPayoutAccount>(OPERATIONS.getPartnerPayoutAccount, { signal });
}

/** If-Match는 GET 응답의 판, 재인증 토큰은 X-Reauth-Token 머리로만 보낸다(본문·주소에 싣지 않음). */
export async function putPayoutAccount(
  body: PayoutAccountChangeBody,
  opts: { ifMatch: string; reauthToken: string },
): Promise<PartnerPayoutAccount> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerPayoutAccount>(OPERATIONS.putPartnerPayoutAccount, {
    body,
    ifMatch: opts.ifMatch,
    headers: { 'X-Reauth-Token': opts.reauthToken },
    timeoutMs: 30_000,
  });
}

export async function listEventSettlements(eventId: string, signal?: AbortSignal): Promise<SettlementStatement[]> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<SettlementStatement[]>(OPERATIONS.getPartnerEventSettlements, { params: { eventId }, signal });
}

export type StatementFileFormat = 'CSV' | 'XLSX' | 'PDF';

/** 회차의 결제사별 정산서 내려받기 */
export async function downloadEventStatements(eventId: string, format: StatementFileFormat): Promise<DownloadedFile> {
  const { partnerApi, OPERATIONS } = await load();
  const r = await partnerApi().send<Blob | string>(OPERATIONS.createPartnerEventSettlementExport, { params: { eventId }, body: { format }, timeoutMs: 60_000 });
  return { blob: asBlob(r.data, r.headers), filename: filenameOf(r.headers, `회차정산서.${format.toLowerCase()}`) };
}

/** 정산서 하나 내려받기(상품 정산서) */
export async function downloadStatement(statementId: string, format: StatementFileFormat): Promise<DownloadedFile> {
  const { partnerApi, OPERATIONS } = await load();
  const r = await partnerApi().send<Blob | string>(OPERATIONS.createPartnerSettlementExport, { params: { statementId }, body: { format }, timeoutMs: 60_000 });
  return { blob: asBlob(r.data, r.headers), filename: filenameOf(r.headers, `정산서.${format.toLowerCase()}`) };
}

/* ---------- 예매자 명단·다운로드 이력 ---------- */

export async function listAttendees(
  eventId: string,
  query: { orderId?: string; tier?: string; cursor?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<AttendeePage> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<AttendeePage>(OPERATIONS.listPartnerEventAttendees, { params: { eventId }, query, signal });
}

export async function listAttendeeExports(
  eventId: string,
  query: { cursor?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<AttendeeExportPage> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<AttendeeExportPage>(OPERATIONS.listPartnerEventAttendeeExports, { params: { eventId }, query, signal });
}

export async function createAttendeeExport(
  eventId: string,
  token: string,
  body: { reason: string; format: 'CSV' | 'XLSX' | 'PDF' },
): Promise<DownloadedFile> {
  const { partnerApi, OPERATIONS } = await load();
  const r = await partnerApi().send<Blob | string>(OPERATIONS.createPartnerEventAttendeeExport, {
    params: { eventId },
    body,
    headers: { 'X-Reauth-Token': token },
    timeoutMs: 60_000,
  });
  return { blob: asBlob(r.data, r.headers), filename: filenameOf(r.headers, `예매자명단.${body.format.toLowerCase()}`) };
}

/* ---------- SCR-026 실시간 판매 현황(1분 주기 조회) ---------- */

/** GET /v1/partner/events/{eventId}/live-snapshot 200(openapi LiveSnapshot). 응답마다 전체 상태다 */
export interface PartnerLiveSnapshot {
  /** 이 값의 집계 시각 */
  asOf: string;
  /** 다음 집계 시각 */
  nextUpdateAt: string;
  /** 판매 좌석(지금 SOLD인 좌석 수) */
  sold: number;
  /** 잔여석(판매 대상 − 판매 좌석). 홀드·결제 중 좌석도 남은 좌석에 센다 */
  remaining: number;
  /** 예상 매진 시각(잔여 ÷ 최근 5분 [가정] 판매 속도). 없으면 null */
  projectedSoldOutAt?: string | null;
  /** 지금 대기 인원 */
  waiting?: number;
  /** 대기열 진입 누적 */
  queueEntries?: number;
  /** 구역별 잔여석(remaining과 같은 정의) */
  sections?: { sectionId?: string; remaining?: number }[];
  /** 분당 판매(최근 180분 [가정]) */
  soldPerMinute?: { minute?: string; sold?: number }[];
}

/** 파트너 실시간 판매 현황. 화면은 이 함수 하나로만 부르고 fetch를 따로 만들지 않는다. */
export async function getPartnerLiveSnapshot(eventId: string, signal?: AbortSignal): Promise<PartnerLiveSnapshot> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerLiveSnapshot>(OPERATIONS.getPartnerEventLiveSnapshot, { params: { eventId }, signal });
}

/* ---------- SCR-027 판매 요약·부정 예매 조치(기획사 보고) ---------- */

/** openapi PartnerSalesReport.byTier[] */
export interface PartnerSalesReportTier {
  tier: string;
  /** 판매 매수(환불 전) */
  soldSeats: number;
  /** 환불 매수. 순 판매 = soldSeats − refundedSeats */
  refundedSeats: number;
  /** 등급의 판매 금액 합계(원) */
  salesAmount: number;
  soldOutAt?: string;
}

/** openapi PartnerSalesReport.salesCurve[] */
export interface PartnerSalesReportCurveCell {
  section: string;
  minuteFrom: number;
  minuteTo: number;
  soldSeats: number;
  /** 판매 5건 미만 칸을 구역 안에서 합쳤는지 */
  merged: boolean;
}

/** GET /v1/partner/events/{eventId}/report 200(openapi PartnerSalesReport). R3 뒤에만 온다 */
export interface PartnerSalesReport {
  eventId: string;
  soldSeats: number;
  soldOutAt?: string;
  byTier: PartnerSalesReportTier[];
  salesCurve: PartnerSalesReportCurveCell[];
  refunds: { count: number; amount: number };
  recommendations: string[];
}

/** openapi FraudCountCell. 1~4건과 빼기로 알아낼 수 있는 칸은 value null·suppressed true, 0건은 0 */
export interface FraudCountCell {
  value: number | null;
  suppressed: boolean;
}

/** openapi PromoterFraudReport.byReasonCategory[].category */
export type FraudReportCategory = 'MACRO_BOT' | 'QUEUE_BYPASS' | 'CAPTCHA_BYPASS' | 'ACCOUNT_LENDING' | 'LIMIT_EVASION' | 'OTHER';

/** GET /v1/partner/events/{eventId}/fraud-report 200(openapi PromoterFraudReport). 온세일 윈도우 전은 404다 */
export interface PromoterFraudReport {
  eventId: string;
  /** 집계 시각(하루 한 번 06:00 KST [가정]) */
  asOf: string;
  closedCaseCount: FraudCountCell;
  cancelActionCount: FraudCountCell;
  restrictActionCount: FraudCountCell;
  cancelledTicketCount: FraudCountCell;
  resoldAtFaceValueCount: FraudCountCell;
  byReasonCategory: { category: FraudReportCategory; count: FraudCountCell }[];
  /** 소명 인정 비율. 분모가 5건 [가정] 미만이면 null */
  appealAcceptedRatio: number | null;
}

/** 판매 요약(SCR-027, R3 뒤). R3 전이면 404다 */
export async function getPartnerEventReport(eventId: string, signal?: AbortSignal): Promise<PartnerSalesReport> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerSalesReport>(OPERATIONS.getPartnerEventReport, { params: { eventId }, signal });
}

/** 부정 예매 조치 집계(SCR-027, 기획사 보고). 온세일 윈도우 전이면 404 fraud-report-not-ready다 */
export async function getPartnerEventFraudReport(eventId: string, signal?: AbortSignal): Promise<PromoterFraudReport> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PromoterFraudReport>(OPERATIONS.getPartnerEventFraudReport, { params: { eventId }, signal });
}


/* ---------- SCR-037 현장 운영 gate-status·flags ---------- */

/** openapi GateStatus.devices[] 한 줄. 계약에서 모든 칸이 선택이라 응답에 없을 수 있다 */
export interface PartnerGateDevice {
  deviceId?: string;
  name?: string;
  placement?: { gateZone?: string; mode?: 'IN' | 'OUT'; version?: number };
  /** 마지막 근무 준비 보고가 있는가(SCR-033) */
  ready?: boolean;
  /** 받은 목록(이벤트 패키지)의 일련번호 */
  packageSeq?: number;
  lastSyncAt?: string;
  pendingUploads?: number;
  /** 그 기기에 지금 현장 스태프가 로그인해 있는지. ticket-svc가 아직 싣지 않는다 */
  staffLoggedIn?: boolean;
}

/** GET /v1/partner/events/{eventId}/gate-status 200(openapi GateStatus). 모든 칸이 선택이다 */
export interface PartnerGateStatus {
  devices?: PartnerGateDevice[];
  /** 구역별 입장 수(PASS, VERIFY 제외) */
  entriesByZone?: Record<string, number>;
  /** 구역별 입장할 수 있는 티켓 수. 기기를 배치할 구역 목록으로도 쓴다 */
  ticketsByZone?: Record<string, number>;
  /** 거부 사유별 건수(REJECT) */
  rejectsByReason?: Record<string, number>;
  openFlags?: number;
  boothCount?: number;
  overrideCount?: number;
  entryClosedAt?: string;
}

/** openapi GateFlag 한 줄. 사람을 가리키는 값은 없다 */
export interface PartnerGateFlag {
  flagId?: string;
  ticketId?: string;
  seatLabel?: string;
  gateZone?: string;
  kind?: string;
  awareness?: string;
  status?: string;
  createdAt?: string;
}

/** GET /v1/partner/events/{eventId}/flags 200(openapi GateFlagPage) */
export interface PartnerGateFlagPage {
  items?: PartnerGateFlag[];
  nextCursor?: string | null;
}

/** 파트너 현장 운영 현황(기기·구역·거부·이상 표시·마감). 개인정보 없음 */
export async function getPartnerEventGateStatus(eventId: string, signal?: AbortSignal): Promise<PartnerGateStatus> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerGateStatus>(OPERATIONS.getPartnerEventGateStatus, { params: { eventId }, signal });
}

/** 기기 배치 바꾸기(계약 putPartnerEventDevicePlacement). version은 지금 배치의 판이고 새로 배치하면 0이다 */
export async function putDevicePlacement(eventId: string, deviceId: string, body: { gateZone: string; mode: 'IN' | 'OUT' }, version: number): Promise<void> {
  const { partnerApi, OPERATIONS } = await load();
  await partnerApi().request(OPERATIONS.putPartnerEventDevicePlacement, { params: { eventId, deviceId }, body, ifMatch: `"${version}"` });
}

/** 회차 입장 정책 바꾸기(계약 putPartnerEventEntryPolicy). version은 공연 상세가 준 그 회차의 판이다 */
export async function putEntryPolicy(eventId: string, reentryAllowed: boolean, version: number): Promise<void> {
  const { partnerApi, OPERATIONS } = await load();
  await partnerApi().request(OPERATIONS.putPartnerEventEntryPolicy, { params: { eventId }, body: { reentryAllowed }, ifMatch: `"${version}"` });
}

/** 이상 표시 목록(최근 순 커서). 더 없으면 nextCursor가 null이다 */
export async function listPartnerEventFlags(
  eventId: string,
  query: { cursor?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<PartnerGateFlagPage> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerGateFlagPage>(OPERATIONS.listPartnerEventFlags, { params: { eventId }, query, signal });
}

/** 시험·화면이 같은 모양으로 오류를 읽도록 내보낸다. */
export type PartnerApiProblem = ProblemShape;

/* ---------- 회차 취소·연기(SCR-044, BAT-421) ---------- */

export type EventCancellationKind = 'CANCEL' | 'POSTPONE';
export type FaultOpinion = 'ORGANIZER' | 'FORCE_MAJEURE' | 'CONTENT_CHANGE';
export type EventCancellationStatus =
  | 'REQUESTED'
  | 'JUDGED'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'RUNNING'
  | 'PAUSED'
  | 'REFUND_WINDOW'
  | 'COMPLETED'
  | 'REJECTED';

/** 파트너가 보는 회차 취소·연기 요청 상태(openapi PartnerEventCancellationStatus). 미리보기·결제사별 몫·판정자는 없다 */
export interface PartnerEventCancellationStatus {
  requestId: string;
  eventId: string;
  kind: EventCancellationKind;
  status: EventCancellationStatus | string;
  requestedAt: string;
  reason?: string | null;
  evidenceRef?: string | null;
  faultOpinion?: FaultOpinion | null;
  newStartsAt?: string | null;
  judgementDueAt?: string | null;
  fault?: FaultOpinion | null;
  judgementSummary?: string | null;
  rejectionReason?: string | null;
  refundProgress?: { total: number; done: number; failed: number } | null;
  pausedBy?: 'AUTOMATIC' | 'OPERATOR' | null;
  postponement?: { refundApplicationCount: number; refundDeadlineAt: string } | null;
  compensation?: { targetCount: number; totalAmount: number } | null;
}

/** 파트너 공연 개요에서 회차를 고르는 데 쓰는 값만 */
export interface CreatePartnerEventCancellationBody {
  kind: EventCancellationKind;
  faultOpinion?: FaultOpinion;
  reason: string;
  evidenceRef?: string;
  newStartsAt?: string;
}

/** 회차 취소·연기 요청(파트너 관리자, Idempotency-Key 필수). 같은 키·같은 본문의 다시 보내기는 처음 답을 준다 */
export async function requestEventCancellation(eventId: string, body: CreatePartnerEventCancellationBody, idempotencyKey: string): Promise<{ requestId?: string }> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<{ requestId?: string }>(OPERATIONS.createPartnerEventCancellation, {
    params: { eventId },
    body,
    idempotencyKey,
  });
}

/** 그 회차의 가장 최근 요청 하나. 없으면 404다(화면은 '요청 없음') */
export async function getEventCancellation(eventId: string, signal?: AbortSignal): Promise<PartnerEventCancellationStatus> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerEventCancellationStatus>(OPERATIONS.getPartnerEventCancellation, { params: { eventId }, signal });
}

/* ---------- F-07-12 SCR-062·063 파트너 홈·공연 개요 ---------- */

export type PartnerHomeSaleReview = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
export type PartnerHomeSaleStatus = 'UPCOMING' | 'ON_SALE' | 'ALL_HELD' | 'SOLD_OUT' | 'ENDED' | null;
export type PartnerHomeSuspensionCode = 'SELLER_IDENTITY' | 'LEGAL_REQUEST' | 'FRAUD_SUSPECTED' | 'OTHER' | null;

export interface PartnerHomeSummary {
  productionId: string;
  title: string;
  eventCount: number;
  saleReview: PartnerHomeSaleReview;
  hasApprovalHistory: boolean;
  rejectionReason: string | null;
  suspensionReasonCode: PartnerHomeSuspensionCode;
  firstOpenAt?: string;
  saleStatus: PartnerHomeSaleStatus;
  pgPrimary: 'TOSS' | 'PORTONE' | null;
  payoutHoldReason: 'KYC' | 'ACCOUNT_CHANGE' | 'BALANCE' | 'ACCOUNT_MISMATCH' | 'SALE_SUSPENDED' | null;
}

export interface PartnerHomePage {
  items: PartnerHomeSummary[];
  nextCursor: string | null;
}

export interface PartnerHomeTodo {
  asOf: string;
  rejectedSaleReviewCount: number | null;
  settlementDisputeDueCount: number | null;
  settlementDisputeEarliestDueAt: string | null;
  openGateFlagCount: number | null;
  pendingStaffInvitationCount: number | null;
}

export interface PartnerHomeEvent {
  eventId: string;
  version: number;
  pending: boolean;
  openAt: string;
  lobbyMinutes: number;
  entryOpensAt: string | null;
  startsAt: string;
  endsAt: string;
  reentryAllowed: boolean;
  lobbyShuffle: boolean;
  openBatch: boolean;
  seatAssignment: 'PICK' | 'AUTO';
  perPersonLimit: number;
  status: string;
  saleStatus: PartnerHomeSaleStatus;
  soldPercent: number | null;
  entryClosedAt: string | null;
}

export interface PartnerHomeImage {
  imageId: string;
  kind: 'POSTER' | 'DETAIL';
  alt: string;
  order: number;
  width: number;
  height: number;
  version: number;
  url: string;
  derivatives: Record<string, string>;
}

/** 계약 Genre 열거(openapi Genre). 등록·수정 본문이 같은 값을 쓴다 */
export type ProductionGenre = '콘서트' | '뮤지컬' | '연극' | '클래식' | '페스티벌' | '팬미팅' | '기타';

/** PATCH /v1/partner/productions/{productionId} 본문(계약 PartnerProductionUpdate, 닫힌 객체). 보낸 칸만 바뀐다 */
export interface PartnerProductionUpdateBody {
  title?: string;
  genre?: ProductionGenre;
  ageRating?: string | null;
  runningMinutes?: number | null;
  placeId?: string;
  newPlace?: { name: string; address: string };
  artists?: ({ artistId: string; name?: never } | { name: string; artistId?: never })[];
  aliases?: string[];
}

export interface PartnerProductionOverview {
  productionId: string;
  version: number;
  title: string;
  genre: string;
  ageRating: string | null;
  runningMinutes: number | null;
  place: { placeId: string; name: string } | null;
  requestedPlace: { name: string; address: string } | null;
  artists: { artistId: string | null; name: string }[];
  aliases: string[];
  saleReview: PartnerHomeSaleReview;
  hasApprovalHistory: boolean;
  saleApprovedAt: string | null;
  rejectionReason: string | null;
  suspensionReasonCode: PartnerHomeSuspensionCode;
  hasPendingRevision: boolean;
  pendingRevisionFields: string[];
  progressStage: string;
  images: PartnerHomeImage[];
  events: PartnerHomeEvent[];
}

/** openapi SellerChangeRequest.changes[].field. 판매자 신원정보 7항목과 같은 이름이다. */
export type SellerProfileField = 'legalName' | 'representative' | 'address' | 'phone' | 'email' | 'businessRegNo' | 'mailOrderReportNo';

/** openapi SellerChangeRequestState. 검토 중인 변경 요청 하나를 그대로 답한다. */
export interface SellerChangeState {
  requestId: string;
  status: 'IN_REVIEW' | 'APPLIED' | 'REJECTED';
  fields: SellerProfileField[];
  requestedAt: string;
  /** 상호·대표자를 바꾸면 PEAKET 운영자가 판매자 정보를 다시 확인한다(POL-039, ADR-0066 결정 12) */
  identityReviewRequired: boolean;
}

/** openapi SellerChangeOutcome. 가장 최근 변경 요청의 결과다. 운영자가 쓴 글은 계약에 없다(ADR-0460) */
export interface SellerChangeOutcome {
  requestId: string;
  status: 'APPLIED' | 'REJECTED';
  fields: SellerProfileField[];
  requestedAt: string;
  decidedAt: string;
  /** 반려 사유 범주. 나중에 늘 수 있다(x-extensible-enum). 승인과 범주가 없는 옛 반려는 null */
  reasonCategory: string | null;
}

export interface SellerProfileInfo {
  legalName: string;
  representative: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  businessRegNo: string | null;
  mailOrderReportNo: string | null;
  /** 정본 SellerInfo.exemptionBasis는 optional string. 없으면 칸이 없다(RV-03). */
  exemptionBasis?: string;
}

/** GET /v1/partner/seller-profile 200(openapi SellerProfile) */
export interface PartnerSellerProfile {
  seller: SellerProfileInfo;
  /** 마지막 확인(PEAKET 판매 승인에 쓰인 값) */
  verifiedAt: string | null;
  /** 검토 중인 변경 요청. 없으면 null */
  pendingChange: SellerChangeState | null;
  /** 가장 최근 요청의 결과. 검토 중이거나 결정된 요청이 없으면 null, 이전 판 서버는 칸을 주지 않는다 */
  lastDecision?: SellerChangeOutcome | null;
}

/** POST /v1/partner/seller-profile/change-requests 본문(openapi SellerChangeRequest). 근거 서류는 참조값만 보낸다 */
export interface SellerChangeRequestBody {
  changes: { field: SellerProfileField; newValue: string }[];
  evidenceRef?: string;
}

export interface PartnerHomeQuery {
  saleReview?: PartnerHomeSaleReview[];
  hasApprovalHistory?: boolean;
  saleStatus?: Exclude<PartnerHomeSaleStatus, null>[];
  from?: string;
  to?: string;
  q?: string;
  cursor?: string;
  limit?: number;
}

export async function listPartnerProductions(query: PartnerHomeQuery = {}, signal?: AbortSignal): Promise<PartnerHomePage> {
  const { partnerApi, OPERATIONS } = await load();
  const q: Record<string, string | number | boolean | undefined | readonly (string | number | boolean)[]> = { ...query };
  return partnerApi().request<PartnerHomePage>(OPERATIONS.listPartnerProductions, { query: q, signal });
}

export async function getPartnerTodoSummary(signal?: AbortSignal): Promise<PartnerHomeTodo> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerHomeTodo>(OPERATIONS.getPartnerTodoSummary, { signal });
}

/** 공연 개요와 함께 GET 응답의 ETag(공연의 판)를 돌려준다. 수정 화면은 이 값을 저장의 If-Match로 넘긴다 */
export interface PartnerProductionWithEtag {
  detail: PartnerProductionOverview;
  /** GET 응답의 ETag(예: `"7"`). 서버가 싣지 않으면 null */
  etag: string | null;
}

export async function getPartnerProduction(productionId: string, signal?: AbortSignal): Promise<PartnerProductionOverview> {
  return (await getPartnerProductionWithEtag(productionId, signal)).detail;
}

export async function getPartnerProductionWithEtag(productionId: string, signal?: AbortSignal): Promise<PartnerProductionWithEtag> {
  const { partnerApi, OPERATIONS } = await load();
  const r = await partnerApi().send<PartnerProductionOverview>(OPERATIONS.getPartnerProduction, { params: { productionId }, signal });
  return { detail: r.data, etag: r.headers.get('etag') };
}

/**
 * 공연 등록 정보 고치기(계약 updatePartnerProduction). If-Match는 GET 응답의 ETag를 그대로 넘기고,
 * 응답의 새 ETag도 함께 돌려준다. 회차·이미지·좌석맵·정책은 이 경로가 건드리지 않는다(ADR-0198 결정 1).
 */
export async function updatePartnerProduction(
  productionId: string,
  body: PartnerProductionUpdateBody,
  opts: { ifMatch: string; signal?: AbortSignal },
): Promise<PartnerProductionWithEtag> {
  const { partnerApi, OPERATIONS } = await load();
  const r = await partnerApi().send<PartnerProductionOverview>(OPERATIONS.updatePartnerProduction, {
    params: { productionId },
    body,
    ifMatch: opts.ifMatch,
    signal: opts.signal,
    timeoutMs: 20_000,
  });
  return { detail: r.data, etag: r.headers.get('etag') };
}

/** 회차 고치기 본문 가운데 이 콘솔이 고치는 시각 넷(계약 PartnerEventUpdate). 보낸 칸만 바뀐다 */
export interface PartnerEventTimesUpdate {
  startsAt?: string;
  endsAt?: string;
  entryOpensAt?: string;
  openAt?: string;
}

/** 회차 고치기 결과(openapi PartnerEventUpdated) */
export interface PartnerEventUpdated {
  eventId: string;
  version: number;
  pending: boolean;
  warnings: { eventIndex: number; code: string; suggestedOpenAt?: string }[];
}

/** 회차 고치기(계약 updatePartnerEvent). If-Match는 공연 상세가 준 그 회차의 version이다 */
export async function updatePartnerEvent(eventId: string, body: PartnerEventTimesUpdate, version: number): Promise<PartnerEventUpdated> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerEventUpdated>(OPERATIONS.updatePartnerEvent, { params: { eventId }, body, ifMatch: `"${version}"`, timeoutMs: 20_000 });
}

export async function getPartnerSellerProfile(signal?: AbortSignal): Promise<PartnerSellerProfile> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerSellerProfile>(OPERATIONS.getPartnerSellerProfile, { signal });
}

/**
 * 판매자 정보 변경 요청(계약 createPartnerSellerProfileChangeRequest, F-07-3 서버·F-07-9 화면).
 * 파트너 관리자만 부르고, 서버가 검토 중 요청이 있으면 409, 형식이 틀리면 422다.
 * 계약에 재인증 머리가 없어 X-Reauth-Token을 붙이지 않는다. 다시 보내기는 멱등 키로 막는다(guidelines §4).
 */
export async function createSellerProfileChangeRequest(body: SellerChangeRequestBody): Promise<SellerChangeState> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<SellerChangeState>(OPERATIONS.createPartnerSellerProfileChangeRequest, {
    body,
    idempotencyKey: newIdempotencyKey(),
    timeoutMs: 20_000,
  });
}

/* ---------- SCR-020 로그인 1·2단계 ---------- */

/** POST /v1/partner/auth/sessions 본문 1단계(openapi AdminLoginPasswordStep) */
export interface PartnerLoginPasswordStep {
  email: string;
  password: string;
  deviceId?: string;
  humanCheckToken?: string;
}

/** POST /v1/partner/auth/sessions 본문 2단계(openapi AdminLoginSecondStep) */
export interface PartnerLoginSecondStep {
  loginStep: string;
  code: string;
}

/** 200 1단계 통과(openapi AdminLoginStep). 세션 쿠키는 아직 없고 loginStep을 2단계에 그대로 보낸다 */
export interface PartnerLoginStep {
  next: 'TOTP';
  loginStep: string;
  expiresInSeconds: number;
}

/** 200 2단계 통과(openapi AdminLoginDone). 세션 쿠키 둘은 응답 머리(Set-Cookie)로만 온다 */
export interface PartnerLoginDone {
  next: 'DONE';
}

export type PartnerLoginResponse = PartnerLoginStep | PartnerLoginDone;

/**
 * 로그인 1·2단계(openapi createPartnerAuthSession). 같은 경로에 본문 모양으로 단계를 고른다.
 * 토큰·비밀번호·코드를 주소·쿼리에 싣지 않고 본문에만 넣는다. 쿠키는 브라우저가 `credentials: include`로 받는다.
 */
export async function createPartnerLoginSession(
  body: PartnerLoginPasswordStep | PartnerLoginSecondStep,
  signal?: AbortSignal,
): Promise<PartnerLoginResponse> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerLoginResponse>(OPERATIONS.createPartnerAuthSession, { body, signal, timeoutMs: 20_000 });
}

/* ---------- SCR-020 초대 수락 ④ ---------- */
// 세션이 없는 공개 작업이다. 초대 토큰과 단계 토큰(acceptanceStep)은 본문에만 싣고 주소·머리에 싣지 않는다(guidelines §9).
// 멱등 키를 받지 않는 쓰기라 api-client가 스스로 다시 보내지 않는다.

/** 비밀번호·복구 코드 해시와 키 서비스가 걸려 로그인과 같은 한도를 쓴다 */
const INVITATION_TIMEOUT_MS = 20_000;

export async function startPartnerInvitation(invitationToken: string): Promise<AdminInvitationAcceptance> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<AdminInvitationAcceptance>(OPERATIONS.createPartnerAuthInvitationAcceptance, { body: { invitationToken }, timeoutMs: INVITATION_TIMEOUT_MS });
}

export async function setPartnerInvitationPassword(acceptanceStep: string, password: string): Promise<AdminInvitationProgress> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<AdminInvitationProgress>(OPERATIONS.createPartnerAuthInvitationPassword, { body: { acceptanceStep, password }, timeoutMs: INVITATION_TIMEOUT_MS });
}

export async function beginPartnerInvitationTotp(acceptanceStep: string): Promise<AdminInvitationTotpEnrollment> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<AdminInvitationTotpEnrollment>(OPERATIONS.createPartnerAuthInvitationTotpEnrollment, { body: { acceptanceStep }, timeoutMs: INVITATION_TIMEOUT_MS });
}

export async function confirmPartnerInvitationTotp(acceptanceStep: string, code: string): Promise<AdminInvitationTotpConfirmed> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<AdminInvitationTotpConfirmed>(OPERATIONS.createPartnerAuthInvitationTotpConfirmation, { body: { acceptanceStep, code }, timeoutMs: INVITATION_TIMEOUT_MS });
}

export async function beginPartnerInvitationPasskey(acceptanceStep: string): Promise<AdminPasskeyRegistration> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<AdminPasskeyRegistration>(OPERATIONS.createPartnerAuthInvitationPasskeyRegistration, { body: { acceptanceStep }, timeoutMs: INVITATION_TIMEOUT_MS });
}

export async function finishPartnerInvitationPasskey(acceptanceStep: string, registrationId: string, credential: WebAuthnAttestation): Promise<AdminPasskey> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<AdminPasskey>(OPERATIONS.createPartnerAuthInvitationPasskey, { body: { acceptanceStep, registrationId, credential }, timeoutMs: INVITATION_TIMEOUT_MS });
}

/** 204라 본문이 없고 세션 쿠키도 주지 않는다. 화면은 로그인으로 보낸다 */
export async function completePartnerInvitation(acceptanceStep: string): Promise<void> {
  const { partnerApi, OPERATIONS } = await load();
  await partnerApi().request(OPERATIONS.createPartnerAuthInvitationCompletion, { body: { acceptanceStep, recoveryCodesSaved: true }, timeoutMs: INVITATION_TIMEOUT_MS });
}

/* ---------- SCR-020 내 계정 보안(F-07-13) ---------- */

/** GET /v1/partner/auth/security-settings 200 */
export interface PartnerSecuritySettings {
  totpRegistered: boolean;
  recoveryCodesRemaining: number;
  passkeyCount: number;
  sessionLimit: number;
}

/** GET /v1/partner/auth/sessions 200의 한 줄 */
export interface PartnerDeviceSession {
  sessionId: string;
  deviceName: string | null;
  lastActiveAt: string;
  current: boolean;
  otherSessions: number;
}

export async function getPartnerAuthSecuritySettings(signal?: AbortSignal): Promise<PartnerSecuritySettings> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerSecuritySettings>(OPERATIONS.getPartnerAuthSecuritySettings, { signal });
}

export async function getPartnerAuthSessions(signal?: AbortSignal): Promise<PartnerDeviceSession[]> {
  const { partnerApi, OPERATIONS } = await load();
  const r = await partnerApi().request<{ items: PartnerDeviceSession[] }>(OPERATIONS.getPartnerAuthSessions, { signal });
  return r.items;
}

/** 시작은 재인증 토큰을 X-Reauth-Token 머리로만 싣고 본문은 없다 */
export async function beginPartnerTotpEnrollment(reauthToken: string): Promise<{ otpauthUri: string }> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<{ otpauthUri: string }>(OPERATIONS.createPartnerAuthTotpEnrollment, { headers: { 'X-Reauth-Token': reauthToken }, timeoutMs: 20_000 });
}

/** 확인 코드는 본문 { code }에만 싣는다(토큰·시드를 주소에 싣지 않는다) */
export async function confirmPartnerTotpEnrollment(code: string): Promise<{ recoveryCodes: string[] }> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<{ recoveryCodes: string[] }>(OPERATIONS.createPartnerAuthTotpConfirmation, { body: { code }, timeoutMs: 20_000 });
}

export async function recreatePartnerRecoveryCodes(reauthToken: string): Promise<{ recoveryCodes: string[] }> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<{ recoveryCodes: string[] }>(OPERATIONS.createPartnerAuthRecoveryCodes, { headers: { 'X-Reauth-Token': reauthToken }, timeoutMs: 20_000 });
}

export async function deletePartnerAuthSession(sessionId: string, reauthToken: string): Promise<void> {
  const { partnerApi, OPERATIONS } = await load();
  await partnerApi().request(OPERATIONS.deletePartnerAuthSession, { params: { sessionId }, headers: { 'X-Reauth-Token': reauthToken }, timeoutMs: 20_000 });
}
