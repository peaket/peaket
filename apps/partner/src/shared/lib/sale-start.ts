// 회차가 아직 판매를 시작하지 않았는가와, 그때 화면에 쓸 글. 판매 현황·정산 화면은 이때 집계를 묻지 않고 언제부터 볼 수 있는지 알린다.
import type { PartnerHomeEvent, PartnerProductionOverview } from '../api/partner-live.ts';
import { kstLong } from './kst.ts';

export interface SaleNotStarted {
  reason: 'SCHEDULED' | 'NOT_APPROVED' | 'SUSPENDED';
  /** 오픈 시각이 아직 오지 않았으면 그 시각. 승인을 받지 못한 채 지났으면 null */
  opensAt: string | null;
}

type Round = Pick<PartnerHomeEvent, 'openAt' | 'saleStatus' | 'status' | 'pending'>;
type Review = Pick<PartnerProductionOverview, 'saleReview' | 'hasApprovalHistory'>;

/** 판매를 시작했으면 null이다. 취소된 회차는 시작을 기다리는 회차가 아니므로 늘 null이다 */
export function saleNotStartedOf(round: Round, review: Review, nowMs: number): SaleNotStarted | null {
  if (round.status === 'CANCELLED') return null;
  const opensAt = nowMs < Date.parse(round.openAt) ? round.openAt : null;
  // 서버는 판매 승인 전과 판매 중지에 판매 상태를 비운다(openapi PartnerEventDetail.saleStatus)
  const hasNoSaleStatus = round.saleStatus === null;
  if (hasNoSaleStatus && (round.pending || !review.hasApprovalHistory)) return { reason: 'NOT_APPROVED', opensAt };
  if (opensAt === null) return null;
  if (hasNoSaleStatus && review.saleReview === 'SUSPENDED') return { reason: 'SUSPENDED', opensAt };
  return hasNoSaleStatus || round.saleStatus === 'UPCOMING' ? { reason: 'SCHEDULED', opensAt } : null;
}

/** 제목과, 언제 시작하는지의 한 문장 */
export function saleNotStartedText({ reason, opensAt }: SaleNotStarted): { title: string; when: string } {
  const at = kstLong(opensAt);
  if (reason === 'NOT_APPROVED') return { title: '판매 승인 전입니다', when: opensAt === null ? '승인되면 판매를 시작합니다.' : `승인되면 ${at}에 판매를 시작합니다.` };
  if (reason === 'SUSPENDED') return { title: '아직 판매를 시작하지 않았습니다', when: `지금은 판매 중지 상태입니다. ${at} 전에 중지가 풀리면 그때 시작합니다.` };
  return { title: '아직 판매를 시작하지 않았습니다', when: `${at}에 시작합니다.` };
}
