'use client';
// 소비자 웹 셸 감싸개: ds WebShell(CMP-065 web-default·web-focus·web-staff·로고만)에 Next.js Link·라우터, 로그인 상태,
// 장르 목록, 자동완성 출처·최근 검색어(search-source, HOT-313), 토스트를 넣는다. 서버 페이지는 직렬화되는 값(문자열·불리언·객체·ReactNode)만 넘긴다.
// 로그인 상태(ADR-0202 결정 2, HOT-321): guest·user를 넘기지 않으면 화면 스크립트가 팬 계정 요약(GET /v1/identity/me)을 받아 고른다.
// 받기 전에는 머리의 계정 자리가 빈자리다. guest(로그인 화면처럼 늘 로그인 전 모양)와 user(아직 데이터에 잇지 않은 화면의 목업)는 그대로 따른다.
// 로그아웃(ADR-0363 결정 8, docs/frontend.md §5.14.4): 대화상자의 [로그아웃]이 정리 루틴(features/session-cleanup)을 부른다.
// 웹 푸시 해제 DELETE를 먼저 → 저장물 지우기 → ('이 기기의 티켓 QR도 지우기'를 골랐으면) 월렛 → 다른 탭에 logout → 같은 출처 fetch POST /logout.
// 이동이나 2xx면 홈으로, 503·연결 실패면 대화상자 안에 다시 시도를 안내한다. 다른 탭의 logout을 받으면 저장물을 지우고 로그인 화면으로 간다.
// 로그인한 셸이 그려지면 웹 푸시 구독을 지금 계정에 다시 묶는다(권한을 묻지 않는다, §4.2.4). 둘 다 늦게 싣는다(첫 JS에 넣지 않는다).
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  WebShell,
  WebShellOfflineBanner,
  type WebNavKey,
  type WebSearchPopup,
  type WebShellFocusInfo,
  type WebShellNotifications,
  type WebShellOverlay,
  type WebShellStaffInfo,
} from '@peaket/ds/WebShell';
import { shellUserOf, useFanSession, type MeSummary } from '@/entities/me';
// 셸 묶음에는 작은 로더만 든다(월렛 등록이 있을 때만 토스트 모듈을 늦게 불러온다, HOT-390)
import { WalletUpdateLoader } from '@/features/wallet-device-key/ui/WalletUpdateLoader';
import { GENRES, searchHref } from '@/shared/config/genres';
import { LOCALE_HOMES } from '@/shared/i18n/locale-cookie';
import { useLocale } from '@/shared/i18n/jsx/host';
import { useThemeMode } from '@/shared/lib/theme';
import { lazyPart } from '@/shared/lib/lazy-part';
import { nextTask } from '@/shared/lib/next-task';
import { ToastProvider, useToast } from '@/shared/ui/toast';
import { useShopCartCount } from './model/cart-count';
import { useRecentSearches, useSuggestionSource } from './search-source';

/** 머리 알림은 로그인한 뒤에만 쓴다. 받지 못하면 알림함으로 가는 링크가 남는다 */
const HeaderNotificationsSource = lazyPart(() => import('./header-notifications').then((m) => m.HeaderNotificationsSource));

const SHELL_GENRES = [
  ...GENRES.map((g) => ({ label: g.label, href: searchHref.genre(g.key), icon: g.icon })),
  { label: '굿즈 스토어', href: '/shop', icon: 'goods' },
  { label: '공연장', href: searchHref.venue(), icon: 'venue' },
];

/** 머리 검색창의 처음 모양 */
export interface AppShellSearch {
  /** 처음 검색어 */
  defaultValue?: string;
  /** 처음 자동완성 창 모양(상태 미리보기). 'closed'가 아니면 연 채로 그린다 */
  popup?: WebSearchPopup;
  /** 휴대폰·태블릿 머리를 처음부터 검색 모드로(검색 화면). [취소]는 앞 화면으로 돌아간다 */
  barOpen?: boolean;
  /** 주소의 q를 입력에 채운다(검색 화면은 정적 셸이라 서버가 주소를 읽지 않는다, HOT-313) */
  queryFromUrl?: boolean;
}

/**
 * 셸 세션 배선 모듈(늦게 싣는다). 셸과 알림 켜기가 같은 모듈 하나를 함께 받는다(첫 JS 예산). 셸이 붙자마자 받아 두므로
 * [알림 켜기]를 누를 때는 이미 받아 있어 누른 동작 안에서 권한을 묻는다(notify §3.5)
 */
const sessionWiring = () => import('./model/session-wiring');

/** CMP-068 [알림 켜기]의 웹 푸시(ADR-0363 결정 7). 켤 수 없으면 toast로 이메일 안내를 띄운다. 화면이 OpenAlertProvider·권한 시트에 넘긴다 */
export const enableWebPush = (toast?: (message: string, icon?: string) => void) => sessionWiring().then((m) => m.enable(toast));

export interface AppShellProps {
  /** default 일반 · focus 예매 흐름 · staff 현장 스태프 · minimal 로고만(잠깐 거쳐 가는 화면) */
  variant?: 'default' | 'focus' | 'staff' | 'minimal';
  /** ?theme=dark */
  dark?: boolean;
  /** 늘 로그인 전 모양(로그인 화면, 상태 미리보기 '비로그인' 등) */
  guest?: boolean;
  /** 셸에 보일 목업 사용자(아직 데이터에 잇지 않은 화면). 없으면 실제 로그인 상태 */
  user?: MeSummary;
  current?: WebNavKey | null;
  /** 위쪽 오프라인 띠(띠의 id는 'off-msg') */
  offline?: { lastSync: string } | null;
  focus?: WebShellFocusInfo;
  staff?: WebShellStaffInfo;
  /** 머리 검색창의 처음 모양 */
  search?: AppShellSearch;
  /** 바닥글을 그릴지(기본: default 변형만). false면 끈다 */
  footer?: boolean;
  defaultOpen?: WebShellOverlay | null;
  bottomBar?: ReactNode;
  updateAvailable?: boolean;
  children: ReactNode;
}

export function AppShell({
  variant = 'default',
  dark = false,
  guest = false,
  user,
  current = null,
  offline = null,
  focus,
  staff,
  search,
  footer,
  defaultOpen = null,
  bottomBar,
  updateAvailable = false,
  children,
}: AppShellProps) {
  const router = useRouter();
  // 오픈 예정 목록(/search?status=UPCOMING)은 공연 검색과 같은 화면이라, 주소를 읽어 주 메뉴의 켜진 자리를 고른다
  const [onUpcoming, setOnUpcoming] = useState(false);
  const navCurrent = current === 'events' && onUpcoming ? 'upcoming' : current;
  const locale = useLocale();
  const { theme: themeMode, toggleTheme } = useThemeMode();
  // 언어를 바꾸면 지금 보던 화면의 그 언어 주소로 간다. 캐시 화면은 서버가 주소를 읽지 않으므로 화면이 뜬 뒤 채운다
  const [localeHrefs, setLocaleHrefs] = useState(LOCALE_HOMES);
  useEffect(() => void nextTask().then(() => import('@/shared/i18n/locale-choice')).then((m) => setLocaleHrefs(m.localeHrefsOf(window.location)), () => undefined), []);
  const backOrHome = useCallback(() => (window.history.length > 1 ? router.back() : router.push('/')), [router]);
  const suggestSource = useSuggestionSource();
  const { recent, save } = useRecentSearches();
  const session = useFanSession({ enabled: variant !== 'staff' && !guest && !user });
  const live = shellUserOf(session);
  const shellUser = guest
    ? null
    : user
      ? { name: user.name, avatarText: user.avatarText, verified: user.verified }
      : (live ?? null);
  // 세션 배선(로그아웃 정리·다른 탭 로그아웃·웹 푸시 다시 묶기)은 model/session-wiring.ts를 늦게 싣는다(첫 JS 예산, ADR-0363 결정 8)
  // 모듈을 받지 못하면(연결 끊김) 셸 대화상자가 다시 시도를 안내한다
  const logout = useCallback((opts: { clearEntryKeys: boolean }) => sessionWiring().then((m) => m.logout(opts)), []);
  const signedIn = Boolean(live);
  // 비로그인 장바구니는 로그인한 계정 칸으로 합치고, 로그아웃하면 빈 비로그인 칸을 본다(홈·굿즈·장바구니가 같은 값을 쓴다)
  const cartOwner = session.status === 'member' ? session.me.name : session.status === 'guest' ? null : undefined;
  const cartCount = useShopCartCount(cartOwner);
  const [headerNotifications, setHeaderNotifications] = useState<WebShellNotifications | null>(null);
  const nickname = session.status === 'member' ? session.me.name : null;
  useEffect(() => {
    if (nickname !== null) void sessionWiring().then((m) => m.identify(nickname), () => undefined);
  }, [nickname]);
  useEffect(() => {
    // 붙기 전에 떠나도 받은 뒤 바로 멈춘다
    const started = nextTask().then(sessionWiring).then(
      (m) => m.start(signedIn),
      () => undefined,
    );
    return () => void started.then((stop) => stop?.());
  }, [signedIn]);
  return (
    <ToastProvider>
      {current === 'events' ? (
        // 캐시 화면은 서버가 주소의 쿼리를 읽지 않으므로 브라우저에서만 읽는다
        <Suspense fallback={null}>
          <UpcomingFromUrl onChange={setOnUpcoming} />
        </Suspense>
      ) : null}
      {signedIn ? <HeaderNotificationsSource onChange={setHeaderNotifications} /> : null}
      <WebShell
        variant={variant}
        dark={dark}
        theme={dark ? 'dark' : themeMode}
        onToggleTheme={toggleTheme}
        user={shellUser}
        userPending={!guest && !user && live === undefined}
        cartCount={cartCount}
        notifications={
          headerNotifications ??
          {
            href: session.status === 'guest' ? '/login?next=%2Fmy%2Fnotifications' : '/my/notifications',
            unreadCount: 0,
          }
        }
        current={navCurrent}
        locale={locale}
        hrefs={{ locales: localeHrefs }}
        genres={SHELL_GENRES}
        loadSearchSuggestions={suggestSource.load}
        peekSearchSuggestions={suggestSource.peek}
        onSearchActivate={suggestSource.warm}
        onRecentSearchesChange={save}
        search={{
          defaultValue: search?.defaultValue,
          popup: search?.popup,
          recent,
          barOpen: search?.barOpen,
          queryFromUrl: search?.queryFromUrl,
        }}
        onSearchCancel={search?.barOpen ? backOrHome : undefined}
        focus={focus}
        staff={staff}
        footer={footer}
        banner={offline ? <WebShellOfflineBanner lastSync={offline.lastSync} /> : null}
        defaultOpen={defaultOpen}
        bottomBar={bottomBar}
        updateAvailable={updateAvailable}
        onNavigate={(href) => {
          // 자동완성 항목을 골랐으면 선택 사건을 센다(검색 품질, docs/features/search.md §11)
          suggestSource.selected(href);
          // 권한이 더 필요한 화면이면 문서를 새로 연다(ADR-0455). 판정은 늦게 싣고(첫 JS 예산), 받지 못하면 새로 여는 쪽이 늘 맞다
          void import('@/shared/lib/document-navigator').then(
            ({ openHref }) => openHref(href, (to) => router.push(to)),
            () => window.location.assign(href),
          );
        }}
        onLogout={logout}
        renderLink={(p) => <Link {...p} />}
      >
        {children}
      </WebShell>
      {/* 실제 월렛 워커 갱신 안내. 미리보기(updateAvailable)가 켜져 있으면 셸이 이미 그린다 */}
      {updateAvailable ? null : <WalletUpdateLoader />}
      <LogoutIncomplete />
    </ToastProvider>
  );
}

/** 스크립트가 붙기 전에 눌러 서버가 세션을 끝내지 못한 로그아웃(`/?logout=incomplete`)을 알린다. 한 번 보이고 주소에서 지운다 */
function LogoutIncomplete() {
  const toast = useToast();
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('logout') !== 'incomplete') return;
    url.searchParams.delete('logout');
    window.history.replaceState(window.history.state, '', url);
    toast('이 브라우저는 로그아웃했지만 서버에서는 마치지 못했습니다. 다시 로그인한 뒤 로그아웃해 주세요', 'ic-alert');
  }, [toast]);
  return null;
}

function UpcomingFromUrl({ onChange }: { onChange: (on: boolean) => void }) {
  const on = useSearchParams().get('status')?.toUpperCase() === 'UPCOMING';
  useEffect(() => onChange(on), [on, onChange]);
  return null;
}
