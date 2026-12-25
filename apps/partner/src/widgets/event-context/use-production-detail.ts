'use client';
// 공연 문맥 화면이 공연을 한 번만 읽는다(ADR-0520 결정 2). 화면이 읽어 머리(LiveEventFrame)와 본문이 나눠 쓰고, 탭을 옮겨도 받은 값을 이어 쓴다.
import { useQuery } from '@tanstack/react-query';
import type { PartnerProductionOverview } from '@/shared/api/partner-live';
import { productionQuery } from '@/shared/api/queries/productions';
import { asyncReadOf, type AsyncRead } from '@/shared/ui/Async';

export type ProductionRead = AsyncRead<PartnerProductionOverview>;

export function useProductionDetail(productionId: string): ProductionRead {
  return asyncReadOf(useQuery(productionQuery(productionId)));
}
