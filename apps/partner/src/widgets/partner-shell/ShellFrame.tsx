'use client';
// 파트너 셸(ds PartnerShell)에 지금 경로·계정·테마·셸 단위 상태를 잇는다. (console) 경로 묶음의 레이아웃이 감싼다.
// - 실제 화면(?state= 없음): 로그인한 계정을 서버에서 읽어 그리고 아래 화면과 나눠 쓴다. 로그아웃은 서버 세션을 끝낸다(ADR-0508).
//   알림함은 서버의 알림을 읽는다(use-inbox, ADR-0509). 긴급 공지는 1분 조회에 실려 와 팝업으로 뜬다(use-urgent-notice, ADR-0518). 유휴 시계로 경고하고, 만료되면 로그인 화면으로 보낸다(use-idle-guard, ADR-0505 결정 4).
//   비밀번호를 바꿔야 하는 세션이면 셸과 화면을 가리고 카드만 보인다(use-password-gate, ADR-0519). 유휴 시계는 그동안에도 돌고, 경고는 카드 위에 그린다.
// - 시안(?state=): 고정 값을 그리고 서버를 부르지 않는다. 셸이 맡는 상태는 '메뉴 열림'(서랍) · '긴급 공지 팝업' ·
//   '유휴 만료 2분 전 경고' · '유휴 만료'이고, 역할은 ?role=member 또는 실무자 상태다.
import { usePathname, useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { Fragment, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useIdentityEpoch } from '@peaket/api-client/query/use-identity-epoch';
import { focusManager, QueryClientProvider } from '@tanstack/react-query';
import { IdleWarning, PartnerShell } from '@peaket/ds/PartnerShell';
import { toastStore } from '@peaket/ds/Toast';
import { PartnerAccountProvider, usePartnerAccount } from '@/entities/partner-session';
import { urgentPopupOf } from '@/entities/notification';
import { partnerQueryClient } from '@/shared/api/query-client';
import { readParam } from '@/shared/lib/preview';
import { renderNextLink } from '@/shared/ui/link';
import { HREFS, navKey, screenName } from './nav';
import { useIdleGuard } from './use-idle-guard';
import { useInbox } from './use-inbox';
import { useLogout } from './use-logout';
import { usePasswordGate } from './use-password-gate';
import { useUrgentNotice } from './use-urgent-notice';

// 첫 화면에 필요 없는 것은 붙은 뒤에 싣는다(첫 화면 JS 예산, docs/frontend.md §5.8)
const MustChangePasswordCard = dynamic(() => import('@/features/change-password').then((m) => m.MustChangePasswordCard), { ssr: false });
// 시안 셸과 견본 자료는 ?state=로 열 때만 싣는다. 실제 화면은 쓰지 않는다
const PreviewShell = dynamic(() => import('./PreviewShell').then((m) => m.PreviewShell));
const Toaster = dynamic(() => import('@peaket/ds/Toast').then((m) => m.Toaster), { ssr: false });

/** 토스트 자리를 싣는 때. 화면을 붙이는 동안 부르면 그 왕복이 첫 화면의 글이 뜨는 때를 늦춘다 */
const TOASTER_DELAY_MS = 1_000;
const hasToast = () => toastStore.getSnapshot().length > 0;
const noToast = () => false;

/** 첫 화면이 뜬 뒤에 싣는 토스트 자리. 그 전에 토스트가 나오면 바로 싣는다 */
function LateToaster() {
  const [isDue, setIsDue] = useState(false);
  const isNeeded = useSyncExternalStore(toastStore.subscribe, hasToast, noToast);
  useEffect(() => {
    if (isNeeded) return setIsDue(true);
    const timer = setTimeout(() => setIsDue(true), TOASTER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [isNeeded]);
  return isDue ? <Toaster /> : null;
}

export function ShellFrame({ children }: { children: ReactNode }) {
  const [queryClient] = useState(partnerQueryClient);
  const state = readParam(useSearchParams() ?? undefined, 'state');
  if (state !== undefined) return <PreviewShell state={state}>{children}</PreviewShell>;
  return (
    <QueryClientProvider client={queryClient}>
      <PartnerAccountProvider>
        <LiveShell>{children}</LiveShell>
      </PartnerAccountProvider>
    </QueryClientProvider>
  );
}

function LiveShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '/';
  const current = navKey(pathname);
  const dark = readParam(useSearchParams() ?? undefined, 'theme') === 'dark';
  const { view, session, retry } = usePartnerAccount();
  const { status: logoutStatus, onLogout } = useLogout(session.status === 'ready' ? session.value.accountKey : null);
  // 로그아웃이 끝나 화면을 떠나는 중에는 유휴 시계가 다른 주소로 보내지 않게 멈춘다
  const loggedOut = logoutStatus === 'done';
  const idle = useIdleGuard(!loggedOut);
  // 다른 사람으로 바뀌면 화면을 새로 그린다(앞 사람의 값과 쓰던 글이 남지 않게)
  const personNo = useIdentityEpoch();
  const { mustChangePassword, pageNo, onChanged } = usePasswordGate(pathname, retry);
  useEffect(() => {
    // 카드에 가려진 화면은 숨긴 탭과 같다. 비밀번호를 바꿀 때까지 어느 읽기든 403이라 주기와 창 초점으로 되풀이하지 않는다
    focusManager.setFocused(mustChangePassword ? false : undefined);
    return () => focusManager.setFocused(undefined);
  }, [mustChangePassword]);
  // 로그아웃을 보내는 동안 온 401이 로그인 주소를 바꾸지 않게 알림 조회도 멈춘다
  const isLeaving = logoutStatus === 'pending' || loggedOut;
  const { inbox, urgent, markRead } = useInbox(!isLeaving && !mustChangePassword);
  const { shown: urgentShown, close: closeUrgent } = useUrgentNotice(isLeaving ? null : urgent, markRead);
  return (
    <>
      {/* 카드가 문서에서 먼저라, '본문으로 건너뛰기'가 가려진 셸이 아니라 카드로 간다 */}
      {mustChangePassword ? (
        <MustChangePasswordCard
          dark={dark}
          onChanged={onChanged}
          onLogout={onLogout}
          isLoggingOut={isLeaving}
          hasLogoutFailed={logoutStatus === 'failed'}
          overlay={idle.warning ? <IdleWarning onContinue={idle.onContinue} /> : null}
        />
      ) : null}
      {/* 쓰던 글을 잃지 않게 셸과 화면은 지우지 않고 가린다 */}
      <div style={{ display: mustChangePassword ? 'none' : 'contents' }}>
        <PartnerShell
          orgName={view.companyName}
          userName={view.name}
          // 이름이 없어 이메일을 이름 자리에 썼으면 같은 글을 두 번 보이지 않는다
          userEmail={view.emailMasked === view.name ? null : view.emailMasked}
          avatarText={view.avatarText}
          role={view.role}
          accountStatus={view.status}
          onAccountRetry={retry}
          logout={{ status: loggedOut ? 'pending' : logoutStatus, onLogout }}
          current={current}
          hrefs={HREFS}
          inbox={inbox}
          dark={dark}
          idle={idle.warning && !mustChangePassword ? 'warning' : null}
          onIdleContinue={idle.onContinue}
          idleReturnName={screenName(current)}
          urgentNotice={urgentShown && !isLeaving ? urgentPopupOf(urgentShown) : null}
          onUrgentClose={closeUrgent}
          renderLink={renderNextLink}
        >
          <Fragment key={`${pageNo}:${personNo}`}>{children}</Fragment>
          <LateToaster />
        </PartnerShell>
      </div>
    </>
  );
}
