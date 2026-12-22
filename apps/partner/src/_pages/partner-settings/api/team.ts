// 팀 계정 목록 호출(openapi GET /v1/partner/team-accounts, 파트너 관리자만).
import type { PartnerTeamAccountPage } from '@peaket/api-client/model';

export async function getTeamAccounts(cursor: string | null, signal: AbortSignal): Promise<PartnerTeamAccountPage> {
  const { partnerApi, OPERATIONS } = await import('@/shared/api');
  return partnerApi().request<PartnerTeamAccountPage>(OPERATIONS.listPartnerTeamAccounts, { ...(cursor === null ? {} : { query: { cursor } }), signal });
}
