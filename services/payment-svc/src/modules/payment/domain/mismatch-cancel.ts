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
  if (!Number.isSafeInteger(answer.amount) || answer.amount <= 0 || answer.balanceAmount !== answer.amount) return undefined;
  return answer.amount === job.amount ? undefined : answer.amount;
}
