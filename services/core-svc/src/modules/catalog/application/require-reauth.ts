// 관제의 위험한 변경 앞에 두는 재인증 확인(guidelines §7). 거절은 403 reauth-required, 확인하지 못하면 503 reauth-unavailable이다.
import { ProblemError } from '@peaket/platform';
import type { ScaleChangeReauth } from '../domain/scale-change-reauth.js';

export async function requireReauth(reauth: ScaleChangeReauth, who: { reauthToken: string | undefined; accountId: string; sessionId: string }): Promise<void> {
  let passed: boolean;
  try {
    passed = await reauth.verify(who.reauthToken, { accountId: who.accountId, sessionId: who.sessionId });
  } catch (cause) {
    throw new ProblemError({ type: 'reauth-unavailable', status: 503, title: '재인증 검증기를 쓸 수 없습니다', retryAfterSeconds: 5, cause });
  }
  if (!passed) throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
}
