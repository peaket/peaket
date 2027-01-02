// 로그인한 팬의 상태와 화면 값(ADR-0202 결정 1·2). 모든 화면의 첫 JS에 들어가므로 형식과 셸 머리의 값만 둔다.
// 서버 답을 화면 값으로 바꾸는 것은 member.ts(늦게 가져온다), 예매 버튼을 덮는 규칙은 공연 상세의 personal-cta.ts다(docs/frontend.md §5.8).
import type { Verification } from '../../shared/lib/verification.ts';

export interface FanMember {
  /** 표시 이름(닉네임, 가입을 마치기 전이면 '회원') */
  name: string;
  avatarText: string;
  /** 지금 유효한 본인확인이 있다(유효기간이 지났으면 false, ADR-0631) */
  verified: boolean;
  verification: Verification;
  signupCompleted: boolean;
}

/**
 * loading: 받기 전 · guest: 401(갱신 뒤에도) 또는 API 출처가 없는 실행 · unknown: 5xx·연결 실패로 모름 · member: 로그인한 팬
 */
export type FanSession = { status: 'loading' } | { status: 'guest' } | { status: 'unknown' } | { status: 'member'; me: FanMember };

/** 셸 머리 사용자: undefined는 받기 전(계정 자리를 빈자리로), null은 [로그인] */
export function shellUserOf(s: FanSession): { name: string; avatarText: string; verified: boolean } | null | undefined {
  if (s.status === 'loading') return undefined;
  if (s.status !== 'member') return null;
  const { name, avatarText, verified } = s.me;
  return { name, avatarText, verified };
}
