// SCR-049 지급일 하나의 읽기: 묶음·승인 업무·정산서와 고른 묶음의 상세. 미수금은 지급일과 관계없어 use-receivables-read.ts가 읽는다.
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { failureOf } from '@/shared/api/ops-read';
import { payoutApprovalsQuery, payoutBatchQuery, payoutBatchesQuery, statementsQuery } from './payout-queries';
import type { ApprovalRow, BatchRow, StatementRow } from './settlement-payout';

/** 받기 전에 그릴 빈 목록 */
const NONE: readonly never[] = [];

/** 묶음에 이어진 승인 업무. 대상으로 찾고, 없으면 묶음이 적은 승인 ID로 찾는다 */
export const approvalOf = (approvals: readonly ApprovalRow[], batch: BatchRow): ApprovalRow | undefined =>
  approvals.find((a) => a.targetRef === batch.batchId) ?? (batch.approvalId ? approvals.find((a) => a.approvalId === batch.approvalId) : undefined);

export function usePayoutRead({ payoutDate, selected, canAsk }: { payoutDate: string; selected: string | null; canAsk: boolean }) {
  const batchesRead = useQuery({ ...payoutBatchesQuery(payoutDate), enabled: canAsk });
  const approvalsRead = useQuery({ ...payoutApprovalsQuery, enabled: canAsk });
  const statementsRead = useQuery({ ...statementsQuery(payoutDate), enabled: canAsk });
  const batches: readonly BatchRow[] = batchesRead.data ?? NONE;
  const approvals: readonly ApprovalRow[] = approvalsRead.data ?? NONE;
  const statements: readonly StatementRow[] = statementsRead.data ?? NONE;
  // viewer는 정산을 읽지만 승인 업무는 못 본다(docs/planning/03 §3). 이 조회 하나의 403은 화면을 막지 않고, 승인 상태를 '없음'이 아니라 볼 수 없음으로 그린다
  const approvalsHidden = failureOf(approvalsRead.error).status === 403;

  // 고른 묶음이 이 지급일에 없으면 첫 묶음을 보인다
  const batchId = batchesRead.data ? ((batches.some((b) => b.batchId === selected) ? selected : batches[0]?.batchId) ?? null) : null;
  const detailRead = useQuery({ ...payoutBatchQuery(batchId ?? ''), enabled: canAsk && batchId !== null });
  const selectedBatch = useMemo(() => batches.find((b) => b.batchId === batchId) ?? null, [batches, batchId]);
  const selectedApproval = useMemo(() => (selectedBatch ? approvalOf(approvals, selectedBatch) : undefined), [approvals, selectedBatch]);

  return {
    batches,
    approvals,
    statements,
    approvalsHidden,
    /** 화면을 그릴 수 없게 하는 실패. 승인 업무의 403은 세지 않는다 */
    error: batchesRead.error ?? statementsRead.error,
    approvalsError: approvalsHidden ? null : approvalsRead.error,
    isLoading: batchesRead.isPending || statementsRead.isPending || approvalsRead.isPending,
    batchId,
    selectedBatch,
    selectedApproval,
    detail: detailRead.data ?? null,
    detailError: detailRead.error,
    /** 다시 읽지 못한 묶음은 지금 상태를 모르므로 승인·반려·실행 기록을 막는다 */
    isStale: batchesRead.isRefetchError || approvalsRead.isRefetchError || detailRead.isRefetchError,
  };
}

export type PayoutRead = ReturnType<typeof usePayoutRead>;
