// 주문 내역의 순수 규칙(openapi GET /v1/orders·GET /v1/orders/{orderId}, docs/design/d5 §5.29, docs/frontend.md §5.29, F-07-2).
// 목록은 계정의 티켓 주문을 최신순 커서로 주고, 결제를 접수하지 않아 만료된 EXPIRED만 뺀다.
// 표시 번호·커서·등급 묶기는 저장소와 무관한 계산이라 여기서 시험한다. 어댑터는 읽기만 한다.
import type { OrderStatus } from './order.js';

/** 한 번에 받을 건수의 기본값(다른 목록과 같은 20)과 상한(openapi Limit 파라미터 최대 100) */
export const HISTORY_LIMIT_DEFAULT = 20;
export const HISTORY_LIMIT_MAX = 100;

/**
 * 주문 ID의 정확한 모양(소문자 UUID 8-4-4-4-12). 커서의 주문 ID를 이 모양으로만 받는다(IR-03).
 * 하이픈 36자·대문자·짧은 값을 SQL ::uuid 캐스트까지 보내면 500이 되므로 여기서 400으로 끊는다.
 */
export const ORDER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 발권 지연 판정(ADR-0106, payment-status의 같은 값) */
export const HISTORY_ISSUE_DELAYED_MS = 60_000;

/** 주문 항목 한 줄(order_item). 좌석 이름·등급 이름은 주문 때 저장하지 않는다 */
export interface OrderHistoryItemRow {
  readonly lineNo: number;
  readonly seatId: string;
  readonly tierId: string;
  readonly unitPrice: number;
  readonly ticketId: string | null;
}

/** 취소·환급 이력 한 줄(order_cancellation). 계좌 원문은 싣지 않는다 */
export interface OrderHistoryCancellationRow {
  readonly cancellationId: string;
  readonly ticketId: string | null;
  readonly requestedAt: Date;
  readonly deductionAmount: number;
  readonly refundAmount: number;
  readonly refundDueAt: Date | null;
  readonly status: 'REQUESTED' | 'REFUND_PENDING' | 'REFUNDED' | 'VOIDED';
  readonly refundAccountRequired: boolean;
}

/** 배상 건의 화면 값(openapi Compensation). 계좌는 끝 4자리만 있다 */
export interface OrderHistoryCompensation {
  readonly compensationId: string;
  readonly orderId: string;
  readonly amount: number;
  readonly status: 'ACCOUNT_PENDING' | 'REQUESTED' | 'PAID' | 'FAILED';
  readonly accountLast4?: string;
}

/** 저장소가 주는 주문 하나(읽기 전용) */
export interface OrderHistoryOrder {
  readonly orderId: string;
  /** 저장한 예매번호(purchase_order.booking_no). 알림·고객 문의와 같은 값이다(ADR-0388). 번호를 만들기 전의 옛 주문은 null */
  readonly bookingNo: string | null;
  readonly accountId: string;
  readonly eventId: string;
  readonly status: OrderStatus;
  readonly amount: number;
  readonly createdAt: Date;
  readonly failureReason: string | null;
  readonly items: readonly OrderHistoryItemRow[];
  readonly cancellations: readonly OrderHistoryCancellationRow[];
}

/** 상세에만 있는 값을 더한 주문 */
export interface OrderHistoryOrderDetail extends OrderHistoryOrder {
  /** 배상 건(회차 취소 확정이 만든다). 없으면 null */
  readonly compensation: OrderHistoryCompensation | null;
}

/** 판매 설정에서 오는 표시 값. 없으면 공연명·회차 시작·등급 이름 없이 답한다 */
export interface OrderHistoryContext {
  readonly title?: string;
  readonly startsAtMs?: number;
  readonly entryOpensAtMs?: number;
  readonly tierNames?: Readonly<Record<string, string>>;
}

export interface OrderHistorySummary {
  orderId: string;
  bookingNumber: string;
  eventId: string;
  eventTitle?: string;
  eventStartsAt?: string;
  tiers?: { tierName: string; quantity: number }[];
  amount: number;
  status: OrderStatus;
  issueDelayed: boolean;
  failureReason: string | null;
  refundPending: boolean;
  virtualAccount: null;
  createdAt: string;
}

/** 좌석맵 판에서 읽은 좌석의 표시 값 */
export interface OrderSeatLabel {
  label?: string;
  tierName?: string;
  gateZone?: string;
  /** 시야 제한 좌석에만 있다(ADR-0720) */
  restrictedView?: boolean;
}

export interface OrderHistoryDetail extends OrderHistorySummary {
  entryOpensAt: string | null;
  seats: { seatLabel: string; tierName: string; unitPrice: number; gateZone: string | null; ticketId: string | null; restrictedView?: boolean }[];
  cancellations: {
    cancellationId: string;
    ticketId: string | null;
    requestedAt: string;
    deductionAmount: number;
    refundAmount: number;
    refundDueAt: string | null;
    status: 'REQUESTED' | 'REFUND_PENDING' | 'REFUNDED' | 'VOIDED';
    refundAccountRequired: boolean;
  }[];
  compensation: OrderHistoryCompensation | null;
}

export interface OrderHistoryPage {
  items: OrderHistorySummary[];
  nextCursor: string | null;
}

export interface OrderHistorySummaryOptions {
  /** 이 응답을 만드는 지금(발권 지연 판정) */
  readonly nowMs: number;
  /** 회차 판매 설정에서 온 표시 값. 없으면 칸을 싣지 않는다 */
  readonly contextOf?: (eventId: string) => OrderHistoryContext | undefined;
  /** 좌석 ID와 같은 차례의 좌석 이름·등급 이름(상세만) */
  readonly seatLabels?: readonly (OrderSeatLabel | undefined)[];
}

/** 키셋 커서: createdAt + 주문 ID. 불투명 글자(base64url)로만 나간다 */
export function encodeOrderHistoryCursor(createdAt: Date, orderId: string): string {
  return Buffer.from(`${createdAt.toISOString()}|${orderId}`, 'utf8').toString('base64url');
}

/** 커서를 푼다. 모양이 틀리면 undefined(받는 층이 400 invalid-query) */
export function decodeOrderHistoryCursor(cursor: string): { createdAt: Date; orderId: string } | undefined {
  let text: string;
  try {
    text = Buffer.from(cursor, 'base64url').toString('utf8');
  } catch {
    return undefined;
  }
  const sep = text.indexOf('|');
  if (sep <= 0 || sep === text.length - 1) return undefined;
  const iso = text.slice(0, sep);
  const orderId = text.slice(sep + 1);
  const createdAt = new Date(iso);
  if (Number.isNaN(createdAt.getTime()) || createdAt.toISOString() !== iso) return undefined;
  if (!ORDER_ID_PATTERN.test(orderId)) return undefined;
  return { createdAt, orderId };
}

/** 목록에 넣는 주문인가. 결제를 접수하지 않아 만료된 EXPIRED만 뺀다(openapi GET /v1/orders 설명, ADR-0107) */
export function historyVisible(status: OrderStatus): boolean {
  return status !== 'EXPIRED';
}

/** 등급별 매수. 등급 이름이 없으면 등급 ID를 쓰고, 정본의 20개 상한에서 자른다(openapi tiers maxItems 20) */
export function tiersOf(items: readonly OrderHistoryItemRow[], tierNames?: Readonly<Record<string, string>>): { tierName: string; quantity: number }[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const name = tierNames?.[item.tierId] ?? item.tierId;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()].slice(0, 20).map(([tierName, quantity]) => ({ tierName, quantity }));
}

/** 결제 완료·티켓 발급 중(APPROVED가 60초 넘게 발권되지 않음, ADR-0106) */
export function historyIssueDelayed(status: OrderStatus, createdAtMs: number, nowMs: number): boolean {
  return status === 'APPROVED' && nowMs - createdAtMs >= HISTORY_ISSUE_DELAYED_MS;
}

/** 목록·상세가 함께 쓰는 요약. 취소 이력이 환급 대기면 <환급 보류>다 */
export function orderHistorySummaryOf(order: OrderHistoryOrder, o: OrderHistorySummaryOptions): OrderHistorySummary {
  const ctx = o.contextOf?.(order.eventId);
  const tiers = tiersOf(order.items, ctx?.tierNames);
  const summary: OrderHistorySummary = {
    orderId: order.orderId,
    // 옛 주문은 번호가 없다. 지어낸 번호는 상담에서 찾을 수 없어 주문 ID를 보인다(문의는 둘 다 받는다)
    bookingNumber: order.bookingNo ?? order.orderId,
    eventId: order.eventId,
    amount: order.amount,
    status: order.status,
    issueDelayed: historyIssueDelayed(order.status, order.createdAt.getTime(), o.nowMs),
    failureReason: order.failureReason,
    refundPending: order.cancellations.some((c) => c.status === 'REQUESTED' || c.status === 'REFUND_PENDING'),
    virtualAccount: null,
    createdAt: order.createdAt.toISOString(),
  };
  if (ctx?.title) summary.eventTitle = ctx.title;
  if (ctx?.startsAtMs !== undefined) summary.eventStartsAt = new Date(ctx.startsAtMs).toISOString();
  if (tiers.length > 0) summary.tiers = tiers;
  return summary;
}

/**
 * 상세(예매 확인서). 좌석 이름·등급 이름은 판에서 오면 붙이고, 없으면 저장 값(좌석 ID·등급 ID)으로 떨어진다.
 * placeName·payment·seller는 정본에 원천이 없어 이번 범위에서 싣지 않는다(계획 RV-01).
 */
export function orderHistoryDetailOf(order: OrderHistoryOrderDetail, o: OrderHistorySummaryOptions): OrderHistoryDetail {
  const ctx = o.contextOf?.(order.eventId);
  const seats = order.items.map((item, i) => {
    const label = o.seatLabels?.[i];
    return {
      seatLabel: label?.label ?? item.seatId,
      tierName: label?.tierName ?? ctx?.tierNames?.[item.tierId] ?? item.tierId,
      unitPrice: item.unitPrice,
      gateZone: label?.gateZone ?? null,
      ticketId: item.ticketId,
      ...(label?.restrictedView === true ? { restrictedView: true } : {}),
    };
  });
  return {
    ...orderHistorySummaryOf(order, o),
    entryOpensAt: ctx?.entryOpensAtMs === undefined ? null : new Date(ctx.entryOpensAtMs).toISOString(),
    seats,
    cancellations: order.cancellations.map((c) => ({
      cancellationId: c.cancellationId,
      ticketId: c.ticketId,
      requestedAt: c.requestedAt.toISOString(),
      deductionAmount: c.deductionAmount,
      refundAmount: c.refundAmount,
      refundDueAt: c.refundDueAt === null ? null : c.refundDueAt.toISOString(),
      status: c.status,
      refundAccountRequired: c.refundAccountRequired,
    })),
    compensation: order.compensation,
  };
}

/** 한 페이지로 자르고, 더 있으면 마지막 줄의 커서를 준다(어댑터는 limit+1개를 준다) */
export function orderHistoryPageOf(orders: readonly OrderHistoryOrder[], o: OrderHistorySummaryOptions & { limit: number }): OrderHistoryPage {
  const page = orders.slice(0, o.limit);
  const last = page.at(-1);
  return {
    items: page.map((order) => orderHistorySummaryOf(order, o)),
    nextCursor: orders.length > o.limit && last ? encodeOrderHistoryCursor(last.createdAt, last.orderId) : null,
  };
}
