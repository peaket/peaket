'use client';
// SCR-017 계정 설정의 실제 흐름(⑦ 프로필·① 본인확인·④ 선택 동의, docs/features/identity.md §8 '계정 설정', FR-017, POL-019·023).
// - 프로필은 같은 사이트 요청 `GET /v1/identity/profile`로 읽는다. 응답이 `Cache-Control: no-store`라서 서버가 아니라 화면 스크립트가 읽는다
//   (docs/frontend.md §2.5, ADR-0202). 401(갱신 뒤에도)이면 로그인 화면으로, 5xx는 문의 번호와 [다시 시도], 오프라인은 끊김 안내다.
// - 선택 동의는 켜기 `PUT /v1/identity/consents/{kind}`, 끄기 `DELETE /v1/identity/consents/{kind}`다. 누르면 먼저 화면에 반영하고,
//   실패하면 이전 값으로 되돌린 뒤 오류 문구를 보인다. 저장 중에는 스위치를 꺼 연타를 막는다. 같은 판의 동의를 다시 보낸 200도 성공이다.
// - 닉네임과 저장된 예매자 정보는 `PATCH /v1/identity/profile`로 고치고 응답의 새 프로필을 그린다. 연락처는 본인확인으로만 바꾼다(ADR-0591).
// - api-client(실행부·작업 서술 표·호출 함수)는 늦게 가져온다(첫 화면 JS 예산, docs/frontend.md §5.8).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { isUnauthorizedError } from '@/shared/api/refresh';
import { ORIGINS } from '@/shared/config/origins';
import { loginHrefAfterRefresh } from '@/shared/lib/token-refresh';
import {
  consentBoardFrom,
  consentFailure,
  EMPTY_PROFILE,
  isConsentSaved,
  loadFailure,
  MISSING,
  profileSaveFailure,
  profileView,
  withConsentFailure,
  withConsentStart,
  withConsentSuccess,
  type ConsentBoard,
  type OptionalConsentKind,
  type ProfileUpdate,
  type ProfileView,
} from '../model/profile';
import { AccountView } from './AccountView';

const SETTINGS_PATH = '/my/settings';

async function loadApi() {
  const [identity, api] = await Promise.all([import('@peaket/api-client/endpoints/identity'), import('@/shared/api')]);
  api.ensureBrowserApi();
  return { ...identity, withFanRefresh: api.withFanRefresh };
}

type Load = { kind: 'loading' } | { kind: 'ready'; profile: ProfileView } | { kind: 'error'; text: string; traceId?: string };

const subscribeOnline = (cb: () => void) => {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
};

/** 연결이 끊겼는가(서버가 그릴 때와 첫 그리기는 연결된 것으로 본다) */
function useOffline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => !navigator.onLine,
    () => false,
  );
}

export function SettingsLive({ restricted }: { restricted: boolean }) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [board, setBoard] = useState<ConsentBoard>(() => consentBoardFrom([]));
  const offline = useOffline();
  const mounted = useRef(true);
  /** 저장 중인 종류. 다시 그리기 전에 두 번째 누름을 막는다 */
  const busy = useRef<OptionalConsentKind | null>(null);
  /** 마지막으로 그린 board. 이벤트 처리기가 같은 값 위에서 시작하게 한다 */
  const boardRef = useRef(board);
  boardRef.current = board;

  const fetchProfile = useCallback(async () => {
    if (!ORIGINS.api) {
      setLoad({ kind: 'error', text: '지금은 계정 정보를 불러올 수 없습니다. 잠시 뒤 다시 시도해 주세요' });
      return;
    }
    setLoad({ kind: 'loading' });
    try {
      const { withFanRefresh, getIdentityProfile } = await loadApi();
      const r = await withFanRefresh(() => getIdentityProfile());
      if (!mounted.current) return;
      setLoad({ kind: 'ready', profile: profileView(r.data) });
      setBoard(consentBoardFrom(r.data.consents));
    } catch (e) {
      if (!mounted.current) return;
      const f = loadFailure(e);
      if (f.kind === 'login' || isUnauthorizedError(e)) {
        // 401은 세션을 다시 확인한 뒤에도 401이다. 로그인 화면에서 돌아올 곳을 이 화면으로 둔다
        window.location.assign(loginHrefAfterRefresh(SETTINGS_PATH));
        return;
      }
      setLoad({ kind: 'error', text: f.text, ...(f.traceId ? { traceId: f.traceId } : {}) });
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void fetchProfile();
    return () => {
      mounted.current = false;
    };
  }, [fetchProfile]);

  // 끊겼다가 연결되면 읽지 못한 프로필을 스스로 다시 읽는다(연결 안내만 남기고 멈추지 않는다)
  const wasOffline = useRef(offline);
  useEffect(() => {
    if (wasOffline.current && !offline && load.kind === 'error') void fetchProfile();
    wasOffline.current = offline;
  }, [offline, load.kind, fetchProfile]);

  const toggle = useCallback(async (kind: OptionalConsentKind, next: boolean) => {
    const current = boardRef.current;
    if (load.kind !== 'ready' || offline || busy.current !== null || current.saving !== null || current.values[kind] === next) return;
    const previous = current.values[kind];
    busy.current = kind;
    setBoard((b) => withConsentStart(b, kind, next));
    try {
      const { withFanRefresh, putIdentityConsent, deleteIdentityConsent } = await loadApi();
      // 같은 판의 동의를 다시 보내면 서버가 200으로 답한다(멱등). 200도 저장 성공이다
      const r = next
        ? await withFanRefresh(() => putIdentityConsent(kind))
        : await withFanRefresh(() => deleteIdentityConsent(kind));
      const failure = isConsentSaved(r.status) ? null : consentFailure({ status: r.status });
      if (failure?.kind === 'login') {
        window.location.assign(loginHrefAfterRefresh(SETTINGS_PATH));
        return;
      }
      if (failure) setBoard((b) => withConsentFailure(b, kind, previous, failure.text, failure.traceId));
      else {
        setBoard((b) => withConsentSuccess(b, kind));
        // 휴대폰 번호 수집을 철회하면 서버가 계정의 번호도 비운다(openapi DELETE). 가린 연락처도 곧바로 지운다
        if (kind === 'PRIVACY_PHONE' && !next) setLoad((l) => (l.kind === 'ready' ? { kind: 'ready', profile: { ...l.profile, phoneMasked: MISSING } } : l));
      }
    } catch (e) {
      const f = consentFailure(e);
      if (f.kind === 'login' || isUnauthorizedError(e)) {
        window.location.assign(loginHrefAfterRefresh(SETTINGS_PATH));
        return;
      }
      // 실패하면 낙관적으로 바꾼 값을 되돌리고 그 줄에 오류 문구를 남긴다
      setBoard((b) => withConsentFailure(b, kind, previous, f.text, f.traceId));
    } finally {
      busy.current = null;
    }
  }, [offline, load.kind]);

  /** 성공하면 null, 실패하면 보일 글 */
  const saveProfile = useCallback(async (update: ProfileUpdate): Promise<string | null> => {
    try {
      const { withFanRefresh, updateIdentityProfile } = await loadApi();
      const r = await withFanRefresh(() => updateIdentityProfile(update));
      setLoad({ kind: 'ready', profile: profileView(r.data) });
      return null;
    } catch (e) {
      const f = profileSaveFailure(e);
      if (f.kind === 'login' || isUnauthorizedError(e)) {
        window.location.assign(loginHrefAfterRefresh(SETTINGS_PATH));
        return null;
      }
      return f.text;
    }
  }, []);

  return (
    <AccountView
      profile={load.kind === 'ready' ? load.profile : EMPTY_PROFILE}
      verified={load.kind === 'ready' && load.profile.verified}
      providerLabel={null}
      restricted={restricted}
      live
      consents={{
        board,
        disabled: offline || load.kind !== 'ready',
        onToggle: (kind, next) => void toggle(kind, next),
      }}
      editing={{ disabled: offline || load.kind !== 'ready', save: saveProfile, onContactVerified: () => void fetchProfile() }}
      loading={load.kind === 'loading'}
      error={load.kind === 'error' ? { text: load.text, ...(load.traceId ? { traceId: load.traceId } : {}) } : null}
      offline={offline}
      onRetry={() => void fetchProfile()}
    />
  );
}
