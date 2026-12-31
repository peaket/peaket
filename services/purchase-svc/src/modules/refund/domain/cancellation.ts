// 예매 취소 Saga의 값·결과(docs/features/transfer-refund.md §3.1·§4·§5, docs/features/payment.md §4.1, POL-032·POL-038, BUILD_ORDER GAT-080).
import { createHash } from 'node:crypto';
import type { RefundFeeBand } from '@peaket/validation/refund-fee';

/** order_cancellation.reason. GAT-080은 팬 취소(USER)와 부정 예매 취소(FRAUD)를 먼저 구현한다 */
export const CANCELLATION_REASONS = [
  'USER',
  'EVENT_CANCELLED',
  'EVENT_POSTPONED',
  'ACCOUNT_WITHDRAWAL',
  'EXCEPTION',
  'MINOR_CONTRACT_CANCEL',
  'FRAUD',
] as const;
export type CancellationReason = (typeof CANCELLATION_REASONS)[number];

/** order_cancellation.status */
export const CANCELLATION_STATUSES = ['REQUESTED', 'REFUND_PENDING', 'REFUNDED', 'VOIDED'] as const;
export type CancellationStatus = (typeof CANCELLATION_STATUSES)[number];

/** 환불 계좌. 저장하지 않고 결제사 취소 요청에 바로 넘긴다(POL-014) */
export interface RefundAccount {
  readonly bankCode: string;
  readonly accountNumber: string;
  readonly holderName: string;
}

/** 같은 취소 ID의 재요청을 견적·티켓 취소 전에 알아보기 위한 기록 */
export interface CancellationRecord {
  readonly cancellationId: string;
  readonly orderId: string;
  readonly ticketId: string;
  readonly refundAmount: number;
  readonly state: CancellationStatus;
  readonly refundAttempts: number;
  /** 승인 업무 종류(F-06-3). 승인 환불이 아니면 없다 */
  readonly kind?: string;
  /**
   * 같은 취소 ID의 환급 시도 번호(BAT-425, ADR-0316). 0은 첫 시도이고 1~3 [가정]은 지연 환급 계좌를 다시 받은 시도다.
   * 결제사 멱등키는 시도 0이 `cancel-{id}`, 1 이상이 `cancel-{id}-a{n}`이다. 옛 행·대역은 비어 있을 수 있어 0으로 읽는다
   */
  readonly refundAttempt?: number;
  /** 계좌 대기 행(refund_account_required_at 있음, BUILD_ORDER GAT-090). 다시 누름은 payment를 부르지 않는다(BAT-420-rest 리뷰 반영 RV-03). 없으면 거짓 */
  readonly refundAccountRequired?: boolean;
  /** 마지막 계좌 다시 받기 요청의 Idempotency-Key(0031, BAT-425 RV-03). 계좌 원문이 아니다 */
  readonly refundAccountIdemKey?: string;
  /** 그 키의 첫 답(같은 키 재요청은 같은 202·422를 준다, BAT-425 RV-03). 계좌 원문이 아니다 */
  readonly refundAccountAnswer?: RefundAccountAnswer;
  /** 취소 상세 화면용(0039, F-07-15 I-03). 저장소가 order_cancellation에서 읽는다 */
  readonly deductionBp?: number;
  readonly deductionAmount?: number;
  readonly reason?: string;
  readonly createdAt?: Date;
}

/** 계좌 다시 받기의 저장한 답(202 REFUNDED·REFUND_PENDING, 422 REFUND_ACCOUNT_REQUIRED·REJECTED) */
export const REFUND_ACCOUNT_ANSWERS = ['REFUNDED', 'REFUND_PENDING', 'REFUND_ACCOUNT_REQUIRED', 'REJECTED'] as const;
export type RefundAccountAnswer = (typeof REFUND_ACCOUNT_ANSWERS)[number];

/** 같은 취소 ID의 지연 환급 계좌 다시 받기 시도 상한 [가정](ADR-0316 결정 1). 4 이상은 받지 않는다 */
export const REFUND_ACCOUNT_MAX_ATTEMPTS = 3;

/** 같은 취소 ID의 지연 환급 계좌 다시 받기 결과. 202 Cancellation의 status·refundAmount와 같은 값이다 */
export interface RequestRefundAccountResult {
  readonly cancellationId: string;
  readonly status: 'REFUNDED' | 'REFUND_PENDING';
  readonly refundAmount: number;
}

/** 계좌 대기(REFUND_PENDING·refund_account_required_at 있음)가 아니거나 이미 환급·진행 중·계좌가 필요 없는 결제다(409 cancellation-not-account-pending) */
export class RefundAccountNotPending extends Error {
  constructor(message = '환급 계좌를 기다리는 취소가 아닙니다') {
    super(message);
    this.name = 'RefundAccountNotPending';
  }
}

/** 없는 취소이거나 결제자 본인의 취소가 아니다(같은 404 not-found, 쓰기 0) */
export class RefundAccountNotFound extends Error {
  constructor(message = '취소를 찾을 수 없습니다') {
    super(message);
    this.name = 'RefundAccountNotFound';
  }
}

/** 시도 상한 3회 [가정]를 넘었다(409 cancellation-not-account-pending) */
export class RefundAccountAttemptsExceeded extends Error {
  constructor(message = '환급 계좌를 다시 받을 수 있는 횟수를 넘었습니다') {
    super(message);
    this.name = 'RefundAccountAttemptsExceeded';
  }
}

/** 결제사가 계좌를 다시 요구했다(422 refund-account-required, 계좌 대기 유지) */
export class RefundAccountRequiredAgain extends Error {
  constructor(message = '환불받을 계좌를 다시 입력해 주세요') {
    super(message);
    this.name = 'RefundAccountRequiredAgain';
  }
}

/** 결제사 업무 거절이다(422 refund-rejected, CS '환급 실패') */
export class RefundAccountRejected extends Error {
  constructor(message = '환급이 거절되었습니다') {
    super(message);
    this.name = 'RefundAccountRejected';
  }
}

/** 재인증 토큰이 없거나 맞지 않는다(403 reauth-required). 확인기·jti 저장소 장애는 ReauthUnavailable이다 */
export class ReauthRequired extends Error {
  constructor(message = '다시 인증해 주세요') {
    super(message);
    this.name = 'ReauthRequired';
  }
}

/** 취소가 보는 주문·티켓 한 장. ticket-svc가 소유한 보유자·양도 상태는 여기 없다(티켓 취소 포트가 본다) */
export interface CancellationOrderView {
  readonly orderId: string;
  readonly eventId: string;
  readonly ticketId: string;
  /** 그 티켓의 좌석 ID(취소표로 되돌린다) */
  readonly seatId: string;
  /** 주문을 결제한 계정. 취소는 이 사람만 할 수 있다 */
  readonly payerAccountId: string;
  /** 티켓 권면 금액(주문 항목 unit_price) */
  readonly ticketPrice: number;
  /** 주문을 만든 시각(예매 완료 시점, 24시간 계산의 시작) */
  readonly bookedAtMs: number;
  /** 주문에 적어 둔 판매자의 공제율 구간. 없으면 기본 공제표다(ADR-0695) */
  readonly refundFees?: readonly RefundFeeBand[] | undefined;
  /** 판매 종료 시각(공연 시작 24시간 전). 공연 시작은 이 값 + 24시간이다 */
  readonly saleEndsAtMs: number;
  /** 입장 시작 시각(있을 때) */
  readonly entryOpensAtMs?: number;
  /** 공연 시작 시각(승인 근거, F-06-3) */
  readonly eventStartsAtMs?: number;
  /** purchase_order.status */
  readonly orderStatus: string;
  /** 결제 승인 시각(F-06-3 승인 근거). 없으면 bookedAtMs를 쓴다 */
  readonly paidAtMs?: number;
  /** 남은 환급 가능 금액(부분 환불 반영, F-06-3) */
  readonly refundableAmount?: number;
  /** 입장 기록 여부(F-06-3) */
  readonly entryRecorded?: boolean;
  /** 발권 세대(무효화할 세대, purchase_order.payment_event_seq). 없으면 0(모든 세대) */
  readonly issueGeneration?: number;
  /** 주문 항목 줄 번호(order_item.line_no, 1부터). 티켓 없는 항목의 환급 행 열쇠를 만든다(ADR-0423 결정 2). 옛 대역은 비어 있을 수 있다 */
  readonly lineNo?: number;
}

/**
 * 티켓이 없는 주문 항목(닫힌 주문·결제 뒤 미발권)의 승인 환급 행 열쇠(ADR-0423 결정 2):
 * UUID 버전 8(SHA-256('order-item-refund:' + 주문 ID + ':' + 줄 번호)의 앞 16바이트, RFC 9562 §5.8).
 * order_cancellation.ticket_id에 쓰고, 남은 환급액과 같은 항목 중복 환급 막기가 티켓 ID 대신 이 값으로 항목을 맞춘다
 */
export function orderItemRefundKey(orderId: string, lineNo: number): string {
  return uuidV8Of(`order-item-refund:${orderId}:${lineNo}`);
}

/**
 * 승인 환불이 만드는 취소 행의 ID(ADR-0473 결정 5): UUID 버전 8(SHA-256('approval-refund:' + 승인 ID + ':' + 주문 ID [+ ':' + 항목 열쇠])의 앞 16바이트).
 * 항목 열쇠는 같은 주문의 둘째 행부터 넣는다. 첫 주문의 첫 행은 이 함수 대신 승인 ID를 그대로 쓴다.
 * 행을 적기 전에 멈춘 승인을 다시 실행해도 ticket-svc가 같은 취소로 알아보게 무작위로 뽑지 않는다
 */
export function approvalCancellationId(approvalId: string, orderId: string, itemKey?: string): string {
  return uuidV8Of(`approval-refund:${approvalId}:${orderId}${itemKey === undefined ? '' : `:${itemKey}`}`);
}

/** SHA-256(글)의 앞 16바이트로 만든 UUID 버전 8(RFC 9562 §5.8) */
function uuidV8Of(text: string): string {
  const b = Buffer.from(createHash('sha256').update(text).digest().subarray(0, 16));
  b[6] = (b[6]! & 0x0f) | 0x80;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** 주문 항목의 환급 행 열쇠: 티켓이 있으면 그 티켓 ID, 없으면 항목 열쇠. 줄 번호도 모르면 빈 글이다(옛 대역) */
export function refundKeyOf(o: Pick<CancellationOrderView, 'orderId' | 'ticketId' | 'lineNo'>): string {
  if (o.ticketId.length > 0) return o.ticketId;
  return o.lineNo === undefined ? '' : orderItemRefundKey(o.orderId, o.lineNo);
}

/** 티켓 취소 포트 결과(ticket.proto CancelTicketResult와 같은 뜻) */
export type TicketCancelOutcome = 'REFUND_NOW' | 'REFUND_AFTER_CLOSE' | 'NOT_PAYER_HOLDER' | 'TRANSFER_PENDING' | 'EVENT_STARTED' | 'ALREADY_CANCELLED';

/**
 * 티켓 취소 포트의 답(리뷰 B2, docs/features/payment.md §4.1 '앞 시도가 티켓 단계만 마친 팬 취소 잇기'). ALREADY_CANCELLED이고 ticket-svc가 첫 팬 취소 칸을 주면 객체다.
 * 문자열만 돌려주는 기존 어댑터·가짜는 그대로 맞는다
 */
export type TicketCancelAnswer =
  | TicketCancelOutcome
  | { readonly result: 'ALREADY_CANCELLED'; readonly firstCancellationId: string; readonly firstResult: 'REFUND_NOW' | 'REFUND_AFTER_CLOSE'; readonly firstCancelledAtMs: number };

/**
 * 결제사 취소 포트 결과(payment.proto CancelResult와 같은 뜻). REFUND_ACCOUNT_REQUIRED는 가상계좌 결제인데 환불 계좌가 없거나 결제사가 계좌를 거절했다는 뜻이다.
 * 돈은 나가지 않았고 부른 쪽은 그 취소를 계좌 대기로 둔다(재시도·자동 정지 셈 밖, docs/features/payment.md §6 '계좌 대기', BUILD_ORDER GAT-090)
 */
export type PaymentCancelOutcome = 'CANCELLED' | 'PENDING' | 'REJECTED' | 'UNKNOWN' | 'REFUND_ACCOUNT_REQUIRED';

/** 환급 재시도 횟수 상한 [가정]. 넘으면 CS 처리함 '환급 실패' 대상이다(transfer-refund §7.1) */
export const REFUND_RETRY_MAX_ATTEMPTS = 5;
/** 재시도 간격(ms): 1분 → 5분 → 15분 → 1시간 → 6시간 [가정]. 시도 횟수 1부터 */
const REFUND_RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 6 * 60 * 60_000] as const;

/** 다음 재시도까지 기다릴 시간(ms). 시도 횟수가 상한을 넘어도 마지막 간격을 쓴다 */
export function refundRetryDelayMs(attempts: number): number {
  if (!Number.isSafeInteger(attempts) || attempts < 1) throw new RangeError(`재시도 횟수는 1 이상의 정수다: ${String(attempts)}`);
  return REFUND_RETRY_DELAYS_MS[Math.min(attempts, REFUND_RETRY_DELAYS_MS.length) - 1]!;
}

/** 환급 실행기가 집은 취소 한 건(REQUESTED는 입장 기록 마감 뒤, REFUND_PENDING은 재시도) */
export interface DueRefund {
  readonly cancellationId: string;
  readonly orderId: string;
  readonly amount: number;
  readonly reason: CancellationReason;
  readonly status: 'REQUESTED' | 'REFUND_PENDING';
  /** 지금까지 실패한 횟수(REQUESTED는 0) */
  readonly attempts: number;
  /** 같은 취소 ID의 환급 시도 번호(BAT-425). 없으면 0(첫 시도)으로 읽는다. 결제사 멱등키에 쓴다 */
  readonly refundAttempt?: number;
  /** 그 취소의 표(입장 기록 대조, BAT-420 GAT-090 A). 운영 저장소는 늘 싣는다. 없으면 실행기는 표를 모르는 것으로 보고 환급하지 않는다 */
  readonly ticketId?: string;
  /**
   * 그 회차에 회차 취소 요청의 미룸(event_refund_hold)이 걸려 집지 않는 보류 취소(BAT-420 몫 D). 실행기는 결제사를 부르지 않고 held로 센다.
   * 진행 중 일괄 환불(RUNNING·PAUSED)이 있는 회차의 보류 취소는 아예 싣지 않는다
   */
  readonly held?: boolean;
  /**
   * 회차 취소 요청 ID가 달린 행(FIX-ticket-cancel-refund-2026-12-17). 그 항목이 ACCOUNT_PENDING이고 계좌 다시 받기로 계좌 대기 표시가 지워진
   * REFUND_PENDING 행만 이 표시를 달고 환급 실행기가 같은 시도 번호의 멱등키로 계좌 없이 조회·재시도한다.
   * 실행기는 실패 때 일반 '환급 실패' 알림을 부르지 않는다(일괄 환불 실행기 틱 끝이 '일괄 환불 실패' 건 하나만 연다)
   */
  readonly eventOwned?: true;
}

/** order_cancellation 한 행을 만든 결과 */
export type CancellationWriteOutcome =
  | { readonly status: 'CREATED' }
  | {
      readonly status: 'REPLAYED';
      readonly cancellationId: string;
      readonly refundAmount: number;
      readonly state: CancellationStatus;
      readonly refundAfterEntryClose: boolean;
      readonly refundAttempts: number;
    }
  | { readonly status: 'CONFLICT' };

/** 취소 접수 결과 */
export type CancelTicketResult =
  | { readonly status: 'ACCEPTED'; readonly cancellationId: string; readonly refundAmount: number; readonly refundAfterEntryClose: boolean }
  | { readonly status: 'REPLAYED'; readonly cancellationId: string; readonly refundAmount: number; readonly refundAfterEntryClose: boolean }
  /** refundAccountRequired: payment가 REFUND_ACCOUNT_REQUIRED라 계좌 대기로 둔 건(응답 Cancellation.refundAccountRequired 참, BUILD_ORDER GAT-090) */
  | {
      readonly status: 'REFUND_PENDING';
      readonly cancellationId: string;
      readonly refundAmount: number;
      readonly payment: 'PENDING' | 'UNKNOWN' | 'REJECTED' | 'REFUND_ACCOUNT_REQUIRED';
      readonly refundAccountRequired?: true;
    }
  | { readonly status: 'NOT_FOUND' }
  | { readonly status: 'NOT_PAYER' }
  | { readonly status: 'ALREADY_ENDED' }
  | { readonly status: 'CONFLICT' }
  | { readonly status: 'TICKET_NOT_HELD' }
  | { readonly status: 'TRANSFER_PENDING' }
  | { readonly status: 'EVENT_STARTED' }
  /** 연기된 공연에 이미 입장한 표다(409 ticket-entered, 아무것도 쓰지 않는다, ADR-0671 결정 7) */
  | { readonly status: 'TICKET_ENTERED' }
  /** 화면이 보여 준 환급액과 지금 금액이 다르다(409 refund-amount-changed, 아무것도 쓰지 않는다, ADR-0671) */
  | { readonly status: 'REFUND_AMOUNT_CHANGED' }
  /** 그 회차의 회차 취소가 확정됐다(409 event-cancelled, 티켓 단계를 부르지 않는다, BAT-420 리뷰 D5) */
  | { readonly status: 'EVENT_CANCELLED' }
  /** 가상계좌 결제이고 지금 환급할 취소인데 본문에 환불 계좌가 없다(422 refund-account-required, Saga를 돌리지 않는다, BUILD_ORDER GAT-090) */
  | { readonly status: 'REFUND_ACCOUNT_REQUIRED' }
  /** 결제 수단(가상계좌였는지)을 읽지 못했다(503 dependency-unavailable, Saga를 돌리지 않는다, BUILD_ORDER GAT-090) */
  | { readonly status: 'DEPENDENCY_UNAVAILABLE' };
