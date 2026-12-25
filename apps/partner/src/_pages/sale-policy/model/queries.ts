// SCR-024가 읽는 서버 값: 지금 좌석맵의 등급과 판매 자격 명단. 규칙은 이 화면이 고치는 초안이라 use-policy-rules가 든다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions } from '@tanstack/react-query';
import { seatmapQuery } from '@/shared/api/queries/productions';
import type { EligibilityList, PriceTier } from './api';

/** 배치본이 아직 없으면 빈 목록이다 */
const tiersOf = (layout: Record<string, unknown> | null): PriceTier[] => (layout as { priceTiers: PriceTier[] } | null)?.priceTiers ?? [];

export const priceTiersQuery = (productionId: string) => queryOptions({ ...seatmapQuery(productionId), select: tiersOf });

/** 명단의 잠금 시각은 규칙과 오픈 시각에 따라 바뀐다. 열 때마다 새로 읽는다 */
export const eligibilityListsQuery = (productionId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/productions/{productionId}/sale-eligibility-lists', { params: { productionId } }),
    queryFn: async ({ signal }) => {
      const { partnerApi, OPERATIONS } = await import('@/shared/api');
      return partnerApi().request<{ items: EligibilityList[] }>(OPERATIONS.listPartnerSaleEligibilityLists, { params: { productionId }, signal });
    },
    ...FRESHNESS.decision,
  });
