'use client';
// 실제 데이터 화면의 관리자 전용 판정(d5 §3.2, ADR-0508 결정 3). 역할은 셸이 읽은 내 세션에서 온다(주소의 ?role=을 보지 않는다).
import { usePartnerAccount } from '@/entities/partner-session';
import { isPartnerAdminRequired } from '@/shared/api/problem';

export interface AdminGate {
  /** 관리자 전용 버튼을 끌 때인가. 역할을 모르면 false다(관리자 화면을 그리고 서버의 403에 맡긴다) */
  isMember: boolean;
  /** 역할을 읽는 중이다. 관리자 전용 읽기는 이때 미룬다 */
  pending: boolean;
  /** 관리자 전용 요청의 오류를 넘긴다. 역할 거절이면 버튼을 끄고 true를 돌려준다. 그 밖(재인증이 끝난 403 등)은 그대로 둔다 */
  noteRefusal: (error: unknown) => boolean;
}

export function useAdminGate(): AdminGate {
  const { session, adminRefused, markAdminRefused } = usePartnerAccount();
  return {
    isMember: adminRefused || (session.status === 'ready' && session.value.role === 'partner_member'),
    pending: session.status === 'loading',
    noteRefusal: (error) => {
      if (!isPartnerAdminRequired(error)) return false;
      markAdminRefused();
      return true;
    },
  };
}
