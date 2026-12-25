'use client';
// 파트너 셸(ds PartnerShell)에 지금 경로·계정·테마·셸 단위 상태를 잇는다. (console) 경로 묶음의 레이아웃이 감싼다.
// - 실제 화면(?state= 없음): 로그인한 계정을 서버에서 읽어 그리고 아래 화면과 나눠 쓴다. 로그아웃은 서버 세션을 끝낸다(ADR-0508).
//   알림함은 서버의 알림을 읽는다(use-inbox, ADR-0509). 긴급 공지는 1분 조회에 실려 와 팝업으로 뜬다(use-urgent-notice, ADR-0518). 유휴 시계로 경고하고, 만료되면 로그인 화면으로 보낸다(use-idle-guard, ADR-0505 결정 4).
//   비밀번호를 바꿔야 하는 세션이면 셸과 화면을 가리고 카드만 보인다(use-password-gate, ADR-0519). 유휴 시계는 그동안에도 돌고, 경고는 카드 위에 그린다.
// - 시안(?state=): 고정 값을 그리고 서버를 부르지 않는다. 셸이 맡는 상태는 '메뉴 열림'(서랍) · '긴급 공지 팝업' ·
//   '유휴 만료 2분 전 경고' · '유휴 만료'이고, 역할은 ?role=member 또는 실무자 상태다.
import { usePathname, useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { useIdentityEpoch } from '@peaket/api-client/query/use-identity-epoch';
import { focusManager, QueryClientProvider } from '@tanstack/react-query';
import { IdleWarning, PartnerShell, type PartnerNavKey } from '@peaket/ds/PartnerShell';
import { stellaOrg } from '@/entities/partner-org';
import { me } from '@/entities/partner-user';
import { PartnerAccountProvider, usePartnerAccount } from '@/entities/partner-session';
import { notifications, urgentNotice, urgentPopupOf } from '@/entities/notification';
import { partnerQueryClient } from '@/shared/api/query-client';
import { routes } from '@/shared/config/routes';
import { readParam, resolveRole } from '@/shared/lib/preview';
import { renderNextLink } from '@/shared/ui/link';
import { useIdleGuard } from './use-idle-guard';
import { useInbox } from './use-inbox';
import { useLogout } from './use-logout';
import { usePasswordGate } from './use-password-gate';
import { useUrgentNotice } from './use-urgent-notice';

// 첫 화면에 필요 없는 것은 붙은 뒤에 싣는다(첫 화면 JS 예산, docs/frontend.md §5.8)
const MustChangePasswordCard = dynamic(() => import('@/features/change-password').then((m) => m.MustChangePasswordCard), { ssr: false });
const Toaster = dynamic(() => import('@peaket/ds/Toast').then((m) => m.Toaster), { ssr: false });

function navKey(pathname: string): PartnerNavKey | null {
  if (pathname.startsWith('/events')) return 'events';
  if (pathname.startsWith('/products')) return 'products';
  if (pathname.startsWith('/settings/account')) return 'account';
  if (pathname.startsWith('/settings/seller')) return 'seller';
  if (pathname.startsWith('/settings/payout')) return 'payout';
  if (pathname.startsWith('/settings/team')) return 'team';
  if (pathname.startsWith('/settings/webhooks')) return 'webhooks';
  return null;
}

/** 유휴 만료 뒤 '보던 화면' 이름 */
function screenName(key: PartnerNavKey | null): string {
  switch (key) {
    case 'events':
      return '공연 관리';
    case 'products':
      return '상품';
    case 'account':
      return '내 계정';
    case 'seller':
      return '판매자 정보';
    case 'payout':
      return '정산 계좌';
    case 'team':
      return '팀 계정';
    case 'webhooks':
      return '웹훅';
    default:
      return '이 화면';
  }
}

const HREFS = {
  home: routes.home(),
  events: routes.events(),
  products: routes.products(),
  account: routes.settingsAccount(),
  seller: routes.settingsSeller(),
  payout: routes.settingsPayout(),
  team: routes.settingsTeam(),
  webhooks: routes.settingsWebhooks(),
  logout: routes.login(),
  inbox: routes.events(),
};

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
  const { view, retry } = usePartnerAccount();
  const { status: logoutStatus, onLogout } = useLogout();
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
          <Toaster />
        </PartnerShell>
      </div>
    </>
  );
}

function PreviewShell({ state, children }: { state: string; children: ReactNode }) {
  // 겹침 상태가 바뀌면 셸을 새로 그려 처음 열린 모양을 맞춘다
  const overlay = ['유휴 만료 2분 전 경고', '유휴 만료', '메뉴 열림', '긴급 공지 팝업'].includes(state) ? state : null;
  return (
    <PreviewOverlayShell key={overlay} overlay={overlay}>
      {children}
    </PreviewOverlayShell>
  );
}

/** 겹침 상태 하나가 처음부터 열린 시안 셸 */
function PreviewOverlayShell({ overlay, children }: { overlay: string | null; children: ReactNode }) {
  const sp = useSearchParams() ?? undefined;
  const current = navKey(usePathname() ?? '/');
  const [isUrgentOpen, setIsUrgentOpen] = useState(overlay === '긴급 공지 팝업');
  return (
    <PartnerShell
      orgName={stellaOrg.name}
      userName={me.displayName}
      avatarText={me.avatarText}
      role={resolveRole(sp)}
      current={current}
      hrefs={HREFS}
      inbox={{ items: notifications }}
      dark={readParam(sp, 'theme') === 'dark'}
      defaultMenuOpen={overlay === '메뉴 열림'}
      idle={overlay === '유휴 만료 2분 전 경고' ? 'warning' : overlay === '유휴 만료' ? 'expired' : null}
      idleReturnName={screenName(current)}
      urgentNotice={isUrgentOpen ? urgentNotice : null}
      onUrgentClose={() => setIsUrgentOpen(false)}
      renderLink={renderNextLink}
    >
      {children}
    </PartnerShell>
  );
}
