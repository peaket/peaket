'use client';

// 계정 연락처(등록한 휴대폰 번호의 가린 값) 읽기(ADR-0503). 주문서 두 곳(SCR-011·015)이 같이 쓴다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ORIGINS } from '@/shared/config/origins';
import { type ContactPhoneState, contactPhoneStateOf } from './contact-model';

async function loadProfileApi() {
  const [identity, api] = await Promise.all([import('@peaket/api-client/endpoints/identity'), import('@/shared/api')]);
  api.ensureBrowserApi();
  return { getIdentityProfile: identity.getIdentityProfile, withFanRefresh: api.withFanRefresh };
}

/**
 * 계정 연락처 상태. API 출처가 없으면(상태 미리보기) initial을 그대로 쓴다.
 * reload: 인증을 마쳤거나 주문이 contact-required로 거절됐을 때 다시 읽는다
 */
export function useAccountContact(initial: ContactPhoneState = { kind: 'loading' }): { state: ContactPhoneState; reload: () => void } {
  const [state, setState] = useState<ContactPhoneState>(initial);
  const seq = useRef(0);
  const reload = useCallback(() => {
    if (!ORIGINS.api) return;
    const mine = ++seq.current;
    setState((s) => (s.kind === 'ready' ? s : { kind: 'loading' }));
    void (async () => {
      try {
        const { getIdentityProfile, withFanRefresh } = await loadProfileApi();
        const r = await withFanRefresh(() => getIdentityProfile());
        if (mine === seq.current) setState(contactPhoneStateOf((r.data as { phoneMasked?: unknown }).phoneMasked));
      } catch {
        if (mine === seq.current) setState({ kind: 'error' });
      }
    })();
  }, []);
  useEffect(() => {
    reload();
  }, [reload]);
  return { state, reload };
}
