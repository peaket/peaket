// 팀 계정 목록 호출(openapi GET /v1/partner/team-accounts, 파트너 관리자만).
import type { PartnerTeamAccount, PartnerTeamAccountPage } from '@peaket/api-client/model';

/** 계약에서 두 칸 모두 빠질 수 있어 채워 준다 */
export interface TeamPage {
  items: readonly PartnerTeamAccount[];
  nextCursor: string | null;
}

export async function getTeamAccounts(cursor: string | undefined, signal: AbortSignal): Promise<TeamPage> {
  const { partnerApi, OPERATIONS } = await import('@/shared/api');
  const { items, nextCursor } = await partnerApi().request<PartnerTeamAccountPage>(OPERATIONS.listPartnerTeamAccounts, { ...(cursor === undefined ? {} : { query: { cursor } }), signal });
  return { items: items ?? [], nextCursor: nextCursor ?? null };
}
