// SCR-045 건 상세의 읽기: 건과, 남용 표시·남용 소명 건에 이어진 승인 업무(계획 §3.2).
import { useQuery } from '@tanstack/react-query';
import { approvalTargetOf, needsApprovalLink, relatedApprovalOf } from './abuse-flag';
import { caseQuery, restrictionApprovalsQuery } from './case-queries';
import { errorOf } from './live';

export function useCaseRead(caseId: string, canRead: boolean) {
  const detail = useQuery({ ...caseQuery(caseId), enabled: canRead && caseId !== '' });
  const loaded = detail.data ?? null;
  const approvals = useQuery({ ...restrictionApprovalsQuery, enabled: loaded !== null && needsApprovalLink(loaded.c) });
  return {
    /** 이어진 승인까지 찾은 뒤에 준다: 찾는 동안 '없음'으로 보이지 않게 한다 */
    selected: approvals.isLoading ? null : loaded,
    isLoading: detail.isLoading || approvals.isLoading,
    error: detail.isLoadingError ? errorOf(detail.error as never) : null,
    /** 답은 왔지만 건으로 읽지 못했다 */
    isUnreadable: detail.isSuccess && !loaded,
    /** 지금 상태를 다시 읽지 못해 앞서 받은 건을 보이는 중 */
    isShowingOld: detail.isRefetchError,
    approvalId: loaded && approvals.data ? (relatedApprovalOf(approvals.data, approvalTargetOf(loaded.c))?.approvalId ?? null) : null,
    /** 이어진 승인을 찾다 실패했다(없음과 다르다) */
    approvalLookupFailed: approvals.isLoadingError,
  };
}

export type CaseRead = ReturnType<typeof useCaseRead>;
