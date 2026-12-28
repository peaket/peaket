// 굿즈 주문·상품 정산 원천(BUILD_ORDER BAT-610 잔여, FR-024·062, POL-037·039, settlement §4.5).
// 정본 표는 docs/data.md merch_order·merch_order_item이다. 이 파일은 다른 서비스(정산)가 읽는 원천과 정산 기준일 계산을 맡고,
// 팬 주문의 규칙은 merch-order.ts에 있다(BAT-600, ADR-0300).
// 주문 상태는 정본 상태도(docs/planning/03 §2.13 O1~O7) 값이다. 취소·환급은 항목 상태(I2·I16)다(ADR-0300 결정 9).
import { awaitsPurchaseConfirmation } from './merch-escrow.js';

export type MerchOrderStatus = 'CREATED' | 'AWAITING_DEPOSIT' | 'PAID' | 'EXPIRED' | 'FAILED';
export type MerchItemStatus = 'READY' | 'SHIPPED' | 'DELIVERED' | 'PICKED_UP' | 'LOCKED' | 'RETURN_REQUESTED' | 'RETURN_RECEIVED' | 'DISPUTED' | 'CANCELLED' | 'REFUNDED';
export type MerchFulfillment = 'DELIVERY' | 'PICKUP' | 'WALLET';
export type MerchPg = 'TOSS' | 'PORTONE' | 'SIMULATOR';
export type MerchPgStore = 'STANDARD' | 'ESCROW';

export class MerchProblem extends Error {
  constructor(
    readonly type: string,
    readonly status: number,
    readonly title: string,
  ) {
    super(title);
    this.name = 'MerchProblem';
  }
}

export interface MerchOrderRecord {
  orderId: string;
  promoterId: string;
  eventId: string | null;
  status: MerchOrderStatus;
  /** 결제 접수 때 고정한 결제사. 접수 전에는 null */
  pg: MerchPg | null;
  pgStore: MerchPgStore;
  shippingFee: number;
  purchaseConfirmedAt: Date | null;
  escrow?: boolean;
  escrowCheckedAt?: Date | null;
  orderedAt: Date;
}

export interface MerchOrderItemRecord {
  itemId: string;
  orderId: string;
  promoterId: string;
  eventId: string | null;
  productId: string;
  productName: string;
  quantity: number;
  unitAmount: number;
  commissionRateBp: number;
  status: MerchItemStatus;
  fulfillment: MerchFulfillment;
  seatLabel: string | null;
  shippedAt: Date | null;
  deliveredAt: Date | null;
  pickedUpAt: Date | null;
  returnRequestedAt: Date | null;
  returnResolvedAt: Date | null;
  refundedAmount: number;
  eventEndsAt: Date | null;
  ticketLinked: boolean;
  /** 티켓 연동 부가 상품만. 그 이용권을 단 티켓(ADR-0301 결정 2) */
  linkedTicketId?: string | null;
  /** 취소 사유(I2). 지금은 UNCLAIMED(미수령 자동 취소)만 쓴다(ADR-0301 결정 5) */
  cancelReason?: string | null;
  /** 주문 때 고른 옵션과 상품 이름·유형·스키마 판(ADR-0101 결정 7) */
  optionSnapshot?: Record<string, unknown> | null;
  /** 들어간 상품 정산서. payment-svc가 알려 준 표시다(ADR-0538 결정 2) */
  statementId?: string | null;
}

/** 정산서에 실릴 주문 항목 한 줄(payment-svc가 계산한다, settlement §4.5 'shop에서 넘겨받는 값'). */
export interface ProductSettlementItem {
  itemId: string;
  orderId: string;
  promoterId: string;
  eventId: string | null;
  pg: MerchPg;
  pgStore: MerchPgStore;
  productId: string;
  productName: string;
  quantity: number;
  /** 결제 금액(수량 포함) + 구매자가 낸 처음 배송비 */
  grossAmount: number;
  /** 끝난 환급 가운데 이 항목의 몫(배송비 몫은 shipping.refunded) */
  refundedAmount: number;
  commissionRateBp: number;
  /** KST 날짜(YYYY-MM-DD) */
  basisDate: string;
  returnStatus: MerchItemStatus;
  /** 티켓 연동 부가 상품이면 연결 회차 종료일 */
  eventEndsAt: string | null;
  /**
   * 처음 배송비. orderFee는 주문의 배송비(한 주문의 모든 줄이 같다), included는 그 가운데 이 줄의 grossAmount에 넣은 몫이다.
   * refunded는 그 주문에서 이미 돌려준 배송비다(한 주문의 모든 줄이 같다).
   * 정산서 전체에서 한 번만 싣는 일은 정산서를 가진 payment-svc가 정한다(ADR-0525 결정 4)
   */
  shipping: { orderFee: number; included: number; refunded: number };
}

/**
 * 결제사 취소까지 끝난 환급 한 건(merch_refund CANCELLED). 금액은 반품 배송비를 빼기 전 값이다:
 * 뺀 배송비는 판매자에게 따로 주므로, 실제로 돌려준 돈으로 세면 판매자가 같은 돈을 두 번 받는다(ADR-0539 결정 4)
 */
export interface SettledRefund {
  refundId: string;
  orderId: string;
  itemIds: readonly string[];
  amount: number;
  refundedAt: Date;
}

/** 한 주문의 끝난 환급을 항목과 처음 배송비로 나눈 누적 금액 */
export interface RefundAllocation {
  byItem: ReadonlyMap<string, number>;
  shipping: number;
}

/** 계산 뒤 환급 미수금의 원천: 끝난 환급이 있는 주문의 지금까지의 환급(ADR-0538 결정 4) */
export interface RefundedOrder {
  orderId: string;
  shippingRefunded: number;
  items: { itemId: string; commissionRateBp: number; refundedAmount: number }[];
}

/** 판매자에게 줄 반품 배송비 한 줄(ADR-0539). 환급마다 하나다 */
export interface SettlementReturnFee {
  refundId: string;
  promoterId: string;
  pg: MerchPg;
  pgStore: MerchPgStore;
  amount: number;
}

export interface RefundedOrderPage {
  refunds: { refundId: string; orderId: string; refundedAt: Date }[];
  orders: RefundedOrder[];
}

/** 결제됐고 취소·환급·반품 처리 중이 아닌 주문 항목 하나와 그 금액(수량 포함, 환급을 뺀 값, 배송비 없이). */
export interface UnsettledCandidate {
  itemId: string;
  amount: number;
}

/** 정산 대기 금액의 원천: 한 주문의 남은 항목과 배송비. 이미 정산서에 든 것은 payment-svc가 뺀다(ADR-0525 결정 1) */
export interface UnsettledOrder {
  orderId: string;
  shippingFee: number;
  items: UnsettledCandidate[];
}

export interface AttendeeRecord {
  orderId: string;
  eventId: string;
  buyerName: string;
  buyerPhone: string;
  seatLabel: string | null;
  quantity: number;
  /** 티켓 원천이면 좌석 등급까지. 굿즈 원천은 없을 수 있다 */
  seats?: { seatLabel: string; tier: string }[];
}

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export const kstDateOnly = (d: Date): string => new Date(d.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);

/** KST 날짜의 00:00 UTC(내부 비교용) */
export function kstDayStart(date: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new MerchProblem('invalid-query', 400, '날짜가 YYYY-MM-DD 꼴이 아닙니다');
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - KST_OFFSET_MS);
}

/** KST 날짜에 일수를 더한다(달력일). */
export function addDays(date: string, days: number): string {
  const d = kstDayStart(date);
  return kstDateOnly(new Date(d.getTime() + days * 24 * 60 * 60 * 1000));
}

/** 결과가 나기 전에는(취소·환급은 끝까지) 정산하지 않는 항목 상태(settlement §4.5, ADR-0525 결정 2) */
export const UNSETTLEABLE_ITEM_STATUSES = ['CANCELLED', 'REFUNDED', 'RETURN_REQUESTED', 'RETURN_RECEIVED', 'DISPUTED'] as const satisfies readonly MerchItemStatus[];

const isSettleable = (item: Pick<MerchOrderItemRecord, 'status'>, order: Pick<MerchOrderRecord, 'status'>): boolean =>
  order.status === 'PAID' && !(UNSETTLEABLE_ITEM_STATUSES as readonly MerchItemStatus[]).includes(item.status);

const lineAmount = (item: Pick<MerchOrderItemRecord, 'unitAmount' | 'quantity'>): number => item.unitAmount * item.quantity;

/** total원을 남은 자리(room)에 비례해 나눈다. 버린 끝수는 앞에서부터 1원씩 준다. total은 자리의 합을 넘지 않아야 한다 */
function splitByRoom(total: number, rooms: readonly number[]): number[] {
  const sum = rooms.reduce((a, b) => a + b, 0);
  if (sum === 0) return rooms.map(() => 0);
  // 금액 × 금액은 안전한 정수를 넘을 수 있어 큰 정수로 곱한다
  const shares = rooms.map((room) => Number((BigInt(total) * BigInt(room)) / BigInt(sum)));
  let left = total - shares.reduce((a, b) => a + b, 0);
  for (let i = 0; left > 0; i = (i + 1) % rooms.length) {
    if (shares[i]! >= rooms[i]!) continue;
    shares[i]! += 1;
    left -= 1;
  }
  return shares;
}

/**
 * 한 주문의 끝난 환급을 항목과 처음 배송비에 나눈다(ADR-0538 결정 5). 환급은 끝난 차례대로 본다.
 * 환급액은 그 환급이 덮는 항목의 남은 금액을 먼저 채우고, 넘는 돈이 처음 배송비 환급이다.
 * 환급 기록이 없는 항목은 항목에 적힌 환급 금액을 쓴다. 판 금액과 배송비를 넘는 몫은 세지 않는다.
 */
export function allocateRefunds(
  order: Pick<MerchOrderRecord, 'shippingFee'>,
  items: readonly Pick<MerchOrderItemRecord, 'itemId' | 'unitAmount' | 'quantity' | 'refundedAmount'>[],
  refunds: readonly SettledRefund[],
): RefundAllocation {
  const byItem = new Map<string, number>();
  let shipping = 0;
  const inOrder = [...refunds].sort((a, b) => a.refundedAt.getTime() - b.refundedAt.getTime() || a.refundId.localeCompare(b.refundId));
  for (const refund of inOrder) {
    const covered = items.filter((i) => refund.itemIds.includes(i.itemId)).sort((a, b) => a.itemId.localeCompare(b.itemId));
    const rooms = covered.map((i) => lineAmount(i) - (byItem.get(i.itemId) ?? 0));
    const goods = Math.min(refund.amount, rooms.reduce((a, b) => a + b, 0));
    splitByRoom(goods, rooms).forEach((share, n) => byItem.set(covered[n]!.itemId, (byItem.get(covered[n]!.itemId) ?? 0) + share));
    shipping += Math.min(refund.amount - goods, order.shippingFee - shipping);
  }
  for (const i of items) if (!byItem.has(i.itemId)) byItem.set(i.itemId, Math.min(i.refundedAmount, lineAmount(i)));
  return { byItem, shipping };
}

/**
 * 그날이 지나야 정산서에 들어간다(settlement §4.5 표). 넣지 않을 항목은 null이다. 주문 상태는 PAID만 보고 취소·환급은 항목 상태로 거른다(ADR-0300 결정 9).
 * 반품 거절로 돌아온 항목은 거절 확정일이다. 표의 기준일이 더 늦으면 그날이다: 반품 기한과 에스크로 구매 확정을 앞지르지 않는다(ADR-0538 결정 3)
 */
export function settlementBasisDate(item: MerchOrderItemRecord, order: MerchOrderRecord): string | null {
  if (!isSettleable(item, order)) return null;
  const basis = basisByFulfillment(item, order);
  if (basis === null || item.returnResolvedAt === null) return basis;
  const denied = kstDateOnly(item.returnResolvedAt);
  return denied > basis ? denied : basis;
}

function basisByFulfillment(item: MerchOrderItemRecord, order: MerchOrderRecord): string | null {
  if (order.pg === null) return null;
  if (item.ticketLinked) {
    if (!item.eventEndsAt) return null;
    return addDays(kstDateOnly(item.eventEndsAt), 1);
  }
  if (item.fulfillment === 'PICKUP') {
    if (!item.pickedUpAt) return null;
    return addDays(kstDateOnly(item.pickedUpAt), 8);
  }
  if (order.purchaseConfirmedAt) return kstDateOnly(order.purchaseConfirmedAt);
  // 구매자가 예치를 고르지 않은 주문은 구매 확정이 없다. 받은 날로 센다(ADR-0632)
  if (awaitsPurchaseConfirmation(order)) return null;
  if (item.deliveredAt) return addDays(kstDateOnly(item.deliveredAt), 8);
  if (item.shippedAt) return addDays(kstDateOnly(item.shippedAt), 15);
  return null;
}

export function productSettlementItem(item: MerchOrderItemRecord, order: MerchOrderRecord, includeShipping = false, refunded: RefundAllocation = allocateRefunds(order, [item], [])): ProductSettlementItem | null {
  const basisDate = settlementBasisDate(item, order);
  if (!basisDate) return null;
  const includedShipping = includeShipping ? order.shippingFee : 0;
  return {
    itemId: item.itemId,
    orderId: item.orderId,
    promoterId: item.promoterId,
    eventId: item.eventId,
    pg: order.pg!,
    pgStore: order.pgStore,
    productId: item.productId,
    productName: item.productName,
    quantity: item.quantity,
    grossAmount: lineAmount(item) + includedShipping,
    refundedAmount: refunded.byItem.get(item.itemId) ?? 0,
    commissionRateBp: item.commissionRateBp,
    basisDate,
    returnStatus: item.status,
    eventEndsAt: item.eventEndsAt?.toISOString() ?? null,
    shipping: { orderFee: order.shippingFee, included: includedShipping, refunded: refunded.shipping },
  };
}

/** 한 판매자의 주문 항목을 정산 대기 금액의 원천으로 묶는다. 기준일은 보지 않는다(기준일이 없거나 지났어도 정산서에 들지 않았으면 대기다). */
export function unsettledOrders(
  orders: Iterable<{
    items: readonly (Pick<MerchOrderItemRecord, 'itemId' | 'orderId' | 'status' | 'unitAmount' | 'quantity' | 'refundedAmount'> & Pick<MerchOrderItemRecord, 'statementId'>)[];
    order: Pick<MerchOrderRecord, 'orderId' | 'status' | 'shippingFee'>;
    refunds: readonly SettledRefund[];
  }>,
): UnsettledOrder[] {
  const out: UnsettledOrder[] = [];
  for (const { items, order, refunds } of orders) {
    const remaining = items.filter((i) => isUnsettled(i) && isSettleable(i, order));
    if (remaining.length === 0) continue;
    const refunded = allocateRefunds(order, items, refunds);
    out.push({
      orderId: order.orderId,
      shippingFee: order.shippingFee - refunded.shipping,
      items: remaining.map((i) => ({ itemId: i.itemId, amount: lineAmount(i) - (refunded.byItem.get(i.itemId) ?? 0) })),
    });
  }
  return out;
}

/** 아직 어떤 정산서에 들었다고 표시되지 않은 항목. 표시가 늦을 수 있어 받는 쪽이 정산서와 한 번 더 견준다(ADR-0538 결정 2) */
export const isUnsettled = (item: Pick<MerchOrderItemRecord, 'statementId'>): boolean => (item.statementId ?? null) === null;

/** 환급이 있는 한 주문의 지금까지의 환급(계산 뒤 환급 미수금의 원천) */
export function refundedOrder(order: MerchOrderRecord, items: readonly MerchOrderItemRecord[], refunds: readonly SettledRefund[]): RefundedOrder {
  const refunded = allocateRefunds(order, items, refunds);
  return {
    orderId: order.orderId,
    shippingRefunded: refunded.shipping,
    items: items.map((i) => ({ itemId: i.itemId, commissionRateBp: i.commissionRateBp, refundedAmount: refunded.byItem.get(i.itemId) ?? 0 })),
  };
}

/** 한 주문의 정산 항목. 배송비는 주문에 한 번만 더한다(정산 대상이 된 첫 품목에 붙인다). */
export function productSettlementItems(items: readonly MerchOrderItemRecord[], order: MerchOrderRecord, refunded: RefundAllocation = allocateRefunds(order, items, [])): ProductSettlementItem[] {
  let shipping = order.shippingFee > 0;
  const out: ProductSettlementItem[] = [];
  for (const item of items) {
    const row = productSettlementItem(item, order, shipping, refunded);
    if (!row) continue;
    out.push(row);
    shipping = false;
  }
  return out;
}

/** 이름 가운데 글자, 휴대폰 가운데 네 자리를 가린다(SCR-027, 두 글자 이름은 끝 글자). */
export function maskName(name: string): string {
  const chars = [...name.trim()];
  if (chars.length === 0) return '';
  if (chars.length === 1) return chars[0]!;
  if (chars.length === 2) return `${chars[0]}*`;
  return `${chars[0]}${'*'.repeat(chars.length - 2)}${chars[chars.length - 1]}`;
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7) return phone;
  return `${digits.slice(0, 3)}-****-${digits.slice(-4)}`;
}
