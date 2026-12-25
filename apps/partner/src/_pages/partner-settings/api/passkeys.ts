// 내 패스키의 목록·등록·지우기 호출(openapi /v1/partner/auth/passkeys·/passkey-registrations, POL-020, ADR-0206).
// 재인증 토큰은 X-Reauth-Token 머리로만 보낸다. 서버는 토큰을 맞든 틀리든 한 번만 받으므로 다시 하려면 재인증부터다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { AdminPasskeyList, AdminPasskeyRegistration } from '@peaket/api-client/model';
import { queryOptions } from '@tanstack/react-query';

const TIMEOUT_MS = 20_000;

export const passkeysQuery = queryOptions({
  queryKey: apiKey('/v1/partner/auth/passkeys'),
  queryFn: async ({ signal }) => {
    const { partnerApi, OPERATIONS } = await import('@/shared/api');
    return partnerApi().request<AdminPasskeyList>(OPERATIONS.getPartnerAuthPasskeys, { signal });
  },
  select: ({ items }) => items ?? [],
  ...FRESHNESS.account,
});

/** 등록 시작 → 브라우저의 패스키 창 → 등록 마치기. name이 null이면 서버가 이름을 붙인다 */
export async function registerPasskey(reauthToken: string, name: string | null): Promise<void> {
  const [{ partnerApi, OPERATIONS }, { createPasskey }] = await Promise.all([import('@/shared/api'), import('@/shared/api/passkey-registration')]);
  const { registrationId, publicKey } = await partnerApi().request<AdminPasskeyRegistration>(OPERATIONS.createPartnerAuthPasskeyRegistration, {
    headers: { 'X-Reauth-Token': reauthToken },
    timeoutMs: TIMEOUT_MS,
  });
  const credential = await createPasskey(publicKey);
  await partnerApi().request(OPERATIONS.createPartnerAuthPasskey, { body: { registrationId, credential, ...(name === null ? {} : { name }) }, timeoutMs: TIMEOUT_MS });
}

export async function deletePasskey(passkeyId: string, reauthToken: string): Promise<void> {
  const { partnerApi, OPERATIONS } = await import('@/shared/api');
  await partnerApi().request(OPERATIONS.deletePartnerAuthPasskey, { params: { passkeyId }, headers: { 'X-Reauth-Token': reauthToken }, timeoutMs: TIMEOUT_MS });
}
