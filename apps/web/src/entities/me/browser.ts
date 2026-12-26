// 내 프로필의 서버 값(GET /v1/identity/profile). 이름·연락처·동의가 들어 있어 화면을 떠나면 버린다. 브라우저에서만 돌고 화면은 늦게 가져온다.
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS, lateSource, type LateSource } from '@peaket/api-client/query';
import { deleteIdentityConsent, getIdentityProfile, putIdentityConsent, updateIdentityProfile } from '@peaket/api-client/endpoints/identity';
import type { IdentityConsent } from '@peaket/api-client/model';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readFan } from '@/shared/api';
import { webQueryClient } from '@/shared/api/query-client';
import { contactPhoneStateOf, type ContactPhoneState } from './contact-model';

export const profileQuery = queryOptions({
  queryKey: apiKey('/v1/identity/profile'),
  queryFn: ({ signal }) => readFan(() => getIdentityProfile({ signal })),
  ...FRESHNESS.account,
  gcTime: 0,
});

/** 주문서가 늦게 듣는 연락처(useLateQuery). 쓰던 결제를 흔들지 않게 창을 오갈 때는 다시 묻지 않는다 */
export const lateContactPhone = (): LateSource<ContactPhoneState> =>
  lateSource(webQueryClient(), { ...profileQuery, select: ({ phoneMasked }) => contactPhoneStateOf(phoneMasked), refetchOnWindowFocus: false, refetchOnReconnect: false });

export const refreshProfile = (): Promise<void> => webQueryClient().refetchQueries({ queryKey: profileQuery.queryKey });

/** 선택 동의를 켜거나 끈다. 같은 판의 동의를 다시 보내도 성공이다(멱등) */
export async function saveConsent(client: QueryClient, kind: Parameters<typeof putIdentityConsent>[0], on: boolean): Promise<void> {
  const saved: IdentityConsent | null = on ? await readFan(() => putIdentityConsent(kind)) : (await readFan(() => deleteIdentityConsent(kind)), null);
  // 저장 전에 떠난 읽기가 옛 값으로 덮지 않게 먼저 끊는다
  await client.cancelQueries({ queryKey: profileQuery.queryKey });
  client.setQueryData(profileQuery.queryKey, (old) => {
    if (!old) return old;
    const others = old.consents.filter((consent) => consent.kind !== kind);
    return {
      ...old,
      consents: saved ? [...others, saved] : others,
      // 휴대폰 번호 수집을 철회하면 서버가 계정의 번호도 비운다(openapi DELETE)
      ...(kind === 'PRIVACY_PHONE' && !on ? { phoneMasked: null } : {}),
    };
  });
}

/** 닉네임이나 저장된 예매자 정보를 고친다. 서버의 답이 새 프로필이라 다시 묻지 않는다(ADR-0591) */
export async function updateProfile(client: QueryClient, update: Parameters<typeof updateIdentityProfile>[0]): Promise<void> {
  const updated = await readFan(() => updateIdentityProfile(update));
  await client.cancelQueries({ queryKey: profileQuery.queryKey });
  client.setQueryData(profileQuery.queryKey, updated);
}
