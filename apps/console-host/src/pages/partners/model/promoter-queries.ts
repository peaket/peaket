// SCR-065 파트너사 상세와 계약 이력의 질의(docs/frontend.md §3.1.1). 목록은 다른 화면과 나눠 쓴다(shared/api/promoters-query.ts).
// 요청 ID·계약 값으로 정하고 판매자의 연락처가 들어 있어, 고를 때마다 새로 묻고 화면을 떠나면 버린다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { OpsPayoutAccountSummary, OpsPgRegistration, SellerChangeSummary } from '@peaket/api-client/model';
import { queryOptions, type QueryClient, type UseQueryResult } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';
import { promotersChanged } from '@/shared/api/promoters-query';
import type { GuaranteeKind } from './contracts';

export interface ContractPeriod {
  commissionRateBp: number;
  guaranteeRateBp: number;
  guaranteeKind: GuaranteeKind;
  validFrom: string;
  validUntil: string | null;
  approvalId: string | null;
}

export interface PromoterDetail {
  promoterId: string;
  legalName: string;
  contract: ContractPeriod;
  pendingContractApprovalId: string | null;
  seller: Record<string, string | null> | null;
  pendingSellerChange: SellerChangeSummary | null;
  /** 사업자 확인 시각. 확인한 값이 바뀌면 다시 null이다(ADR-0665) */
  verifiedAt: string | null;
  /** 확인한 관리 계정. 누가 했는지 남기기 전의 확인이면 null */
  verifiedBy: string | null;
  /** CS 역할이거나, 계좌가 없거나, 등록을 읽지 못했으면 null */
  payoutAccount: OpsPayoutAccountSummary;
  pgRegistration: OpsPgRegistration;
}

const detailKey = (promoterId: string) => apiKey('/v1/ops/promoters/{promoterId}', { params: { promoterId } });
const termsKey = (promoterId: string) => apiKey('/v1/ops/promoters/{promoterId}/contract-terms', { params: { promoterId } });

export const promoterDetailQuery = (promoterId: string) =>
  queryOptions({
    queryKey: detailKey(promoterId),
    queryFn: ({ signal }) => readOps(async (ops) => ({ data: (await ops.getOpsPromoter(promoterId, { signal })).data as unknown as PromoterDetail })),
    ...FRESHNESS.decision,
  });

export const contractTermsQuery = (promoterId: string) =>
  queryOptions({
    queryKey: termsKey(promoterId),
    queryFn: ({ signal }) => readOps(async (ops) => ({ data: (await ops.listOpsPromoterContractTerms(promoterId, { limit: 100 }, { signal })).data as unknown as { items?: ContractPeriod[] } })),
    select: (page) => page.items ?? [],
    ...FRESHNESS.decision,
  });

export type ContractTermsRead = UseQueryResult<ContractPeriod[]>;

/** 파트너사 하나가 바뀌었다(계약 변경 요청 등). 상세·이력과 목록의 '승인 대기' 표시를 다시 읽는다 */
export async function promoterChanged(client: QueryClient, promoterId: string): Promise<void> {
  await Promise.all([client.invalidateQueries({ queryKey: detailKey(promoterId) }), client.invalidateQueries({ queryKey: termsKey(promoterId) }), promotersChanged(client)]);
}

/** 이 요청은 이미 결정됐다. 상세를 다시 읽지 못했을 때, 결정이 끝난 요청의 승인·반려 단추만이라도 거둔다 */
export function sellerChangeDecided(client: QueryClient, promoterId: string, requestId: string): void {
  client.setQueryData<PromoterDetail>(detailKey(promoterId), (old) => (old?.pendingSellerChange?.requestId === requestId ? { ...old, pendingSellerChange: null } : old));
}
