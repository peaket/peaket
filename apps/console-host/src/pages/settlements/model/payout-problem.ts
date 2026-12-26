// SCR-049 정산 지급의 실패를 화면 글로(d5 §7.10). 미수금 동작의 실패는 settlement-payout.ts의 receivableProblem이 맡는다.
import { ApiError } from '@peaket/api-client';
import { isOutcomeUnknown } from '@/shared/api/write-outcome';

/** 보내기 전에 화면이 막은 입력 */
export class InputError extends Error {}

/** 쓰기의 답을 듣지 못했는가. 보내기 전에 화면이 막은 것(입력 확인)과 까닭을 아는 503은 아니다 */
export const isUnheard = (e: unknown): boolean => (e instanceof ApiError ? isOutcomeUnknown(e) && !e.type.startsWith('payout-') : !(e instanceof InputError));

export function problemText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return '권한이 없습니다. 지급 묶음 승인은 commander가 합니다.';
    if (e.type === 'payout-balance-insufficient') return '결제사 잔액이 모자라 지급일을 미룹니다. 정산서는 잔액 부족으로 보류했습니다.';
    if (e.type === 'payout-batch-exists') return '이미 요청한 묶음입니다.';
    if (e.type === 'payout-sale-suspended') return '판매 중지된 공연의 정산서라 지급할 수 없습니다.';
    if (e.type === 'payout-kyc-required') return 'KYC 확인이 끝나지 않아 지급할 수 없습니다.';
    if (e.type === 'payout-account-change-hold') return '정산 계좌 변경 보류 중이라 지급할 수 없습니다.';
    if (e.type === 'payout-account-mismatch') return '예금주가 확인되지 않은 정산 계좌라 지급할 수 없습니다.';
    if (e.type === 'approval-self-not-allowed') return '요청한 분은 승인할 수 없습니다. 다른 commander가 승인합니다.';
    if (e.type === 'approval-role-required') return '지급 묶음 승인은 commander가 합니다.';
    if (e.type === 'reauth-required') return '다시 인증해 주세요.';
    return e.title ?? `요청을 처리하지 못했습니다(${e.status}).`;
  }
  return e instanceof Error ? e.message : '요청을 처리하지 못했습니다.';
}
