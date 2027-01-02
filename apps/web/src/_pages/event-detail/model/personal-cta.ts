// 공연 상세의 예매 버튼을 로그인·가입·본인확인 상태로 덮는 규칙(ADR-0202 결정 3). 순수 함수라 node --test가 바로 돌린다.
import type { FanSession } from '../../../entities/me/session-model.ts';

/** 개인 상태로 덮는 예매 단계: 로비 버튼 차례 기다림·로비 열림·오픈 뒤 진입(ADR-0202 결정 3) */
const ENTERABLE = new Set(['notYet', 'lobby', 'queue']);

/**
 * 공연 상세 ⑦ 버튼을 개인 상태로 덮을지(d5 §5.2 '비로그인'·'본인확인 필요').
 * login: [[ 로그인하고 입장 ]] · verify·reverify(유효기간 지남): [[ 휴대폰 본인확인 ]] · signup: [[ 가입을 마치고 입장 ]] [가정] · loading: 받기 전(뼈대) · null: 덮지 않는다.
 * 모를 때(unknown)는 덮지 않는다. 진입 경로가 로그인·본인확인을 다시 확인해 막는다(로비·대기열 401·403)
 */
export function personalCta(phase: string | undefined, s: FanSession): 'login' | 'verify' | 'reverify' | 'signup' | 'loading' | null {
  if (!phase || !ENTERABLE.has(phase)) return null;
  if (s.status === 'loading') return 'loading';
  if (s.status === 'guest') return 'login';
  if (s.status !== 'member') return null;
  if (!s.me.signupCompleted) return 'signup';
  if (s.me.verified) return null;
  return s.me.verification.status === 'expired' ? 'reverify' : 'verify';
}
