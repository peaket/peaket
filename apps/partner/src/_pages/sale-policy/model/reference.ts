// SCR-024 규칙을 적고 검사하는 데 쓰는 서버 값: 공연의 회차와 1인 한도, 지금 좌석맵의 등급(ADR-0520 결정 3).
// 서버는 취소되거나 아직 승인 전인 회차도 넣어 검사하므로 회차를 거르지 않는다.
import type { SalePolicyContext } from '@peaket/validation/sale-policy';
import type { PartnerHomeEvent, PartnerProductionOverview } from '@/shared/api/partner-live';
import type { AsyncResult } from '@/shared/ui/Async';
import type { PriceTier } from './api';

export interface PolicyReference {
  rounds: readonly PartnerHomeEvent[];
  /** 빈 목록이면 좌석맵을 아직 만들지 않은 것이다 */
  tiers: readonly PriceTier[];
  ctx: SalePolicyContext;
  /** 바꾼 회차가 승인 전이면 공연 답의 1인 한도는 공개 중인 옛 값이다. 서버는 바꾼 값으로 검사한다 */
  mayHaveOldLimits: boolean;
  /** 판매 승인을 받은 적이 있다. 저장한 규칙은 다시 승인된 뒤에 공개되고, 명단 잠금도 그때부터 그 규칙으로 센다 */
  hasApprovalHistory: boolean;
}

/** 규칙을 넣거나 저장할 수 없는 까닭. retry가 있으면 읽지 못한 것이다 */
export interface EditBlock {
  text: string;
  retry?: () => void;
}

type ProductionRead = AsyncResult<PartnerProductionOverview>;
type TiersRead = AsyncResult<PriceTier[]>;

export function referenceOf(production: ProductionRead, tiers: TiersRead): PolicyReference | null {
  if (production.status !== 'ready' || tiers.status !== 'ready') return null;
  const { events, pendingRevisionFields, hasApprovalHistory } = production.data;
  return {
    rounds: events,
    tiers: tiers.data,
    ctx: { rounds: events.map(({ eventId, perPersonLimit }) => ({ eventId, perPersonLimit })), grades: tiers.data.map((t) => t.tierId) },
    mayHaveOldLimits: pendingRevisionFields.includes('eventChanges'),
    hasApprovalHistory,
  };
}

export function editBlockOf(production: ProductionRead, tiers: TiersRead): EditBlock | null {
  if (production.status === 'ready' && production.data.saleReview === 'SUSPENDED') return { text: '판매가 중지된 공연이라 규칙을 넣거나 저장할 수 없습니다' };
  const failed = [production, tiers].filter((x) => x.status === 'error');
  if (failed.length > 0) {
    const what = failed.length === 2 ? '공연의 회차와 좌석맵의 등급을' : production.status === 'error' ? '공연의 회차를' : '좌석맵의 등급을';
    return { text: `${what} 불러오지 못해 규칙을 넣거나 저장할 수 없습니다`, retry: () => failed.forEach((x) => x.reload()) };
  }
  if (production.status === 'loading' || tiers.status === 'loading') return { text: '규칙을 검사할 회차와 등급을 불러오는 중입니다' };
  return null;
}
