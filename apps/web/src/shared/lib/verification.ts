// 휴대폰 본인확인의 유효기간(ADR-0631): 마친 때부터 1년이고, 끝나는 시각은 서버가 준다. 프레임워크를 모르는 순수 함수만 둔다(node --test).
import { kstDate, parseTime } from './kst.ts';

/** 끝나기 전에 미리 알리는 기간 [가정](identity-svc의 알림과 같다) */
const RENEWAL_LEAD_MS = 30 * 86_400_000;

/** none 본인확인 전 · expired 유효기간이 지남 · soon 30일 안에 끝남 · valid 유효함 */
export type VerificationStatus = 'none' | 'expired' | 'soon' | 'valid';

/** 계정 요약(FanAccountSummary)과 프로필(IdentityProfile)이 함께 가진 칸 */
export interface VerificationLike {
  verified?: boolean;
  verificationExpiresAt?: string | null;
}

export interface Verification {
  status: VerificationStatus;
  /** 유효기간이 끝나는 한국 날짜 'YYYY-MM-DD'. 모르면 null */
  until: string | null;
}

/** 칸이 없는 응답(옛 서버)은 유효로 보고, null은 번호를 확인한 적이 없어 지난 것으로 본다 */
export function verificationOf(v: VerificationLike, now = Date.now()): Verification {
  if (v.verified !== true) return { status: 'none', until: null };
  if (v.verificationExpiresAt === undefined) return { status: 'valid', until: null };
  const expiresAt = parseTime(v.verificationExpiresAt);
  if (expiresAt === undefined) return { status: 'expired', until: null };
  const until = kstDate(expiresAt);
  if (expiresAt <= now) return { status: 'expired', until };
  return { status: expiresAt - now <= RENEWAL_LEAD_MS ? 'soon' : 'valid', until };
}

/** 지금 대기열에 들어갈 수 있는 본인확인인가 */
export const isVerificationUsable = ({ status }: Pick<Verification, 'status'>): boolean => status === 'valid' || status === 'soon';
