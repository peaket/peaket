// 매표소 판매의 상태와 규칙(ADR-0648, docs/features/box-office.md §2·§5·§6.4). DB·네트워크를 모르는 순수 값과 함수다.
import type { RefundFeeBand } from '@peaket/validation/refund-fee';

/** 매표소를 열 수 있는 가장 이른 때: 입장 시작 3시간 전 [가정](현장 스태프 권한이 살아나는 시각과 같다, POL-031) */
export const OPEN_BEFORE_ENTRY_MS = 3 * 60 * 60_000;
/** 좌석을 고르고 결제를 시작하기까지 잡아 두는 시간 5분 [가정] */
export const WALKUP_HOLD_MS = 5 * 60_000;
/** 한 번에 살 수 있는 좌석 수의 상한 4장 [가정]. 회차의 1인 한도가 더 작으면 그 값이다 */
export const WALKUP_MAX_SEATS = 4;
/** 매표 담당이 본인 실수를 스스로 취소할 수 있는 시간 10분 [가정] */
export const SELLER_CANCEL_MS = 10 * 60_000;

/** 거절된 환불을 다시 보낼 수 있는 마지막 시도 번호 [가정]. 결제 원장의 상한과 같다(docs/features/payment.md §4.1) */
export const REFUND_MAX_ATTEMPT = 3;

export type WalkupSaleStatus = 'HELD' | 'COLLECTING' | 'SOLD' | 'RELEASED' | 'CANCELED';
export type WalkupCancelReason = 'MISTAKE' | 'CUSTOMER' | 'EVENT_CANCELLED' | 'EVENT_POSTPONED';
export type WalkupRefundStatus = 'PENDING' | 'DONE' | 'FAILED';
export type WindowStatus = 'READY' | 'OPEN' | 'CLOSED';
export type BoxOfficeStatus = 'DISABLED' | WindowStatus;
export type OpenBlocker = 'ONLINE_SALE_OPEN' | 'TOO_EARLY' | 'FAN_HOLDS_LEFT' | 'ORDERS_IN_PROGRESS' | 'SALE_STOPPED' | 'EVENT_STARTED' | 'PAYMENT_UNAVAILABLE';

/** 판매에 고정한 좌석. 팔고 나서 좌석맵이 바뀌어도 이 값을 쓴다 */
export interface WalkupSeat {
  readonly seatId: string;
  readonly index: number;
  readonly sectionId: string;
  readonly sectionIndex: number;
  readonly seatOffset: number;
  readonly tierId: string;
  readonly label: string;
  readonly tierName: string;
  readonly gateZone: string;
  /** 원 */
  readonly price: number;
  /** 시야 제한 좌석이면 참. 판매 기록에는 적지 않고 좌석맵에서 읽는다(ADR-0720) */
  readonly restrictedView?: boolean;
  readonly ticketId?: string;
}

export interface WalkupSale {
  readonly saleId: string;
  readonly eventId: string;
  /** 판 담당자. 회차가 끝나고 1년이 지나 비웠으면 없다(ADR-0719 결정 6) */
  readonly sellerAccountId?: string;
  readonly deviceId: string;
  readonly status: WalkupSaleStatus;
  readonly seats: readonly WalkupSeat[];
  readonly amount: number;
  /** 팔 때 적용되던 판매자의 취소 공제율 구간(ADR-0695). 없으면 기본 공제표다 */
  readonly refundFees?: readonly RefundFeeBand[] | undefined;
  readonly createdAtMs: number;
  readonly holdExpiresAtMs: number;
  /** 결제를 시작한 시각 */
  readonly collectingAtMs?: number;
  readonly stopRequestedAtMs?: number;
  /** 단말기가 마지막으로 카드를 거절한 시각. 거절은 판매를 끝내지 않는다(다른 카드를 댈 수 있다) */
  readonly cardDeclinedAtMs?: number;
  readonly soldAtMs?: number;
  readonly printedAtMs?: number;
  /** 발권 세대. 다시 뽑을 때마다 1 오른다 */
  readonly issueGeneration: number;
  /** 실행기가 이 판매를 살핀 횟수(간격 계산) */
  readonly checkAttempts: number;
  readonly cancellation?: {
    readonly cancellationId: string;
    readonly reason: WalkupCancelReason;
    readonly refundAmount: number;
    readonly refundStatus: WalkupRefundStatus;
    /** 결제사에 보내는 시도 번호. 거절된 환불을 운영자가 다시 보내면 1 오른다(ADR-0690) */
    readonly refundAttempt: number;
    readonly canceledAtMs: number;
  };
}

/** 열기 확인에 쓰는 값(docs/features/box-office.md §2.1) */
export interface OpenCheck {
  readonly nowMs: number;
  readonly saleEndsAtMs: number;
  readonly entryOpensAtMs: number;
  readonly eventStartsAtMs: number;
  readonly fanHolds: number;
  /** CREATED·AUTHENTICATED·ACCEPTED·RESERVED 주문 수. 홀드가 끝나도 결제창이 열려 있으면 그 주문이 빈 좌석을 잡을 수 있다(POL-012) */
  readonly ordersInProgress: number;
  /** 판매 일시정지·판매 중지·회차 취소 */
  readonly saleStopped: boolean;
  readonly paymentAvailable: boolean;
}

/** 매표소를 열지 못하는 까닭 모두. 비어 있으면 열 수 있다 */
export function openBlockers(c: OpenCheck): OpenBlocker[] {
  const blockers: OpenBlocker[] = [];
  if (c.nowMs < c.saleEndsAtMs) blockers.push('ONLINE_SALE_OPEN');
  if (c.nowMs < c.entryOpensAtMs - OPEN_BEFORE_ENTRY_MS) blockers.push('TOO_EARLY');
  if (c.nowMs >= c.eventStartsAtMs) blockers.push('EVENT_STARTED');
  if (c.fanHolds > 0) blockers.push('FAN_HOLDS_LEFT');
  if (c.ordersInProgress > 0) blockers.push('ORDERS_IN_PROGRESS');
  if (c.saleStopped) blockers.push('SALE_STOPPED');
  if (!c.paymentAvailable) blockers.push('PAYMENT_UNAVAILABLE');
  return blockers;
}

/** 한 번에 살 수 있는 좌석 수 */
export const maxSeatsOf = (perAccountLimit: number): number => Math.min(perAccountLimit, WALKUP_MAX_SEATS);

/** 스태프 토큰에서 온, 요청한 사람 */
export interface WalkupActor {
  readonly accountId: string;
  readonly role: 'gate_lead' | 'box_office';
  readonly eventId: string;
  readonly deviceId: string;
}

/** 담당자는 본인 판매만, 책임자는 그 회차의 판매를 본다. 아니면 없는 판매와 같게 답한다 */
export function canSee(sale: Pick<WalkupSale, 'eventId' | 'sellerAccountId'>, actor: WalkupActor): boolean {
  return sale.eventId === actor.eventId && (actor.role === 'gate_lead' || sale.sellerAccountId === actor.accountId);
}

/**
 * 지금 이 사람이 이 까닭으로 취소할 수 있는가(시각·역할만 본다. 입장 기록은 티켓 서비스가 표를 무효로 할 때 본다).
 * 매표 담당은 본인이 판 지 10분 안의 실수만, 책임자는 공연 시작 전까지다. 표가 아직 나오지 않은 판매는 취소하지 않는다(늦은 발권이 취소 뒤에 유효한 표를 만든다)
 */
export function canCancel(sale: WalkupSale, actor: WalkupActor, reason: 'MISTAKE' | 'CUSTOMER', nowMs: number, eventStartsAtMs: number): boolean {
  if (sale.status !== 'SOLD' || sale.soldAtMs === undefined || !ticketsReady(sale)) return false;
  if (actor.role === 'gate_lead') return nowMs < eventStartsAtMs;
  return reason === 'MISTAKE' && sale.sellerAccountId === actor.accountId && nowMs - sale.soldAtMs < SELLER_CANCEL_MS;
}

/** 취소한 좌석을 다시 팔아도 되는가. 표를 돌려받은 10분 안의 실수와 입장 시작 전의 취소만이다. 그 밖에는 이미 앉은 사람이 있을 수 있다 */
export function resalableAfterCancel(sale: Pick<WalkupSale, 'soldAtMs'>, reason: WalkupCancelReason, nowMs: number, entryOpensAtMs: number): boolean {
  if (reason === 'EVENT_CANCELLED') return false;
  if (nowMs < entryOpensAtMs) return true;
  return reason === 'MISTAKE' && sale.soldAtMs !== undefined && nowMs - sale.soldAtMs < SELLER_CANCEL_MS;
}

/** 그 회차에 확정된 가장 최근 연기. 환급 신청 기간은 온라인 표와 같다(ADR-0671·0691) */
export interface EventPostponement {
  readonly requestId: string;
  readonly confirmedAtMs: number;
  readonly postponedToMs: number;
  readonly refundWindowClosesAtMs: number;
}

/** 연기 때문에 전액을 돌려받을 수 있는가: 연기 전에 산 표이고 신청 기간 안이다. 바뀐 일시를 알고 산 표는 보통의 취소를 따른다 */
export function canRefundForPostponement(sale: Pick<WalkupSale, 'soldAtMs'>, postponement: EventPostponement | undefined, nowMs: number): boolean {
  return postponement !== undefined && sale.soldAtMs !== undefined && sale.soldAtMs < postponement.confirmedAtMs && nowMs < postponement.refundWindowClosesAtMs;
}

/** 좌석 ID → 돌려줄 금액(원). 좌석마다 두어야 웨어하우스가 등급으로 나눠 센다(ADR-0670) */
export type SeatRefunds = ReadonlyMap<string, number>;

/** 고객 사정으로 취소할 때 돌려줄 금액. postponed면 연기 전에 산 표라 전액이다 */
export interface CustomerRefundQuote {
  readonly amount: number;
  readonly postponed: boolean;
}

/** 좌석값을 모두 돌려준다(담당자의 실수, 회차 취소·연기) */
export const fullRefundOf = (sale: Pick<WalkupSale, 'seats'>): SeatRefunds => new Map(sale.seats.map((s) => [s.seatId, s.price]));

export const refundTotalOf = (refunds: SeatRefunds): number => [...refunds.values()].reduce((sum, amount) => sum + amount, 0);

export const ticketsReady = (sale: Pick<WalkupSale, 'seats'>): boolean => sale.seats.every((s) => s.ticketId !== undefined);

/** 결제를 기다리는 동안 다시 보는 간격: 첫 2분은 1초, 그 뒤 10분까지 5초, 그 뒤 30초 [가정] */
export function collectingCheckDelayMs(sinceCollectingMs: number): number {
  if (sinceCollectingMs < 2 * 60_000) return 1_000;
  return sinceCollectingMs < 10 * 60_000 ? 5_000 : 30_000;
}

/** 발권·환불을 다시 하는 간격: 1초에서 두 배로, 최대 1분 [가정] */
export const retryDelayMs = (attempts: number): number => Math.min(60_000, 1_000 * 2 ** Math.min(attempts, 6));
