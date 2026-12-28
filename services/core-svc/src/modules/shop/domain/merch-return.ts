// 반품 도착 확인 뒤의 환급·분쟁·지연(planning/03 §2.13 I11~I15, POL-016 §1.4, ADR-0539, ADR-0628). 규칙만 있고 저장소를 모른다.
import { cancelCompletesOrder, fullCancelAmount, type ReturnReason, type ShopOrderDetail, type ShopOrderItem } from './merch-order.js';
import { awaitsPurchaseConfirmation } from './merch-escrow.js';
import type { RefundRow } from './merch-ports.js';
import type { MerchItemStatus } from './merch.js';
import { kstDateOf, nextBusinessDay } from './business-day.js';

/** 반품을 요청하고 이만큼 지나도 도착 확인이 없으면 CS에 넘긴다 [가정](ADR-0073) */
export const RETURN_ARRIVAL_DELAY_MS = 7 * 24 * 60 * 60 * 1000;
/** 반품을 받은 날부터 이 영업일 안에 환급한다(전자상거래법 §18②) */
export const RETURN_REFUND_BUSINESS_DAYS = 3;
/** CS 건의 category. 문의에서 온 분쟁 건과 가른다 */
export const MERCH_RETURN_CASE = 'MERCH_RETURN';
/** 반품이 끝나거나 막힌 일을 팬에게 알리는 기간. 이보다 오래된 일은 새로 알리지 않는다 */
export const RETURN_NOTICE_WINDOW_MS = 24 * 60 * 60 * 1000;

type OrderOf = Pick<ShopOrderDetail, 'order' | 'items'>;
/** 이미 만든 반품 환급. 같은 항목을 두 번 환급하거나 반품 배송비를 두 번 빼지 않는 데 쓴다 */
export type PriorReturnRefund = Pick<RefundRow, 'itemIds' | 'returnFee'>;

/** 환급해도 되는 반품인가: 판매자가 도착을 확인했거나 CS가 인정했다 */
export const isReturnAccepted = (i: Pick<ShopOrderItem, 'status' | 'returnAcceptedAt'>): boolean => i.status === 'RETURN_RECEIVED' || (i.status === 'DISPUTED' && !!i.returnAcceptedAt);

export interface ReturnRefundPlan {
  readonly itemIds: string[];
  /** 돌려줄 돈(반품 배송비를 뺀 값) */
  readonly amount: number;
  readonly returnFee: number;
}

/**
 * 한 주문에서 지금 환급할 반품. 없으면 undefined다.
 * - 구매 확정 전 에스크로는 일부만 취소할 수 없어, 남은 항목이 모두 환급해도 될 때까지 기다린다.
 * - 주문의 남은 항목을 모두 돌려주면 처음 배송비도 돌려준다.
 * - 반품 배송비는 한 번에 요청한 반품(택배 한 상자)마다 한 번만 뺀다. 결제사는 0원을 취소하지 못해 1원은 남긴다.
 */
export function planReturnRefund(d: OrderOf, prior: readonly PriorReturnRefund[]): ReturnRefundPlan | undefined {
  const refunded = new Set(prior.flatMap((r) => r.itemIds));
  const selected = d.items.filter((i) => isReturnAccepted(i) && !refunded.has(i.itemId));
  if (d.order.status !== 'PAID' || selected.length === 0) return undefined;
  const full = cancelCompletesOrder(d, selected);
  if (awaitsPurchaseConfirmation(d.order) && !full) return undefined;
  const goods = selected.reduce((sum, i) => sum + i.quantity * i.unitAmount, 0);
  const gross = full ? fullCancelAmount(d, goods) : goods;
  if (gross <= 0) return undefined;

  const parcelOf = (i: Pick<ShopOrderItem, 'returnRequestedAt'>): number => i.returnRequestedAt?.getTime() ?? 0;
  const charged = new Set(d.items.filter((i) => prior.some((r) => (r.returnFee ?? 0) > 0 && r.itemIds.includes(i.itemId))).map(parcelOf));
  const feeByParcel = new Map(selected.filter((i) => !charged.has(parcelOf(i))).map((i) => [parcelOf(i), i.returnFee ?? 0]));
  const fee = [...feeByParcel.values()].reduce((sum, f) => sum + f, 0);
  const returnFee = Math.min(fee, gross - 1);
  return { itemIds: selected.map((i) => i.itemId), amount: gross - returnFee, returnFee };
}

/** 반품을 요청할 때 정하는 반품 배송비. 단순 변심만 내고, 여러 상품이면 가장 큰 값 하나다(주문 상세가 보이는 값과 같다) */
export const returnFeeOf = (reason: ReturnReason, fees: readonly (number | null | undefined)[]): number => (reason === 'CHANGE_OF_MIND' ? Math.max(0, ...fees.map((f) => f ?? 0)) : 0);

/**
 * 받은 날부터 3영업일을 넘겨 환급했을 수 있는가. 공휴일을 몰라 주말만 빼므로 실제보다 넓게 잡는다.
 * 늦은 날 수와 지연배상금은 공휴일 달력이 있는 ops-svc가 CS 건에서 계산한다(ADR-0630)
 */
export function mayBeLateRefund(receivedAtMs: number, refundedAtMs: number): boolean {
  let due = kstDateOf(receivedAtMs);
  for (let i = 0; i < RETURN_REFUND_BUSINESS_DAYS; i++) due = nextBusinessDay(due);
  return kstDateOf(refundedAtMs) > due;
}

/** 판매자 거절(I13)로 적는 값. 근거 글은 CS만 본다 */
export interface ReturnRejection {
  readonly reasonCode: string;
  readonly evidence: string;
}

export function rejectionOf(stored: string | null | undefined): ReturnRejection | null {
  if (!stored) return null;
  try {
    const v = JSON.parse(stored) as Partial<Record<'reasonCode' | 'evidence', unknown>>;
    return typeof v.reasonCode === 'string' ? { reasonCode: v.reasonCode, evidence: typeof v.evidence === 'string' ? v.evidence : '' } : null;
  } catch {
    return null;
  }
}

/** CS가 판단할 반품 한 건 */
export interface MerchReturnFact {
  readonly itemId: string;
  readonly orderId: string;
  readonly orderNumber: string;
  readonly productName: string;
  readonly quantity: number;
  /** 수량 × 주문 때 단가 */
  readonly goodsAmount: number;
  readonly returnFee: number;
  readonly status: MerchItemStatus;
  readonly reason: string;
  readonly requestedAtMs: number;
  /** 판매자가 받은 때(CS가 인정해 받은 것으로 본 때 포함) */
  readonly receivedAtMs: number | null;
  /** 끝난 환급. 계좌를 다시 받은 환급이면 waitedForAccount가 참이다 */
  readonly refund: { readonly amount: number; readonly refundedAtMs: number; readonly waitedForAccount: boolean } | null;
  readonly rejection: ReturnRejection | null;
  /** 부가 상품은 판매자가 도착을 확인하지 않고 CS가 판단한다 */
  readonly ticketLinked: boolean;
  /** 지금 고를 수 있는 판단 */
  readonly decisions: readonly ReturnDecision[];
}

export type ReturnDecision = 'ACCEPT' | 'DENY';

/** CS가 지금 할 수 있는 판단. 판매자가 거절한 반품과 부가 상품은 둘 다, 도착 확인이 늦은 반품은 인정만 된다 */
export function decisionsFor(i: Pick<ShopOrderItem, 'status' | 'ticketLinked' | 'returnAcceptedAt'>): readonly ReturnDecision[] {
  if (i.returnAcceptedAt) return [];
  if (i.status === 'DISPUTED') return ['ACCEPT', 'DENY'];
  if (i.status === 'RETURN_REQUESTED') return i.ticketLinked ? ['ACCEPT', 'DENY'] : ['ACCEPT'];
  return [];
}

/** 인정하면 가는 상태. 분쟁은 환급이 끝날 때까지 분쟁에 머문다 */
export const statusAfterAccept = (from: MerchItemStatus): MerchItemStatus => (from === 'DISPUTED' ? 'DISPUTED' : 'RETURN_RECEIVED');

/** 거절이 확정되면 돌아가는 상태. 받은 방법에 맞는 '받음'이고, 부가 상품은 다시 쓸 수 있는 상태다 */
export const statusAfterDeny = (i: Pick<ShopOrderItem, 'fulfillment'>): MerchItemStatus => (i.fulfillment === 'PICKUP' ? 'PICKED_UP' : i.fulfillment === 'WALLET' ? 'READY' : 'DELIVERED');

/** 팬에게 알리는 반품 소식 */
export type ReturnUpdateResult = 'REJECTED' | 'DENIED' | 'REFUNDED' | 'ACCOUNT_REQUIRED';
export interface ReturnUpdate {
  /** 같은 소식을 두 번 알리지 않는 열쇠(항목이나 환급 ID) */
  readonly targetId: string;
  readonly orderId: string;
  readonly accountId: string;
  readonly result: ReturnUpdateResult;
}

export interface MerchReturnStore {
  /** 환급해도 되는데 아직 환급을 만들지 않은 반품이 있는 주문 */
  ordersToRefund(limit: number): Promise<string[]>;
  /** 주문을 잠그고 planReturnRefund대로 환급 한 건을 만든다. 만들 것이 없으면 false */
  openRefund(orderId: string, refundId: string, nowMs: number): Promise<boolean>;
  /** CS에 넘길 반품에 '반품 처리 지연' 건을 연다(부가 상품은 바로, 그 밖은 요청 뒤 RETURN_ARRIVAL_DELAY_MS). 연 수 */
  openDelayCases(nowMs: number, limit: number): Promise<number>;
  /** 끝난 반품 환급을 한 번씩 보고, 기한을 넘겼을 수 있는 것에 '배상 대기' 건을 연다. 연 수 */
  openLateRefundCases(nowMs: number, limit: number): Promise<number>;
  find(itemId: string): Promise<MerchReturnFact | undefined>;
  /** 같은 판단을 다시 받으면 'OK', 그 판단을 할 수 없는 상태면 'CONFLICT' */
  decide(i: { itemId: string; decision: ReturnDecision; nowMs: number }): Promise<'OK' | 'NOT_FOUND' | 'CONFLICT'>;
  /** 그 주문의 환급 전부(계좌를 다시 받아 대신한 옛 행은 뺀다). 만든 차례 */
  refundsOf(orderId: string): Promise<RefundRow[]>;
  /** sinceMs 뒤에 생긴 소식 */
  updatesSince(sinceMs: number, limit: number): Promise<ReturnUpdate[]>;
}

export const MERCH_RETURN_STORE = Symbol.for('peaket.shop.merch-return-store');
