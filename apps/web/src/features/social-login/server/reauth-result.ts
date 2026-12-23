// 재인증 결과의 모양과 결과 받기의 문제 답(docs/features/identity.md §7.1 ②~⑤). 팬(handlers.ts)과 현장 스태프(staff-login.ts, ADR-0541)가 함께 쓴다.
import type { IdentityClient, ReauthOp } from './identity-client.ts';
import type { Provider } from './providers.ts';
import { reauthStrength } from './reauth-strength.ts';

/** 재인증 결과 쿠키 안의 값(identity §7.1 ⑤) */
export type ReauthResult = { token: string; provider: Provider; strength: 'verified' | 'requested'; expiresAt: number } | { error: 'stale' | 'account-mismatch' | 'reverify-required' | 'failed' };

export const REAUTH_PROBLEM = {
  stale: { status: 409, type: 'reauth-stale', title: '제공자 계정에서 로그아웃한 뒤 다시 시도해 주세요' },
  'account-mismatch': { status: 409, type: 'reauth-account-mismatch', title: '지금 로그인한 계정과 다른 계정으로 다시 로그인했습니다' },
  'reverify-required': { status: 409, type: 'reauth-reverify-required', title: '휴대폰 본인확인을 다시 한 뒤 계속할 수 있습니다' },
  failed: { status: 409, type: 'reauth-failed', title: '다시 로그인하지 못했습니다. 다시 시도해 주세요' },
  missing: { status: 404, type: 'reauth-result-missing', title: '재인증 결과가 없습니다. 다시 로그인해 주세요' },
} as const;

/**
 * 제공자 콜백을 마친 뒤 강도를 판정하고 identity에서 재인증 토큰을 받는다(identity §7.1 ②③).
 * @throws identity에 닿지 못하거나 거절했을 때(grpc 오류). 부르는 쪽이 failed로 바꾼다
 */
export async function requestReauthToken(
  identity: Pick<IdentityClient, 'issueReauthToken'>,
  i: { sessionId: string; accountId: string; provider: Provider; claims: { sub: string; auth_time?: unknown; iat?: unknown }; startedAt: number; now: number; operation: ReauthOp; clientIp?: string; userAgent: string },
): Promise<ReauthResult> {
  const strength = reauthStrength(i.provider, i.claims, i.startedAt, i.now);
  if (strength === 'stale') return { error: 'stale' };
  const r = await identity.issueReauthToken({
    sessionId: i.sessionId,
    accountId: i.accountId,
    provider: i.provider,
    providerUserId: i.claims.sub,
    strength,
    operation: i.operation,
    ...(i.clientIp === undefined ? {} : { clientIp: i.clientIp }),
    userAgent: i.userAgent,
  });
  if (r.result === 'ACCOUNT_MISMATCH') return { error: 'account-mismatch' };
  if (r.result === 'REVERIFY_REQUIRED') return { error: 'reverify-required' };
  return { token: r.token, provider: i.provider, strength, expiresAt: r.expiresAt };
}
