'use client';
// 공연 문맥 화면이 공연을 한 번만 읽는다(ADR-0520 결정 2). 화면이 읽어 머리(LiveEventFrame)와 본문이 나눠 쓴다.
import { getPartnerProduction, type PartnerProductionOverview } from '@/shared/api/partner-live';
import { useAsync, type AsyncResult } from '@/shared/ui/Async';

export type ProductionRead = AsyncResult<PartnerProductionOverview>;

export function useProductionDetail(productionId: string): ProductionRead {
  return useAsync(`production:${productionId}`, (signal) => getPartnerProduction(productionId, signal));
}
