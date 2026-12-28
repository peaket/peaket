// 파트너 리포트의 회차 소속 확인(다른 파트너 회차 403, 없는·판매 승인 전 회차 404, 확인 실패 503 authz-unavailable).
// 세션 테넌트와 core 판매 설정의 promoterId만 대조한다(경로 값은 회차 ID 하나뿐이다). 확인한 회차의 판매 설정을 돌려준다.
import { PartnerReportProblem, type PartnerEventOwner, type PartnerEventOwners } from '../domain/ports.js';

export async function assertPartnerEvent(owners: PartnerEventOwners | undefined, eventId: string, tenantId: string): Promise<PartnerEventOwner> {
  if (!owners) throw new PartnerReportProblem('authz-unavailable', 503, '권한을 확인하지 못했습니다', 60);
  let owner: PartnerEventOwner | undefined;
  try {
    owner = await owners.find(eventId);
  } catch {
    throw new PartnerReportProblem('authz-unavailable', 503, '권한을 확인하지 못했습니다', 60);
  }
  if (!owner) throw new PartnerReportProblem('not-found', 404, '찾을 수 없습니다');
  if (owner.promoterId !== tenantId) throw new PartnerReportProblem('forbidden', 403, '다른 파트너의 회차입니다');
  return owner;
}
