'use client';
// SCR-017 계정 설정의 실제 흐름(⑦ 프로필·① 본인확인·④ 선택 동의, docs/features/identity.md §8 '계정 설정', FR-017, POL-019·023).
// - 프로필은 같은 사이트 요청 `GET /v1/identity/profile`로 읽는다. 응답이 `Cache-Control: no-store`라서 서버가 아니라 화면 스크립트가 읽는다
//   (docs/frontend.md §2.5, ADR-0202). 401(갱신 뒤에도)이면 로그인 화면으로, 5xx는 문의 번호와 [다시 시도], 오프라인은 끊김 안내다.
// - 선택 동의는 켜기 `PUT /v1/identity/consents/{kind}`, 끄기 `DELETE /v1/identity/consents/{kind}`다. 누르면 먼저 화면에 반영하고,
//   실패하면 이전 값으로 되돌린 뒤 오류 문구를 보인다. 저장 중에는 스위치를 꺼 연타를 막는다. 같은 판의 동의를 다시 보낸 200도 성공이다.
// - 닉네임과 저장된 예매자 정보는 `PATCH /v1/identity/profile`로 고치고 응답의 새 프로필을 그린다. 연락처는 본인확인으로만 바꾼다(ADR-0591).
// - 읽기와 저장은 entities/me/browser.ts에 있다. 이 파일은 늦게 싣는다(첫 화면 JS 예산, docs/frontend.md §5.8).
import { useEffect } from 'react';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS } from '@peaket/api-client/query';
import { getIdentityProviders } from '@peaket/api-client/endpoints/identity';
import { appealHref, useBookingRestriction } from '@/entities/booking-restriction/browser';
import { profileQuery, saveConsent, updateProfile } from '@/entities/me/browser';
import { readFan } from '@/shared/api';
import { WebQueryProvider } from '@/shared/api/query-client';
import { isUnauthorizedError } from '@/shared/api/refresh';
import { loginHrefAfterRefresh } from '@/shared/lib/token-refresh';
import { useOffline } from '@/shared/lib/use-offline';
import { consentFailure, consentValuesOf, EMPTY_PROFILE, loadFailure, profileSaveFailure, profileView, type OptionalConsentKind, type ProfileUpdate } from '../model/profile';
import { linkedProvidersOf, restrictionSummaryOf } from '../model/account-summary';
import { AccountView } from './AccountView';
import { HiddenReviews } from './HiddenReviews';

const SETTINGS_PATH = '/my/settings';

const providersQuery = queryOptions({
  queryKey: apiKey('/v1/identity/providers'),
  queryFn: ({ signal }) => readFan(() => getIdentityProviders({ signal })),
  ...FRESHNESS.account,
});

export function SettingsLive() {
  return (
    <WebQueryProvider>
      <Account />
    </WebQueryProvider>
  );
}

function Account() {
  const client = useQueryClient();
  const offline = useOffline();
  const { data, error, isFetching, refetch } = useQuery(profileQuery);
  const linked = useQuery(providersQuery);
  const restriction = useBookingRestriction(data !== undefined);
  const save = useMutation({ mutationFn: ({ kind, next }: { kind: OptionalConsentKind; next: boolean }) => saveConsent(client, kind, next) });
  const edit = useMutation({ mutationFn: (update: ProfileUpdate) => updateProfile(client, update) });

  // 401은 세션을 다시 확인한 뒤에도 401이다. 로그인 화면에서 돌아올 곳을 이 화면으로 둔다
  const isSignedOut = isUnauthorizedError(error) || isUnauthorizedError(save.error) || isUnauthorizedError(edit.error);
  useEffect(() => {
    if (isSignedOut) window.location.assign(loginHrefAfterRefresh(SETTINGS_PATH));
  }, [isSignedOut]);

  const profile = data ? profileView(data) : EMPTY_PROFILE;
  const values = consentValuesOf(data?.consents);
  // 누른 값을 먼저 보인다. 저장이 실패하면 받아 둔 값으로 돌아간다
  const saving = save.isPending ? save.variables : null;
  const failed = save.error && !isSignedOut ? { kind: save.variables.kind, ...consentFailure(save.error) } : null;

  const toggle = (kind: OptionalConsentKind, next: boolean): void => {
    if (!data || offline || save.isPending || values[kind] === next) return;
    save.mutate({ kind, next });
  };

  /** 성공하면 null, 실패하면 보일 글. 401이면 위의 효과가 로그인 화면으로 보낸다 */
  const saveProfile = async (update: ProfileUpdate): Promise<string | null> => {
    try {
      await edit.mutateAsync(update);
      return null;
    } catch (e) {
      return isUnauthorizedError(e) ? null : profileSaveFailure(e).text;
    }
  };

  return (
    <AccountView
      profile={profile}
      providerLabel={null}
      linkedProviders={linked.data ? linkedProvidersOf(linked.data.providers) : null}
      restriction={data ? restrictionSummaryOf(restriction, Date.now(), appealHref) : undefined}
      live
      consents={{
        board: { values: saving ? { ...values, [saving.kind]: saving.next } : values, saving: saving?.kind ?? null, error: failed },
        disabled: offline || !data,
        onToggle: toggle,
      }}
      editing={{ disabled: offline || !data, save: saveProfile, onContactVerified: () => void refetch() }}
      hiddenReviews={<HiddenReviews />}
      loading={!data && (isFetching || isSignedOut)}
      error={data || !error || isFetching || isSignedOut ? null : loadFailure(error)}
      offline={offline}
      onRetry={() => void refetch()}
    />
  );
}
