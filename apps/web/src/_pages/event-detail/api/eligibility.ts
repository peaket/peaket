// 팬별 판매 자격(openapi getFanSaleEligibility, no-store)의 질의. ui/sale-live.ts의 useSaleEligibility가 늦게 싣는다.
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS, lateSource, type LateSource } from '@peaket/api-client/query';
import { getFanSaleEligibility } from '@peaket/api-client/endpoints/catalog';
import { readFan } from '@/shared/api';
import { webQueryClient } from '@/shared/api/query-client';
import { toFanEligibility, type FanEligibilityState } from '../model/sale';

/** 문서마다 한 번 받는다(ADR-0272 결정 3). 예매할 수 있는지는 서버가 다시 본다. 계정이 바뀌거나 페이지 보관에서 돌아오면 캐시가 비워져 다시 받는다 */
export const lateEligibility = (eventId: string): LateSource<FanEligibilityState> =>
  lateSource(webQueryClient(), {
    queryKey: apiKey('/v1/events/{eventId}/sale-eligibility', { params: { eventId } }),
    queryFn: ({ signal }) => readFan(() => getFanSaleEligibility(eventId, { signal })),
    select: toFanEligibility,
    ...FRESHNESS.fixed,
    gcTime: Infinity,
  });
