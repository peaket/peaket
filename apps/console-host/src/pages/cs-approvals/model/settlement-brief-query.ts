// 정산 조정 승인의 근거가 되는 정산서 요약의 질의(F-06-3 S3, docs/frontend.md §3.1.1). 이 금액을 보고 승인하므로 열 때마다 새로 묻는다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';

export const settlementBriefQuery = (statementId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/settlements/{statementId}/approval-brief', { params: { statementId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsSettlementApprovalBrief(statementId, { signal })),
    ...FRESHNESS.decision,
  });
