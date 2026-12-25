// 결제사가 승인한 금액이 주문과 다른 결제를 자동으로 취소할지(docs/features/payment.md §2 '금액이 다른 결제의 자동 취소', ADR-0565).
// 돈이 스스로 움직이는 길이라, 하나라도 분명하지 않으면 취소하지 않고 결과 모름과 SEV1로 둔다.
import type { PayMethodCategory, QueryResult } from './payment-gateway.js';
import type { UnknownQueryJob } from './unknown-resolver.js';

/** 구매자에게 결제사가 바로 돌려주는 수단. 가상계좌·휴대폰·상품권(OTHER)과 모르는 수단은 환급 계좌나 사람의 판단이 필요해 넣지 않는다 */
const REFUNDABLE: ReadonlySet<PayMethodCategory> = new Set<PayMethodCategory>(['CARD', 'EASY_PAY', 'TRANSFER']);

/** 자동 취소가 결제사에 보내는 까닭 */
export const MISMATCH_CANCEL_REASON = 'AMOUNT_MISMATCH';

/** 결제마다 하나인 멱등키. 몇 번을 보내도 결제사는 한 번만 취소한다 */
export const mismatchCancelIdemKey = (paymentId: string): string => `cancel-mismatch-${paymentId}`;

/**
 * 이 답으로 자동 취소를 해도 되는가. 돌려주는 값은 결제사가 승인한 금액이고, undefined면 취소하지 않는다.
 * 우리 주문의 결제이고, 온전히 승인됐고(취소된 적 없음), 금액이 읽히고 원장과 다르고, 입금형이 아니고, 자동 취소를 보낸 적이 없을 때만이다.
 */
export function mismatchedCharge(answer: QueryResult, job: UnknownQueryJob): number | undefined {
  if (job.mismatchCancelled === true || job.deposit !== undefined || job.lateDepositCheck === true || job.reversalCheck !== undefined) return undefined;
  if (answer.kind !== 'FOUND' || answer.status !== 'APPROVED' || answer.orderRef !== job.orderId || answer.paymentRef !== job.paymentRef) return undefined;
  if (answer.method === undefined || !REFUNDABLE.has(answer.method) || answer.virtualAccount !== undefined) return undefined;
  // 통화를 모르거나 원화가 아니면 금액을 견줄 수 없다
  if (answer.currency !== 'KRW') return undefined;
  if (!Number.isSafeInteger(answer.amount) || answer.amount <= 0 || answer.balanceAmount !== answer.amount) return undefined;
  return answer.amount === job.amount ? undefined : answer.amount;
}

/** 한 시간에 보내는 자동 취소의 상한 [가정]. 해석기나 결제사 답의 모양이 틀려도 이만큼에서 멈춘다 */
export const MISMATCH_CANCEL_WINDOW_MS = 60 * 60_000;
export const MISMATCH_CANCEL_HOURLY_LIMIT = 5;
/** 같은 시간 그 결제사의 승인 100건에 1건까지 [가정]. 승인이 적어도 1건은 허용한다 */
export const MISMATCH_CANCEL_APPROVALS_PER_CANCEL = 100;
/** 보낸 뒤 이만큼 지나도 결과 모름이면 '확인하지 못함'을 한 번 알린다 [가정] */
export const MISMATCH_CANCEL_CONFIRM_MS = 10 * 60_000;

/**
 * 최근 한 시간에 보낼 수 있는 자동 취소 수. 정상 결제가 모두 잘못 읽히면 승인이 0이라 1건에서 멈춘다.
 * 사람이 멈춤을 푼 뒤 첫 한 시간은 승인 수와 상관없이 1건이다(사람이 한 건씩 확인하는 동안)
 */
export const mismatchCancelAllowance = (approvals: number, justReleased: boolean): number =>
  justReleased ? 1 : Math.min(MISMATCH_CANCEL_HOURLY_LIMIT, Math.max(1, Math.floor(approvals / MISMATCH_CANCEL_APPROVALS_PER_CANCEL)));

/**
 * 표시하기의 답. CLAIMED일 때만 결제사 취소를 부른다.
 * STOPPED 멈춰 있다. LIMIT 이번에 상한을 넘어 전체를 멈췄다(SEV1). SKIPPED 이미 보냈거나 결과 모름이 아니다
 */
export type MismatchCancelClaim = { readonly kind: 'CLAIMED'; readonly atMs: number } | { readonly kind: 'STOPPED' | 'LIMIT' | 'SKIPPED' };

/** 자동 취소에서 일어난 일(로그·지표의 이름표) */
export const MISMATCH_CANCEL_EVENTS = ['sent', 'cancelled', 'unanswered', 'throttled', 'stopped', 'limit', 'unconfirmed'] as const;
export type MismatchCancelEvent = (typeof MISMATCH_CANCEL_EVENTS)[number];
