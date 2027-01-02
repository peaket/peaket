// 팬 계정 요약(GET /v1/identity/me, FanAccountSummary) → 화면 값(ADR-0202 결정 1·3). 순수 함수라 node --test가 바로 돌린다.
// 요청을 보낼 때에야 쓰므로 session.ts가 늦게 가져온다(첫 화면 JS 예산, docs/frontend.md §5.8). 묶음 입구(index.ts)로 내보내지 않는다.
import { isVerificationUsable, verificationOf, type VerificationLike } from '../../shared/lib/verification.ts';
import type { FanMember } from './session-model.ts';

/** 계약 FanAccountSummary 모양(api-client 생성 형식과 같다) */
export interface FanAccountSummaryLike extends VerificationLike {
  nickname?: string | null;
  signupCompleted?: boolean;
}

const PENDING_NAME = '회원';

const firstGrapheme = (s: string): string => {
  const seg = new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(s)[Symbol.iterator]().next();
  return seg.done ? '' : seg.value.segment;
};

export function toMember(s: FanAccountSummaryLike, now?: number): FanMember {
  const verification = verificationOf(s, now);
  const name = s.nickname ? s.nickname : PENDING_NAME;
  return {
    name,
    avatarText: firstGrapheme(name),
    verified: isVerificationUsable(verification),
    verification,
    signupCompleted: s.signupCompleted === true,
  };
}
