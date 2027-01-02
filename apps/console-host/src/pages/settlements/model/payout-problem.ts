// SCR-049 정산 지급의 실패를 화면 글로(d5 §7.10). 미수금 동작의 실패는 settlement-payout.ts의 receivableProblem이 맡는다.
import { ApiError } from '@peaket/api-client';
import { OUTCOME_UNKNOWN_TEXT, isOutcomeUnknown } from '@/shared/api/write-outcome';

/** 보내기 전에 화면이 막은 입력 */
export class InputError extends Error {}

/** 쓰기의 답을 듣지 못했는가. 보내기 전에 화면이 막은 것(입력 확인)과 까닭을 아는 503은 아니다 */
const isUnheard = (e: unknown): boolean => (e instanceof ApiError ? isOutcomeUnknown(e) && !e.type.startsWith('payout-') : !(e instanceof InputError));

/** 쓰기의 실패. 답을 듣지 못했으면 처리됐는지 모른다고 적는다 */
export const writeProblemText = (e: unknown): string => (isUnheard(e) ? OUTCOME_UNKNOWN_TEXT : problemText(e));

/** 서버의 상태가 바뀌었을 수 있어 지금 값을 다시 읽어야 하는 실패인가 */
export const mayHaveChanged = (e: unknown): boolean => isUnheard(e) || (e instanceof ApiError && e.status === 409);

export function problemText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.type === 'payout-balance-insufficient') return '결제사 잔액이 모자라 지급일을 미룹니다. 정산서는 잔액 부족으로 보류했습니다.';
    if (e.type === 'payout-batch-exists') return '이미 요청한 묶음입니다.';
    if (e.type === 'payout-sale-suspended') return '판매 중지된 공연의 정산서라 지급할 수 없습니다.';
    if (e.type === 'payout-kyc-required') return 'KYC 확인이 끝나지 않아 지급할 수 없습니다.';
    if (e.type === 'payout-account-change-hold') return '정산 계좌 변경 보류 중이라 지급할 수 없습니다.';
    if (e.type === 'payout-account-mismatch') return '예금주가 확인되지 않은 정산 계좌라 지급할 수 없습니다.';
    if (e.type === 'approval-self-not-allowed') return '요청한 분은 승인할 수 없습니다. 다른 총괄 책임자가 승인합니다.';
    if (e.type === 'approval-role-required') return '지급 묶음 승인은 총괄 책임자가 합니다.';
    if (e.type === 'reauth-required') return '재인증이 끝났거나 이미 쓰였습니다. 다시 인증해 주세요.';
    if (e.type === 'reauth-unavailable') return '재인증을 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
    if (e.type === 'approval-expired') return '승인 기한이 지나 지급을 다음 영업일로 미룹니다.';
    if (e.type === 'payout-batch-empty') return '이 지급일·결제 상점에 지급할 확정 정산서가 없습니다.';
    if (e.type === 'payout-batch-payee-mismatch') return '묶은 뒤 지급 대상이 바뀌어 승인할 수 없습니다. 반려하고 다시 확인을 요청해 주세요.';
    if (e.status === 403) return '이 작업을 할 권한이 없습니다.';
    return e.detail ?? e.title ?? `요청을 처리하지 못했습니다(${e.status}).`;
  }
  return e instanceof Error ? e.message : '요청을 처리하지 못했습니다.';
}
