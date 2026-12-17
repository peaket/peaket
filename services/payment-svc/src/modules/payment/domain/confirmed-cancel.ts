// 결제 후 일반 취소(부분·전액)의 값과 규칙(docs/features/payment.md §4.1, docs/features/transfer-refund.md §3.1, GAT-080).
// 입금 전 취소(deposit-cancel.ts)와 달리 APPROVED·PARTIAL_CANCELED 원장에서 결제사 부분 취소를 부르고,
// 성공한 금액을 payment.cancelled_amount에 더한다. 프레임워크·저장소를 모른다.
import { createHash } from 'node:crypto';
import { isLowerUuid, PaymentInputError, type PaymentLedgerStatus, type PaymentOrderKind } from './confirm-command.js';
import type { PgName } from './payment-gateway.js';

/** 취소 ID: 영문자·숫자·_·- 9~64자. 결제사 멱등키 cancel-{취소 ID}가 포트원 규격(16자 이상)에 맞게 한다(docs/features/payment.md §4.1 '취소 ID의 길이') */
const CANCELLATION_ID = /^[A-Za-z0-9_-]{9,64}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
/** 취소 사유 길이 상한 200자 [가정](토스 cancelReason 상한과 같다) */
export const CONFIRMED_CANCEL_REASON_MAX = 200;
/**
 * 같은 취소 ID의 계좌 다시 받기 시도 상한(BAT-425, ADR-0316). 0은 첫 시도, 1~3 [가정]은 계좌를 다시 받은 시도다.
 * 4 이상은 payment-svc가 결제사·저장소에 가기 전에 INVALID_ARGUMENT로 거절한다.
 */
export const CONFIRMED_CANCEL_MAX_ATTEMPT = 3;
/** payment_event의 내부 표시: 결제사 일반 취소 호출 앞에 남긴다(exported = false) */
export const CONFIRMED_CANCEL_SENT_EVENT_TYPE = 'CONFIRMED_CANCEL_SENT';

/** gRPC 입력(검사 전) */
export interface ConfirmedCancelInput {
  readonly paymentId: string;
  readonly cancellationId: string;
  readonly reason: string;
  /** 환급액(원). 없으면 남은 전액이다 */
  readonly amount?: number;
  /** 같은 취소 ID의 계좌 다시 받기 시도 번호. 없으면 0(첫 시도)이다(ADR-0316) */
  readonly refundAttempt?: number;
  /** 부르는 쪽이 같은 환급에 늘 같은 취소 ID를 쓴다. 굿즈 결제에서만 보고, 티켓은 값과 상관없이 그렇다(ADR-0474 결정 8) */
  readonly distinctRefund?: boolean;
  /**
   * 가상계좌 결제의 환불 계좌(검사 전, 선택). 모양이 맞을 때만 결제사 본문에 싣고 저장·기록하지 않는다
   * (docs/features/payment.md §6 '가상계좌 환불 계좌 전달의 첫 구현', BUILD_ORDER GAT-090)
   */
  readonly refundAccount?: { readonly bankCode: string; readonly accountNumber: string; readonly holderName: string };
}

/** 저장소가 읽은 원장 값 */
export interface ConfirmedCancelTarget {
  readonly paymentId: string;
  readonly orderId: string;
  /** 회차 ID. 굿즈(orderKind MERCH)는 null(ADR-0299 결정 1) */
  readonly eventId: string | null;
  /** 주문 종류. 없으면 TICKET(ADR-0299 결정 4) */
  readonly orderKind?: PaymentOrderKind;
  readonly pg: PgName;
  readonly paymentRef: string;
  readonly txId?: string;
  readonly amount: number;
  readonly cancelledAmount: number;
  readonly status: PaymentLedgerStatus;
  /** 가상계좌 결제인가(AWAITING_DEPOSIT 사건이 있다). 새 계좌 시도 전 앞 진행 중 행 정리의 조건이다(BAT-425) */
  readonly virtualAccount?: boolean;
}

/** 같은 결제의 다른 진행 중 취소 건이 이보다 어리면 보내지 않는다(10분 [가정], docs/features/payment.md §4.1 '취소 건 기록과 기대 잔액') */
export const CONFIRMED_CANCEL_BUSY_WINDOW_MS = 600_000;
/** 취소 건을 만든 지 이 시간 이상 지난 재시도는 먼저 조회한다(3시간 [가정], P-T21) */
export const CONFIRMED_CANCEL_QUERY_AFTER_MS = 10_800_000;

/** payment_cancel.status(docs/data.md payment_cancel) */
export type PaymentCancelStatus = 'REQUESTED' | 'CANCEL_PENDING' | 'CANCELED' | 'FAILED';

/** 첫 전송 직전에 저장한 취소 건(payment_cancel 한 행). 재시도는 이 값을 그대로 보낸다 */
export interface ConfirmedCancelRecord {
  /** cancel-{cancellationId}(첫 시도) 또는 cancel-{cancellationId}-a{n}(계좌 다시 받기 시도) */
  readonly idemKey: string;
  /** 같은 취소 ID의 시도 번호(0~3 [가정], ADR-0316). 옛 값에는 없어 0으로 본다 */
  readonly attempt?: number;
  readonly amount: number;
  readonly reason: string;
  readonly fullCancel: boolean;
  readonly expectedBalance: number;
  readonly status: PaymentCancelStatus;
  readonly createdAtMs: number;
}

/** 앞 진행 중 취소 행(새 계좌 시도 전에 조회로 닫을지 가른다, BAT-425, ADR-0316) */
export interface ConfirmedCancelInProgress {
  readonly idemKey: string;
  readonly attempt: number;
  readonly amount: number;
  readonly expectedBalance: number;
  readonly status: 'REQUESTED' | 'CANCEL_PENDING';
  readonly createdAtMs: number;
}

/**
 * beginConfirmedCancel의 결과(BUILD_ORDER GAT-080, BAT-415 계획 §3).
 * BEGUN: 보낼 본문(replay = 이 취소 ID의 행이 이미 있었다), DONE: 그 행이 CANCELED, BUSY: 같은 결제의 다른 진행 중 행이 10분 안,
 * NOT_CONFIRMED: 원장이 APPROVED·PARTIAL_CANCELED가 아니다, NO_BALANCE: 새 취소인데 남은 금액 0 이하,
 * OVER_REMAINING: 요청액 > 결제 금액 − 누적 취소액 − 진행 중 다른 취소 합, AMOUNT_MISMATCH: 같은 취소 ID에 다른 금액
 */
export type ConfirmedCancelBegin =
  /** virtualAccount: 결제 행 잠금 안에서 본 가상계좌 결제 여부(AWAITING_DEPOSIT 사건이 있다). 없으면 거짓이다 */
  | { readonly status: 'BEGUN'; readonly record: ConfirmedCancelRecord; readonly replay: boolean; readonly virtualAccount?: boolean }
  /**
   * 가상계좌 결제인데 환불 계좌가 없고 이 취소 ID의 행도 없다(행을 만들지 않았다), 또는 이 취소 ID의 행이 계좌 거절(fail_reason REFUND_ACCOUNT_INVALID)로 끝났다,
   * 또는 다른 환급이 닫은 시도다(fail_reason SUPERSEDED이고 더 뒤 시도가 없다, ADR-0474 결정 4)
   * (docs/features/payment.md §6 '결제 후 일반 취소의 가상계좌 갈래'·'구현에서 정한 것' ④)
   */
  | { readonly status: 'ACCOUNT_REQUIRED' }
  | { readonly status: 'DONE'; readonly cancelledAmount: number }
  | { readonly status: 'BUSY' }
  | { readonly status: 'NOT_CONFIRMED' }
  | { readonly status: 'NO_BALANCE' }
  | { readonly status: 'OVER_REMAINING' }
  | { readonly status: 'AMOUNT_MISMATCH' }
  /** 그 행이 FAILED(거절로 끝남). 결제사를 부르지 않고 REJECTED다(리뷰 B3, docs/features/payment.md §4.1 '같은 취소 ID의 재요청 세부' ③) */
  | { readonly status: 'REJECTED' };

/** 3시간 지난 재시도의 조회 대조. 잔액 = 기대 잔액 − 금액이면 APPLIED, = 기대 잔액이면 NOT_APPLIED, 그 밖 UNKNOWN(P-T21) */
export function settleByBalance(record: Pick<ConfirmedCancelRecord, 'amount' | 'expectedBalance'>, balanceAmount: number): 'APPLIED' | 'NOT_APPLIED' | 'UNKNOWN' {
  if (balanceAmount === record.expectedBalance - record.amount) return 'APPLIED';
  if (balanceAmount === record.expectedBalance) return 'NOT_APPLIED';
  return 'UNKNOWN';
}

/**
 * 3시간 지난 재시도에서 잔액으로 이 취소의 반영을 가를 수 있는가(리뷰 B1, docs/features/payment.md §4.1 '잔액으로 가르는 조건').
 * 지금 원장의 남은 금액이 저장한 기대 잔액과 같고, 같은 결제에 이 행 말고 진행 중 행이 없을 때만 참이다. BAT-415 리뷰 반영 빈 뼈대
 */
export function canSettleByBalance(q: { readonly ledgerRemaining: number; readonly expectedBalance: number; readonly otherInFlight: number }): boolean {
  return q.ledgerRemaining === q.expectedBalance && q.otherInFlight === 0;
}

/**
 * 조회한 잔액으로 진행 중 행을 가른 결과(settle*ConfirmedCancel*). RESEND는 아직 반영되지 않음, UNDECIDABLE은 가를 수 없음이다.
 * added는 이 호출이 원장에 더한 금액이다(다른 호출이 먼저 적었으면 0).
 * mismatch는 닫은 시도로도 설명되지 않는 잔액이 그 행을 만든 지 10분이 지나도 남았다는 뜻이다(SEV1, ADR-0474 결정 10)
 */
export type ConfirmedCancelSettle =
  | { readonly status: 'APPLIED'; readonly cancelledAmount: number; readonly added?: number }
  | { readonly status: 'RESEND' }
  | { readonly status: 'UNDECIDABLE'; readonly mismatch?: boolean };

/**
 * 결제사 성공 반영의 결과(finishConfirmedCancel). STALE은 쓰지 않았다(원장 상태가 바뀜, 닫힌 행).
 * applied는 이 호출이 원장에 더했을 때만 있다: 더한 그 트랜잭션의 남은 금액과, 그 결제에 닫은 시도가 있는지다
 */
export interface ConfirmedCancelFinish {
  readonly status: 'APPLIED' | 'STALE';
  readonly cancelledAmount: number;
  readonly applied?: { readonly remaining: number; readonly hasClosed: boolean };
}

/** 거절·비동기 답을 적지 않은 까닭(markConfirmedCancel). 답은 행이 정한다(ADR-0474 결정 10) */
export type ConfirmedCancelKept = { readonly kept: 'CANCELED'; readonly cancelledAmount: number } | { readonly kept: 'SUPERSEDED' };

/**
 * 닫은 시도가 있는 결제의 결제사 잔액과 원장을 맞춘 결과(ADR-0474 결정 10).
 * MATCHED 같다(보내도 된다), SETTLED 닫은 시도 하나가 늦게 나간 것이라 원장에 더했다, CHANGED 조회하는 사이 다른 취소가 움직였다(견줄 수 없다),
 * MISMATCH 닫은 시도 하나로 설명되지 않는다(SEV1)
 */
export type ClosedCancelReconcile =
  | { readonly status: 'MATCHED' }
  | { readonly status: 'SETTLED'; readonly sameRefund: boolean; readonly cancelledAmount: number }
  | { readonly status: 'CHANGED' }
  | { readonly status: 'MISMATCH' };

/** 결제사 잔액이 원장과 어긋난 것을 안 자리(로그 줄 payment-cancel-balance-mismatch의 place) */
export type CancelBalanceMismatchPlace = 'before-send' | 'after-send' | 'in-progress';

/** CancelPaymentResponse.result의 앞머리를 뗀 값. REFUND_ACCOUNT_REQUIRED는 가상계좌 결제의 계좌 없음·계좌 거절(BUILD_ORDER GAT-090)과, 같은 결제의 다른 환급 때문에 보내지 않음(ADR-0474)이다 */
export type ConfirmedCancelResult = 'CANCELLED' | 'CANCEL_PENDING' | 'REJECTED' | 'UNKNOWN' | 'REFUND_ACCOUNT_REQUIRED';

export interface ConfirmedCancelAnswer {
  readonly result: ConfirmedCancelResult;
  /** 이 취소까지 반영한 누적 취소액(원). 끝나지 않았으면 지금 값 */
  readonly cancelledAmount: number;
}

/** 입력을 검사한다. @throws PaymentInputError 결제 ID·취소 ID·사유·금액·시도 번호가 틀림 */
export function parseConfirmedCancel(input: ConfirmedCancelInput): ConfirmedCancelInput {
  if (!isLowerUuid(input.paymentId)) throw new PaymentInputError('payment_id');
  if (!CANCELLATION_ID.test(input.cancellationId)) throw new PaymentInputError('cancellation_id');
  if (input.reason.length === 0 || input.reason.length > CONFIRMED_CANCEL_REASON_MAX || CONTROL.test(input.reason)) throw new PaymentInputError('reason');
  if (input.amount !== undefined && (!Number.isSafeInteger(input.amount) || input.amount < 1)) throw new PaymentInputError('amount');
  if (input.refundAttempt !== undefined && (!Number.isSafeInteger(input.refundAttempt) || input.refundAttempt < 0 || input.refundAttempt > CONFIRMED_CANCEL_MAX_ATTEMPT)) throw new PaymentInputError('refund_attempt');
  return input;
}

/** 결제사 멱등키. 첫 시도는 cancel-{cancellationId}, 계좌 다시 받기 시도는 cancel-{cancellationId}-a{n}이다(ADR-0316) */
export function confirmedCancelIdemKey(cancellationId: string, attempt = 0): string {
  return attempt === 0 ? `cancel-${cancellationId}` : `cancel-${cancellationId}-a${attempt}`;
}

/** 취소 행이 어느 취소 ID의 몇 번째 시도인지 아는 데 필요한 값 */
export interface CancelAttemptKey {
  readonly idemKey: string;
  readonly attempt: number;
}

/**
 * 앞 행이 이 취소 ID의 시도인가(ADR-0474 결정 1). 글자 앞부분으로 견주지 않는다: 취소 ID가 `-a1`로 끝날 수 있다.
 */
export function isSameRefund(cancellationId: string, row: CancelAttemptKey): boolean {
  return confirmedCancelIdemKey(cancellationId, row.attempt) === row.idemKey;
}

/** 취소 행의 취소 ID(confirmedCancelIdemKey의 반대) */
export function cancellationIdOf(row: CancelAttemptKey): string {
  return row.idemKey.slice('cancel-'.length, row.attempt === 0 ? undefined : -`-a${row.attempt}`.length);
}

/**
 * 결제사에서 모자란 금액을 설명하는 닫은 시도(FAILED(SUPERSEDED)) 하나를 고른다(ADR-0474 결정 10). 없으면 undefined다.
 * 이미 끝난 환급의 닫은 시도는 고르지 않는다: 그것은 같은 환급이 두 번 나간 것이라 원장에 적으면 어긋남이 가려진다.
 * @param closed 먼저 만든 차례
 * @param finished CANCELED 행
 * @param prefer 이 취소 ID의 시도를 먼저 고른다. 없으면 먼저 만든 것이다
 * @param except 이 취소 ID의 시도는 고르지 않는다
 */
export function pickLateProcessed<T extends CancelAttemptKey & { readonly amount: number }>(
  closed: readonly T[],
  finished: readonly CancelAttemptKey[],
  amount: number,
  o: { readonly prefer?: string; readonly except?: string } = {},
): T | undefined {
  const done = new Set(finished.map(cancellationIdOf));
  const candidates = closed.filter((row) => row.amount === amount && !done.has(cancellationIdOf(row)) && cancellationIdOf(row) !== o.except);
  return candidates.find((row) => cancellationIdOf(row) === o.prefer) ?? candidates[0];
}

/** 내부 표시의 event_key(UUID 버전 8, 결제 ID·취소 ID에서 정해진다) */
export function confirmedCancelEventKey(paymentId: string, cancellationId: string): string {
  const b = Buffer.from(createHash('sha256').update(`ConfirmedCancel:${paymentId}:${cancellationId}`).digest().subarray(0, 16));
  b[6] = (b[6]! & 0x0f) | 0x80;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** 남은 취소 가능액 */
export function remainingCancellable(target: Pick<ConfirmedCancelTarget, 'amount' | 'cancelledAmount'>): number {
  return target.amount - target.cancelledAmount;
}

/** 일반 취소 대상 상태인가(승인·부분 취소만) */
export function isConfirmedStatus(status: PaymentLedgerStatus): boolean {
  return status === 'APPROVED' || status === 'PARTIAL_CANCELED';
}
