// 계정 시간 잠금의 본인 해제 호출(openapi POST /v1/partner/auth/unlocks·/unlock-links, auth-controls §3.3).
// 링크 토큰·코드·이메일은 본문에만 싣는다. 실행부는 늦게 가져온다(첫 화면 JS 예산, docs/frontend.md §5.8).
import type { AdminUnlockCreate } from '@peaket/api-client/model';

const TIMEOUT_MS = 20_000;

export async function unlockAccount(body: AdminUnlockCreate): Promise<void> {
  const { partnerApi, OPERATIONS } = await import('@/shared/api');
  await partnerApi().request(OPERATIONS.createPartnerAuthUnlock, { body, timeoutMs: TIMEOUT_MS });
}

/** 202는 계정이 있는지와 상관없이 온다. 화면도 알리지 않는다(auth-controls §2.2) */
export async function resendUnlockLink(email: string): Promise<void> {
  const { partnerApi, OPERATIONS } = await import('@/shared/api');
  await partnerApi().request(OPERATIONS.createPartnerAuthUnlockLink, { body: { email }, timeoutMs: TIMEOUT_MS });
}
