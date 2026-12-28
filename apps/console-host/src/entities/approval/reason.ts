// 사람이 만드는 승인 업무의 사유(POL-038 ①~③·⑧). POL-038 글의 사유를 옮긴 것이고 ADR-0651 결정 4가 확정했다.
// 코드와 차례는 서버(services/ops-svc approvals/domain/request-reasons.ts)와 같다. 두 곳을 함께 고친다(reason.test.mjs가 견준다).
export type RequestKind = 'SYSTEM_FAULT_REFUND' | 'DISCRETIONARY_WAIVER' | 'TRANSFER_RECLAIM' | 'MINOR_CONTRACT_CANCEL';

export interface ReasonOption {
  readonly code: string;
  readonly label: string;
}

export const REQUEST_REASONS: Readonly<Record<RequestKind, readonly ReasonOption[]>> = {
  SYSTEM_FAULT_REFUND: [
    { code: 'DUPLICATE_PAYMENT', label: '중복 결제' },
    { code: 'TICKET_NOT_ISSUED', label: '결제 뒤 미발권' },
    { code: 'ENTRY_FAILED', label: '장애로 입장 실패' },
    { code: 'PAYMENT_STATUS_CONFIRMED', label: '결제 상태 불명 사후 확정' },
    { code: 'OTHER', label: '기록으로 확인된 그 밖의 시스템 잘못' },
  ],
  DISCRETIONARY_WAIVER: [
    { code: 'ILLNESS', label: '질병' },
    { code: 'BEREAVEMENT', label: '사망' },
    { code: 'OTHER', label: '그 밖의 사정' },
  ],
  TRANSFER_RECLAIM: [{ code: 'ACCOUNT_TAKEOVER', label: '계정 탈취로 넘어간 표' }],
  MINOR_CONTRACT_CANCEL: [
    { code: 'MINOR_REQUEST', label: '미성년자 본인의 취소' },
    { code: 'GUARDIAN_REQUEST', label: '법정대리인의 취소' },
  ],
};

/** CS 처리함의 처리 행동이 만든 승인 업무의 사유(ops-svc cases의 system-refund·cancellation-decision) */
const CASE_REASONS: Readonly<Record<string, string>> = {
  CHARGED_ON_CLOSED_ORDER: '닫힌 주문에 과금',
  FLAGGED_REFUND: '취소 뒤 입장 기록 오류',
};

/** 사유 코드의 이름. 코드가 없거나 종류 이름과 같은 코드뿐이면 null(보일 것이 없다) */
export function requestReasonLabel(kind: string, code: string | null): string | null {
  if (!code || code === kind) return null;
  const known = Object.hasOwn(REQUEST_REASONS, kind) ? REQUEST_REASONS[kind as RequestKind].find((r) => r.code === code)?.label : undefined;
  return known ?? CASE_REASONS[code] ?? '기타';
}
