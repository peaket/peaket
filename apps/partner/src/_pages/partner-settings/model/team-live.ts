// 팀 계정 실제 판의 화면 모델(d5 §6.1 ⑨, SCR-020, ADR-0519 결정 6).
import type { PartnerSessionSelf, PartnerTeamAccount } from '@peaket/api-client/model';
import { PARTNER_ROLE_LABEL } from '@/entities/partner-user';
import { kstStamp } from '@/shared/lib/kst';

export type TeamBadge = '활성' | '초대 대기' | '초대 만료' | '잠김';

/** 목록 한 줄. 시안과 실제 판이 같은 모양으로 그린다(ui/TeamList.tsx) */
export interface TeamRow {
  id: string;
  name: string;
  isMe: boolean;
  emailMasked: string;
  roleLabel: string;
  badges: readonly TeamBadge[];
  lastSeenAt: string;
}

const STATUS_LABEL = { ACTIVE: '활성', INVITED: '초대 대기', INVITE_EXPIRED: '초대 만료' } as const satisfies Record<NonNullable<PartnerTeamAccount['status']>, string>;

/**
 * 내 줄의 자리. 계약이 계정 ID를 주지 않아 이름과 가린 이메일로 견준다. 목록을 끝까지 읽었고 같은 줄이 하나일 때만 알 수 있다.
 * 내 표시 이름이 없으면 견줄 수 없다
 */
function myIndexOf(accounts: readonly PartnerTeamAccount[], me: PartnerSessionSelf | null, isComplete: boolean): number {
  if (!isComplete || !me?.displayName) return -1;
  const mine = accounts.flatMap((a, i) => (a.displayName === me.displayName && a.emailMasked === me.emailMasked ? [i] : []));
  return mine.length === 1 ? mine[0]! : -1;
}

export function teamRowsOf(accounts: readonly PartnerTeamAccount[], me: PartnerSessionSelf | null, isComplete: boolean): TeamRow[] {
  const mine = myIndexOf(accounts, me, isComplete);
  return accounts.map((a, i) => ({
    id: String(i),
    name: a.displayName?.trim() || '이름 없음',
    isMe: i === mine,
    emailMasked: a.emailMasked ?? '',
    roleLabel: a.role ? PARTNER_ROLE_LABEL[a.role] : '',
    badges: [...(a.status ? [STATUS_LABEL[a.status]] : []), ...(a.locked ? ['잠김' as const] : [])],
    lastSeenAt: a.lastLoginAt ? kstStamp(a.lastLoginAt) : '접속한 적 없음',
  }));
}
