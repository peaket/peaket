// 파트너 콘솔 셸이 그리는 내 세션 정보(openapi GET /v1/partner/auth/sessions/me, ADR-0508 결정 1, docs/features/identity.md §6).
// 화면에 보이는 값 셋만 돌려준다. 계정 ID·이메일 원문·판매자 ID·세션 ID는 싣지 않는다.
import { Inject, Injectable } from '@nestjs/common';
import { ADMIN_SECOND_STEP_STORE, type AdminSecondStepStore } from '../domain/ports.js';
import { maskAdminEmail } from './manage-admin-accounts.js';

export interface PartnerSessionSelf {
  displayName: string | null;
  emailMasked: string;
  role: 'partner_admin' | 'partner_member';
}

@Injectable()
export class GetMyPartnerSession {
  constructor(@Inject(ADMIN_SECOND_STEP_STORE) private readonly accounts: AdminSecondStepStore) {}

  /** 활성 파트너 계정이 아니면 null. 가드의 역할 판정은 잠깐 캐시되므로(ADR-0172) 계정 행을 다시 본다 */
  async run(accountId: string): Promise<PartnerSessionSelf | null> {
    const account = await this.accounts.findLoginById(accountId);
    if (!account || account.status !== 'ACTIVE') return null;
    if (account.role !== 'partner_admin' && account.role !== 'partner_member') return null;
    return { displayName: account.displayName, emailMasked: maskAdminEmail(account.email), role: account.role };
  }
}
