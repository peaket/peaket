'use client';

// 로그인이 필요한 경로 묶음(app/(request)/my·help/inquiries 레이아웃)이 감싼다. 비로그인이면 지금 주소를 next로 로그인 화면에 보낸다.
// 마이 티켓(캐시 화면)은 감싸지 않는다: 연결이 없어도 입장 QR을 보여야 하고, 그 화면이 스스로 비로그인을 로그인으로 보낸다.
import { type ReactNode, useEffect } from 'react';
import { ORIGINS } from '@/shared/config/origins';
import { loginHrefAfterRefresh } from '@/shared/lib/token-refresh';
import { memberGate } from './member-gate';
import { useFanSession } from './session';

const isPreview = (): boolean => typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('state');

export function MemberOnly({ children }: { children: ReactNode }) {
  const session = useFanSession();
  const gate = memberGate(session, { apiAvailable: ORIGINS.api !== '', preview: isPreview() });
  useEffect(() => {
    if (gate === 'login') window.location.replace(loginHrefAfterRefresh(`${window.location.pathname}${window.location.search}`));
  }, [gate]);
  // 숨기는 동안에도 아래 화면은 그대로 붙여 둔다(자기 데이터를 함께 받기 시작해 기다림이 겹친다)
  return (
    <div hidden={gate !== 'show'} aria-busy={gate === 'wait' ? true : undefined}>
      {children}
    </div>
  );
}
