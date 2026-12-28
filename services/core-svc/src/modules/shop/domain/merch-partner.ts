// 파트너 배송·반품 처리의 순수 규칙(SCR-023, FR-024, BUILD_ORDER BAT-610 잔여).
// 통계 기간·가린 수취인·송장 한 칸 해석·교환권 값·송장 CSV 해석처럼 저장소와 HTTP 사이에 두는 계산만 모은다.
// 표와 상태도는 docs/data.md merch_order·merch_order_item, docs/planning/03 §2.13이다. 전이 자격은 merch-order.ts에 있다.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { kstDateOf } from './business-day.js';
import { addDays, kstDayStart, maskName, maskPhone, type MerchItemStatus } from './merch.js';
import { addCalendarMonthsKst, shipmentImportInvalid, ShopProblem, type ShopOrder, type ShopOrderItem } from './merch-order.js';
import type { RefundRow } from './merch-ports.js';

/** 통계 기본 기간 30일 [가정](openapi listPartnerMerchOrderStats) */
export const PARTNER_STATS_DEFAULT_DAYS = 30;
/** 통계 최대 기간 92일 [가정](같은 문서) */
export const PARTNER_STATS_MAX_DAYS = 92;
/** 송장 파일 5MB [가정](openapi createPartnerMerchShipmentImport) */
export const SHIPMENT_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
/** 송장 파일 5,000행 [가정](같은 문서) */
export const SHIPMENT_IMPORT_MAX_ROWS = 5_000;
/** 명단 내려받기 보유: 배송 완료 뒤 3개월(POL-023) */
export const DELIVERY_RETENTION_MONTHS = 3;
/** 배송 완료 기록이 없을 때 송장 등록부터 배송 완료로 볼 때까지의 날 수 [가정](정산 기준일과 같은 대체값, settlement §4.5) */
const ASSUMED_DELIVERY_DAYS = 14;
/** 메모리 조립(개발·시험)의 교환권 열쇠. 운영은 PEAKET_MERCH_VOUCHER_KEY를 쓴다 */
export const MEMORY_MERCH_VOUCHER_KEY = 'peaket-merch-voucher-ci';

/** 파트너 목록·내려받기가 읽는 한 줄(항목 + 주문의 개인정보 원문) */
export interface PartnerItemRow {
  item: ShopOrderItem;
  /** 사람이 읽는 주문번호. 저장된 번호가 없는 옛 주문은 옛 번호(legacyOrderNumberOf, ADR-0396) */
  orderNumber: string;
  version: number;
  orderedAt: Date;
  escrow: boolean;
  recipientName: string | null;
  recipientPhone: string | null;
  /** 배송지 원문(merch_order.delivery_address 한 칸). 목록 응답에는 싣지 않고 내려받기에만 쓴다 */
  deliveryAddress: string | null;
  /** 이 항목이 든 환급들(만든 차례) */
  refunds: readonly ItemRefund[];
}

export type ItemRefund = Pick<RefundRow, 'kind' | 'status' | 'failReason'>;

/** 거절할 수 없게 하는 환급: 반품 환급은 결제사가 거절했어도, 그 밖은 끝나지 않은 것만 */
export const blocksReturnRejection = (r: Pick<ItemRefund, 'kind' | 'status'>): boolean => r.kind === 'RETURN' || r.status === 'REQUESTED' || r.status === 'CANCEL_PENDING';

/** 끝나지 않은 반품 환급의 모습(openapi PartnerMerchOrderItem.returnRefund, ADR-0647) */
export type ReturnRefundProgress = 'IN_PROGRESS' | 'WAITING_ACCOUNT' | 'FAILED';

/** 다시 만든 환급이 있으면 마지막 것으로 본다. 돈이 나갔으면(CANCELLED) 항목 상태가 말하므로 null이다 */
export function returnRefundOf(refunds: readonly ItemRefund[]): ReturnRefundProgress | null {
  const last = refunds.filter((r) => r.kind === 'RETURN').at(-1);
  if (!last || last.status === 'CANCELLED') return null;
  if (last.status !== 'REJECTED') return 'IN_PROGRESS';
  return last.failReason === 'REFUND_ACCOUNT_REQUIRED' ? 'WAITING_ACCOUNT' : 'FAILED';
}

export interface PartnerItemPage {
  items: PartnerItemRow[];
  nextCursor: string | null;
}

export interface PartnerItemFilter {
  promoterId: string;
  status?: readonly MerchItemStatus[] | undefined;
  fulfillment?: 'DELIVERY' | 'PICKUP' | 'WALLET' | undefined;
  productId?: string | undefined;
  /** 주문 시각(KST 날짜의 시작, ms). 없으면 거르지 않는다 */
  fromMs?: number | undefined;
  /** 주문 시각의 끝(다음 날 00:00 KST, ms) */
  toMsExclusive?: number | undefined;
  cursor?: string | undefined;
  limit: number;
}

export interface PartnerStatsQuery {
  promoterId: string;
  /** KST 날짜 YYYY-MM-DD(포함) */
  from: string;
  to: string;
  fromMs: number;
  toMsExclusive: number;
  /** 이 판매자의 이 공연 회차에 이어진 주문만(현장 수령). 택배 주문에는 회차가 없어 들지 않는다(ADR-0525 결정 6) */
  linkedProductionId?: string | undefined;
  cursor?: string | undefined;
  limit: number;
}

export interface PartnerStatsRow {
  productId: string;
  productName: string;
  orderCount: number;
  quantity: number;
  deliveryQuantity: number;
  pickupQuantity: number;
  cancelCount: number;
  returnCount: number;
}

export interface PartnerStats {
  totals: {
    orderCount: number;
    quantity: number;
    deliveryOrderCount: number;
    pickupOrderCount: number;
    cancelReturnCount: number;
  };
  daily: { date: string; orderCount: number }[];
  items: PartnerStatsRow[];
  nextCursor: string | null;
}

/** 쓰기 응답(openapi PartnerMerchItemState) */
export interface PartnerItemState {
  itemId: string;
  orderId: string;
  version: number;
  status: MerchItemStatus;
  trackingCarrier: string | null;
  trackingNo: string | null;
  returnReceivedAt: string | null;
}

/** 송장 한 건을 쓴다. expectedVersion은 If-Match의 판이고, 없으면(CSV 묶음) 보지 않는다 */
export interface ShipmentWrite {
  promoterId: string;
  itemId: string;
  carrier: string;
  trackingNo: string;
  expectedVersion?: number | undefined;
  nowMs: number;
}

export type PartnerShipmentOutcome = { kind: 'updated'; state: PartnerItemState } | { kind: 'not-found' } | { kind: 'state-conflict' } | { kind: 'version-mismatch' };

/** 송장 CSV 한 행(해석 결과). preFailed는 형식이 틀렸거나 파일 안에서 중복된 행이다 */
export interface ShipmentImportRow {
  /** 파일의 줄 번호(머리 줄 다음이 2) */
  row: number;
  itemId: string | null;
  carrier: string;
  trackingNo: string;
  preFailed?: 'INVALID_FORMAT' | 'DUPLICATE_IN_FILE' | undefined;
}

export interface ShipmentImportResult {
  totalRows: number;
  appliedCount: number;
  failedRows: { row: number; itemId: string | null; reason: 'INVALID_FORMAT' | 'NOT_FOUND' | 'STATE_CONFLICT' | 'DUPLICATE_IN_FILE' }[];
}

/** 현장 수령 결과(openapi PartnerMerchPickupResult, 이름·연락처 없음) */
export interface PartnerPickupResult {
  orderId: string;
  pickedUpAt: string;
  items: { itemId: string; productName: string; optionSummary: string | null; quantity: number; status: 'PICKED_UP' }[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CARRIER = /^[A-Z0-9_]{2,30}$/;
const TRACKING_NO = /^[0-9A-Za-z-]{8,30}$/;

/** 그 항목의 If-Match 판. 표에 판 칸이 없어 메모리 어댑터가 넣은 값 또는 행 xmin이다 */
export const versionOf = (item: Pick<ShopOrderItem, 'version'>): number => item.version ?? 1;

/** 목록에 싣는 받는 분이나 수거할 분(가린 값). 값이 없거나, 볼 수 있는 기간이 아니면 null이다(POL-023) */
export function recipientOf(row: Pick<PartnerItemRow, 'item' | 'recipientName' | 'recipientPhone'>, nowMs: number): { nameMasked: string; phoneMasked: string } | null {
  if (row.recipientName === null || row.recipientPhone === null) return null;
  if (addressRetentionOf(row.item.fulfillment, [row.item], nowMs).kind !== 'open') return null;
  return { nameMasked: maskName(row.recipientName), phoneMasked: maskPhone(row.recipientPhone) };
}

/**
 * 받는 분의 정보를 지금 볼 수 있는가(동의에 적은 보유 기간, POL-023, ADR-0531).
 * - unneeded: 보내기 전에 모두 취소돼 보낼 일이 없다
 * - open: 볼 수 있다. endsAt이 null이면 아직 보내지 않은 항목이 있어 끝이 정해지지 않았다
 * - ended: 배송 완료 뒤 3개월이 지났다
 */
export type DeliveryRetention = { kind: 'unneeded' } | { kind: 'open'; endsAt: Date | null } | { kind: 'ended' };

type DeliveryProgress = Pick<ShopOrderItem, 'status' | 'shippedAt' | 'deliveredAt'>;

/** 주소는 주문에 하나라, 항목마다 배송 완료일이 다르면 가장 늦은 항목으로 센다 */
export function deliveryRetentionOf(items: readonly DeliveryProgress[], nowMs: number): DeliveryRetention {
  const needed = items.filter((i) => !isCancelledBeforeShipping(i));
  if (needed.length === 0) return { kind: 'unneeded' };
  let endsAtMs = 0;
  for (const item of needed) {
    const arrivedAt = arrivedAtMs(item);
    if (arrivedAt === null) return { kind: 'open', endsAt: null };
    endsAtMs = Math.max(endsAtMs, addCalendarMonthsKst(arrivedAt, DELIVERY_RETENTION_MONTHS));
  }
  return nowMs > endsAtMs ? { kind: 'ended' } : { kind: 'open', endsAt: new Date(endsAtMs) };
}

const isCancelledBeforeShipping = (i: DeliveryProgress): boolean => (i.status === 'CANCELLED' || i.status === 'REFUNDED') && !i.shippedAt && !i.deliveredAt;

const arrivedAtMs = (i: DeliveryProgress): number | null => {
  if (i.deliveredAt) return i.deliveredAt.getTime();
  return i.shippedAt ? i.shippedAt.getTime() + ASSUMED_DELIVERY_DAYS * 24 * 60 * 60 * 1000 : null;
};

/** 반품이 끝나지 않았다. 현장에서 받은 상품은 이동안만 수거지를 본다(ADR-0630) */
const isReturnOpen = (i: Pick<ShopOrderItem, 'status'>): boolean => i.status === 'RETURN_REQUESTED' || i.status === 'RETURN_RECEIVED' || i.status === 'DISPUTED';

/** 이 주문의 이름·연락처·주소를 지금 볼 수 있는가. 택배는 배송지, 현장 수령은 반품의 수거지다 */
export function addressRetentionOf(fulfillment: ShopOrder['fulfillment'], items: readonly DeliveryProgress[], nowMs: number): DeliveryRetention {
  if (fulfillment === 'DELIVERY') return deliveryRetentionOf(items, nowMs);
  return fulfillment === 'PICKUP' && items.some(isReturnOpen) ? { kind: 'open', endsAt: null } : { kind: 'unneeded' };
}

/** 주문별 배송지(openapi PartnerMerchDeliveryAddress) */
export interface PartnerDeliveryAddress {
  orderId: string;
  recipientName: string;
  recipientPhone: string;
  /** 우편번호·기본 주소·상세 주소를 이은 한 줄(merch_order.delivery_address 한 칸 그대로) */
  address: string;
  retentionEndsAt: string | null;
}

/** 배송지 보기의 원천: 소속 파트너의 주문과 그 항목 */
export interface DeliveryOrder extends Pick<ShopOrder, 'orderId' | 'fulfillment' | 'status' | 'recipientName' | 'recipientPhone' | 'deliveryAddress'> {
  items: readonly DeliveryProgress[];
}

export type DeliveryView = { kind: 'found'; address: PartnerDeliveryAddress } | { kind: 'not-found' } | { kind: 'ended' };

/** 볼 배송지가 없는 까닭(반품하지 않는 현장 수령·결제 전·보내기 전 취소·값 없음)은 가르지 않고 모두 not-found다 */
export function deliveryViewOf(order: DeliveryOrder | undefined, nowMs: number): DeliveryView {
  if (order === undefined || order.status !== 'PAID') return { kind: 'not-found' };
  const { recipientName, recipientPhone, deliveryAddress } = order;
  if (recipientName === null || recipientPhone === null || deliveryAddress === null) return { kind: 'not-found' };
  const retention = addressRetentionOf(order.fulfillment, order.items, nowMs);
  if (retention.kind === 'unneeded') return { kind: 'not-found' };
  if (retention.kind === 'ended') return { kind: 'ended' };
  return { kind: 'found', address: { orderId: order.orderId, recipientName, recipientPhone, address: deliveryAddress, retentionEndsAt: retention.endsAt?.toISOString() ?? null } };
}

/** 주문 때 고른 옵션을 한 줄로(예 `색상: 인디고 / 사이즈: M`). 없으면 null */
export function optionSummaryOf(item: Pick<ShopOrderItem, 'optionSnapshot'>): string | null {
  const entries = Object.entries(item.optionSnapshot?.options ?? {});
  if (entries.length === 0) return null;
  return entries.map(([name, value]) => `${name}: ${value}`).join(' / ');
}

/** `운송장 코드:번호` 한 칸(docs/data.md tracking_no)을 택배사 코드와 번호로 나눈다. 콜론이 없으면 옛 행으로 보고 번호만 둔다 */
export function trackingPartsOf(trackingNo: string | null | undefined): { carrier: string | null; number: string | null } {
  if (trackingNo === null || trackingNo === undefined || trackingNo === '') return { carrier: null, number: null };
  const at = trackingNo.indexOf(':');
  if (at < 0) return { carrier: null, number: trackingNo };
  return { carrier: trackingNo.slice(0, at), number: trackingNo.slice(at + 1) };
}

export function storedTracking(carrier: string, trackingNo: string): string {
  return `${carrier}:${trackingNo}`;
}

/** 통계 기간. 없으면 최근 30일이고 92일을 넘거나 from이 to보다 늦으면 400이다 */
export function statsRangeOf(input: { from?: string | undefined; to?: string | undefined }, nowMs: number): { from: string; to: string; fromMs: number; toMsExclusive: number } {
  const today = kstDateOf(nowMs);
  const to = input.to ?? today;
  const from = input.from ?? addDays(to, -(PARTNER_STATS_DEFAULT_DAYS - 1));
  return rangeOf(from, to);
}

/** 목록의 선택 기간. 한쪽만 있으면 열린 쪽으로 둔다(from만 있으면 from부터, to만 있으면 to까지) */
export function itemRangeOf(input: { from?: string | undefined; to?: string | undefined }): { fromMs?: number; toMsExclusive?: number } {
  const from = input.from ?? undefined;
  const to = input.to ?? undefined;
  if (from !== undefined && to !== undefined && from > to) throw rangeInvalid();
  return {
    ...(from === undefined ? {} : { fromMs: kstDayStart(from).getTime() }),
    ...(to === undefined ? {} : { toMsExclusive: kstDayStart(addDays(to, 1)).getTime() }),
  };
}

function rangeOf(from: string, to: string): { from: string; to: string; fromMs: number; toMsExclusive: number } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw rangeInvalid();
  const fromDay = kstDayStart(from);
  const toDay = kstDayStart(to);
  const days = Math.round((toDay.getTime() - fromDay.getTime()) / 86_400_000) + 1;
  if (days < 1 || days > PARTNER_STATS_MAX_DAYS) throw rangeInvalid();
  return { from, to, fromMs: fromDay.getTime(), toMsExclusive: kstDayStart(addDays(to, 1)).getTime() };
}

function rangeInvalid() {
  return new ShopProblem('invalid-query', 400, 'from이 to보다 늦거나 기간이 92일을 넘었습니다');
}

/** KST 날짜 시각을 사람이 읽는 파일 이름 조각(YYYYMMDD)으로 */
export const fileDateOf = (nowMs: number): string => kstDateOf(nowMs).replaceAll('-', '');

// ---- 교환권(현장 수령) ----

/**
 * 주문 하나의 교환권 값. 팬 화면의 QR이 이 값을 그리고 파트너가 본문으로 보낸다(주소에 넣지 않는다).
 * 모양은 아직 계약이 정하지 않아 [가정] `v1.<base64url(주문 ID)>.<HMAC-SHA256 앞 16바이트 base64url>`로 둔다.
 */
export function merchVoucherToken(orderId: string, key: string): string {
  const id = orderId.toLowerCase();
  const mac = createHmac('sha256', key).update(`merch-pickup:${id}`, 'utf8').digest().subarray(0, 16).toString('base64url');
  return `v1.${Buffer.from(id, 'utf8').toString('base64url')}.${mac}`;
}

/** 교환권 값에서 주문 ID를 꺼낸다. 모양이 틀리거나 서명이 다르면 undefined(404) */
export function voucherOrderIdOf(token: string, key: string): string | undefined {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return undefined;
  const payload = parts[1];
  const mac = parts[2];
  if (payload === undefined || mac === undefined) return undefined;
  let id: string;
  try {
    id = Buffer.from(payload, 'base64url').toString('utf8').toLowerCase();
  } catch {
    return undefined;
  }
  if (!UUID.test(id)) return undefined;
  const want = Buffer.from(merchVoucherToken(id, key).split('.')[2]!, 'base64url');
  const got = Buffer.from(mac, 'base64url');
  return want.length === got.length && timingSafeEqual(want, got) ? id : undefined;
}

// ---- 송장 CSV(UTF-8, 머리 줄 itemId,carrier,trackingNo) ----

const SHIPMENT_HEAD = ['itemId', 'carrier', 'trackingNo'];
/** 화면의 양식. 끝의 orderNumber는 사람이 주문을 알아보는 칸이라 읽지 않는다(ADR-0531) */
const SHIPMENT_TEMPLATE_HEAD = [...SHIPMENT_HEAD, 'orderNumber'];

/**
 * 송장 CSV를 해석한다. 파일 전체를 못 읽으면 422(까닭은 detail), 행 하나가 틀리면 그 행만 실패로 남긴다.
 * 빈 줄은 세지 않고, 줄 번호는 머리 줄이 1이므로 첫 데이터 줄이 2다.
 * 양식(orderNumber 칸이 있는 파일)은 항목이 미리 채워져 있어, 택배사와 송장 번호가 모두 빈 줄을 아직 보내지 않은 주문으로 보고 건너뛴다.
 * @throws ShopProblem 422 merch-shipment-import-invalid
 */
export function parseShipmentCsv(bytes: Uint8Array): ShipmentImportRow[] {
  if (bytes.length > SHIPMENT_IMPORT_MAX_BYTES) throw shipmentImportInvalid(`파일이 ${SHIPMENT_IMPORT_MAX_BYTES}바이트를 넘습니다`);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw shipmentImportInvalid('UTF-8이 아닙니다');
  }
  const lines = text.replace(/^\uFEFF/, '').split('\n').map((l) => l.replace(/\r$/, ''));
  const header = lines[0]?.split(',').map((c) => c.trim()).join(',');
  const isTemplate = header === SHIPMENT_TEMPLATE_HEAD.join(',');
  if (!isTemplate && header !== SHIPMENT_HEAD.join(',')) {
    throw shipmentImportInvalid('머리 줄이 itemId,carrier,trackingNo가 아닙니다');
  }
  const out: ShipmentImportRow[] = [];
  const seen = new Set<string>();
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]!.trim() === '') continue;
    const line = i + 1;
    const cells = lines[i]!.split(',').map((c) => c.trim());
    if (isTemplate && cells.length === SHIPMENT_TEMPLATE_HEAD.length && cells[1] === '' && cells[2] === '') continue;
    if (out.length >= SHIPMENT_IMPORT_MAX_ROWS) throw shipmentImportInvalid(`${SHIPMENT_IMPORT_MAX_ROWS}행을 넘습니다`);
    const itemId = cells[0] !== undefined && UUID.test(cells[0]) ? cells[0].toLowerCase() : null;
    const carrier = cells[1] ?? '';
    const trackingNo = cells[2] ?? '';
    const malformed = cells.length !== (isTemplate ? SHIPMENT_TEMPLATE_HEAD : SHIPMENT_HEAD).length || itemId === null || !CARRIER.test(carrier) || !TRACKING_NO.test(trackingNo);
    if (malformed) {
      out.push({ row: line, itemId, carrier, trackingNo, preFailed: 'INVALID_FORMAT' });
      continue;
    }
    if (seen.has(itemId)) {
      out.push({ row: line, itemId, carrier, trackingNo, preFailed: 'DUPLICATE_IN_FILE' });
      continue;
    }
    seen.add(itemId);
    out.push({ row: line, itemId, carrier, trackingNo });
  }
  return out;
}
