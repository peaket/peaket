// 예매 취소의 두 경로(표 한 장·여러 장)가 함께 쓰는 HTTP 규칙: 본문 칸, 오류 이름, 재인증, 접수 응답(ADR-0293·0328·0672).
import { dependencyUnavailable, type Principal, ProblemError } from '@peaket/platform';
import { refundAccountShape } from '@peaket/validation/refund-account';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { QuoteCancellationResult } from '../application/quote-cancellation.js';
import type { CancelTicketResult, RefundAccount } from '../domain/cancellation.js';
import { type FanReauthAct, type FanReauthOp, type ReauthGate, ReauthUnavailable } from '../domain/ports.js';

// 칸 모양(글자 수·숫자)은 여기서 보지 않고 처리기의 공용 규칙(refundAccountShape)이 400 invalid-body로 본다(재인증 앞, RV-04). 여기서는 칸 이름과 글 길이 상한만 본다
export const RefundAccountBody = z.object({ bankCode: z.string().max(20), accountNumber: z.string().max(64), holderName: z.string().max(200) }).strict();
export const ExpectedRefundAmount = z.int().min(0);
export const CancelHeaders = z.object({
  'Idempotency-Key': z.uuid(),
  'X-Reauth-Token': z.string().optional(),
});
export const CancellationView = z
  .object({ cancellationId: z.string(), status: z.enum(['REQUESTED', 'REFUND_PENDING', 'REFUNDED']), refundAmount: z.int().min(0), refundAccountRequired: z.boolean().optional() })
  .strict();

const notFound = () => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const notPayer = () => new ProblemError({ type: 'not-payer', status: 403, title: '결제한 분만 할 수 있습니다' });
const conflict = () => new ProblemError({ type: 'cancellation-conflict', status: 409, title: '지금은 취소할 수 없습니다' });
/** 견적을 본 뒤 환급액이 달라졌다(ADR-0671, openapi createTicketCancellation 409) */
const refundAmountChanged = () => new ProblemError({ type: 'refund-amount-changed', status: 409, title: '환급액이 달라졌습니다. 다시 확인해 주세요' });
/** 연기된 공연에 이미 입장한 표(ADR-0671 결정 7) */
const ticketEntered = () => new ProblemError({ type: 'ticket-entered', status: 409, title: '이미 입장한 티켓은 취소할 수 없습니다' });
const entryStarted = () => new ProblemError({ type: 'entry-started', status: 409, title: '입장이 시작되어 할 수 없습니다' });
/** 양도 요청 중이거나 남이 가진 티켓(R-T3, docs/features/transfer-refund.md §9 1번, 돌려받은 뒤 취소한다) */
const transferPending = () => new ProblemError({ type: 'transfer-pending', status: 409, title: '양도 요청을 철회한 뒤 취소할 수 있습니다' });
const reauthRequired = () => new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
/** 재인증 토큰을 확인하지 못함(팬 공개키 묶음을 한 번도 받지 못함, jti 저장소 오류). Retry-After 5초 [가정](openapi createTicketCancellation 503) */
const reauthUnavailable = (cause: unknown) => new ProblemError({ type: 'reauth-unavailable', status: 503, title: '재인증 검증기를 쓸 수 없습니다', retryAfterSeconds: 5, cause });
/** 회차 취소 일괄 환불이 확정된 회차(공제 없이 일괄 환불이 돌려준다, BAT-420 리뷰 D5, openapi 팬 취소·견적 409) */
const eventCancelled = () => new ProblemError({ type: 'event-cancelled', status: 409, title: '취소가 확정된 회차입니다' });
/** 환불 계좌 모양이 틀렸다(400 invalid-body, 공용 규칙 @peaket/validation/refund-account, docs/features/payment.md §6 '구현에서 정한 것' ⑦, BAT-420-rest 리뷰 반영 RV-04) */
const invalidBody = () => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
/** 가상계좌 결제이고 지금 환급할 취소인데 본문에 환불 계좌가 없다(openapi createTicketCancellation 422, BUILD_ORDER GAT-090) */
const refundAccountRequired = () => new ProblemError({ type: 'refund-account-required', status: 422, title: '환불받을 계좌를 입력해 주세요' });
/** 결제 수단(가상계좌였는지)을 payment-svc에서 읽지 못함. Retry-After 1초 [가정](openapi 견적·취소 503, BUILD_ORDER GAT-090) */
const paymentMethodUnavailable = () => dependencyUnavailable(1);

/** 견적·취소가 받아들이지 않은 결과를 응답 오류로 바꾼다. 여기 없는 상태(이미 끝남·취소 충돌·금액 이상)는 모두 409 cancellation-conflict다 */
export function problemOf(status: QuoteCancellationResult['status'] | CancelTicketResult['status']): ProblemError {
  switch (status) {
    case 'REFUND_ACCOUNT_REQUIRED':
      return refundAccountRequired();
    case 'DEPENDENCY_UNAVAILABLE':
      return paymentMethodUnavailable();
    case 'NOT_FOUND':
      return notFound();
    case 'NOT_PAYER':
      return notPayer();
    case 'EVENT_STARTED':
      return entryStarted();
    case 'TICKET_ENTERED':
      return ticketEntered();
    case 'TRANSFER_PENDING':
    case 'TICKET_NOT_HELD':
      return transferPending();
    case 'EVENT_CANCELLED':
      return eventCancelled();
    case 'REFUND_AMOUNT_CHANGED':
      return refundAmountChanged();
    default:
      return conflict();
  }
}

/** 접수한 취소의 응답 값. 거절이면 undefined다(problemOf로 이유를 답한다) */
export function acceptedCancellationOf(r: CancelTicketResult): z.output<typeof CancellationView> | undefined {
  if (r.status === 'ACCEPTED' || r.status === 'REPLAYED') {
    return { cancellationId: r.cancellationId, status: r.refundAfterEntryClose ? 'REQUESTED' : 'REFUNDED', refundAmount: r.refundAmount };
  }
  if (r.status === 'REFUND_PENDING') {
    return { cancellationId: r.cancellationId, status: 'REFUND_PENDING', refundAmount: r.refundAmount, ...(r.refundAccountRequired ? { refundAccountRequired: true } : {}) };
  }
  return undefined;
}

/** @throws ProblemError 400 invalid-body. 재인증 앞에서 불러 토큰을 쓰지 않는다 */
export function requireRefundAccountShape(account: RefundAccount | undefined): void {
  if (account !== undefined && !refundAccountShape(account).ok) throw invalidBody();
}

/**
 * 재인증 토큰을 이 취소의 작업 묶음·받는 쪽 작업으로 확인한다. 토큰은 한 번만 쓰인다.
 * 환급 계좌를 담은 취소는 '환급 계좌 입력'이라 FAN_HIGH_RISK만 받는다(docs/security/authz-matrix.md §6). 묶음도 작업도 본문으로 정하고 토큰에서 읽지 않는다(ADR-0293 결정 5)
 * @throws ProblemError 403 reauth-required(거절), 503 reauth-unavailable(확인 못 함)
 */
export async function requireCancelReauth(gate: ReauthGate, i: { readonly me: Principal; readonly request: FastifyRequest; readonly withAccount: boolean }): Promise<void> {
  const header = i.request.headers['x-reauth-token'];
  const act: FanReauthAct = i.withAccount ? 'FAN_HIGH_RISK' : 'FAN_SENSITIVE';
  const op: FanReauthOp = i.withAccount ? 'TICKET_CANCEL_REFUND_ACCOUNT' : 'TICKET_CANCEL';
  let passed: boolean;
  try {
    passed = await gate.verify(typeof header === 'string' ? header : undefined, { accountId: i.me.accountId, sessionId: i.me.sessionId, act, op });
  } catch (e) {
    if (e instanceof ReauthUnavailable) throw reauthUnavailable(e);
    throw e;
  }
  if (!passed) throw reauthRequired();
}
