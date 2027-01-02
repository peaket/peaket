// 관제 셸 경로(CMP-065 console). 위 상태 바·역할별 내비·탭 막대는 호스트 상태(useHost)에서 그리고, 화면은 <Outlet />에 늦게 싣는다.
// 화면 덩어리를 받지 못해도 셸은 그대로 두고 그 자리만 오류 카드로 바꾼다(router.tsx의 ScreenError, d5 §3.3).
import { Activity, lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { confirmIdentity, endSessionInEveryTab, onIdentityChange } from '@peaket/api-client/query/session';
import { Outlet, useLocation, useNavigate, useNavigation, useSearchParams } from 'react-router';
import { ConsoleShell } from '@peaket/ds/ConsoleShell';
import { MY_APPROVALS_HREF } from '@/entities/command';
import { isDesignationChoice, isRole, operatorOfSession } from '@/entities/operator';
import { BOARD_BADGES, liveBadges, navFor, navKeyFor, tabKeyFor, tabsFor } from '@/shared/config/nav';
import { useLayout } from '@/shared/lib/layout';
import { clearUiPrefs, useBodyTheme, useResolvedTheme, useUiPrefs } from '@/shared/lib/theme';
import { AssistantDock, assistant } from '@/widgets/analysis-assistant';
import { EventPickerDialog, useChooseEvent, useEventLabel } from '@/features/event-picker';
import { useBoardHost, useHost, useHostStore } from '@/features/preview-host';
import { hostActions, useLiveHost } from '@/shared/model/live-host';
import { KstClock } from '@/shared/ui/KstClock';
import { PauseRemaining } from '@/shared/ui/PauseRemaining';
import { loginHref } from '@/shared/lib/login-document';
import { forgetSessionTouched, hadSession, idlePhaseOf, sessionTouchedAt } from '@/shared/lib/session-clock';
import { useShellUi } from '@/shared/model/shell';
import { renderRouterLink } from '@/shared/ui/RouterLink';
import { opsApiAvailable } from '@/shared/api';
import { PASSWORD_CHANGE_REQUIRED } from '@/shared/api/password-gate';
import { isSessionResting, subscribeSessionResting } from '@/shared/api/refresh';
import { endOpsSession } from '@/shared/api/session';
import { onSessionEnded } from '@/shared/api/session-guard';
import { useOpsSession } from '@/shared/api/session-query';
import { startLive, stopLive } from '@/shared/api/live';
import { preloadScreen, scheduleDashboardPreload } from '@/shared/lib/preload';
import { ApprovalPopup } from './ApprovalPopup';
import { IdleWarning, LogoutFailed, RestNotice } from './SessionNotices';
import { ShortcutsDialog } from './ShortcutsDialog';
import { useAutoActions, useCsApprovals, useEventInfo, useLost, useWaitingSaleReviews } from './live-shell';
import { useIdleGuard } from './use-idle-guard';
import { usePasswordGate } from './use-password-gate';

/** 로그인 화면이 보일 까닭. 이 문서에서 세션을 본 적이 없으면(처음 연 사람) 끝났다고 하지 않는다 */
function endedNotice(): 'expired' | 'ended' | undefined {
  if (!hadSession()) return undefined;
  return idlePhaseOf(Date.now(), sessionTouchedAt()) === 'expired' ? 'expired' : 'ended';
}

/** 화면만 바뀐 것이 아니라 그 화면 안에서 고른 것이 바뀐 이동. 초점과 스크롤을 그대로 둔다 */
const keepsPlace = (state: unknown): boolean => (state as { keepPlace?: unknown } | null)?.keepPlace === true;

const MustChangePasswordCard = lazy(() => import(/* webpackChunkName: "scr-028-security" */ '@/pages/login/ui/MustChangePasswordCard').then((m) => ({ default: m.MustChangePasswordCard })));

export function ConsoleLayout() {
  const layout = useLayout();
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const navigation = useNavigation();
  const theme = useResolvedTheme(params.get('theme'));
  useBodyTheme(theme);
  const setTheme = useUiPrefs((s) => s.setTheme);
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (params.has('theme')) {
      const q = new URLSearchParams(params);
      q.set('theme', next);
      navigate(`${location.pathname}?${q.toString()}${location.hash}`, { replace: true });
    }
  };
  // ?state= 미리보기(개발 서버에서만)와 관제 API 주소가 없는 빌드에서는 서버 세션을 쓰지 않는다
  const previewState = __PREVIEW__ && params.get('state') !== null;
  // 실제 화면은 서버 세션을 확인하기 전까지 셸을 그리지 않는다(비로그인 목업 셸이 잠깐 보이지 않게)
  const [sessionChecked, setSessionChecked] = useState(() => previewState || !opsApiAvailable());
  // 세션을 읽지 못했다(네트워크·서버 오류). 셸은 열되 누구인지 지어내지 않고 [다시 확인]을 보인다
  const [sessionFailed, setSessionFailed] = useState(false);
  // 로그아웃하는 중에는 세션을 다시 묻지 않는다(끝낸 세션의 401이 이동과 겹치지 않게)
  const [leaving, setLeaving] = useState(false);
  const [hasLogoutFailed, setLogoutFailed] = useState(false);
  // 로그인 화면으로 이미 보냈거나 로그아웃하는 중이다. 여러 요청이 함께 401을 받아도 한 번만 보낸다
  const isGone = useRef(false);
  const goLogin = useCallback(() => {
    if (isGone.current) return;
    isGone.current = true;
    navigate(loginHref(endedNotice()), { replace: true });
  }, [navigate]);
  const { mustChangePassword, hasChanged, onChanged } = usePasswordGate(location.pathname);
  const { result: sessionResult, retry: retrySession } = useOpsSession({ enabled: !previewState && opsApiAvailable() && !leaving });

  // ?role=·?designation=으로 역할·지정을 바꿔 보는 것은 미리보기 보드에서만이다. 실제 경로의 역할은 서버 세션이 정한다.
  const setRole = useHostStore((s) => s.setRole);
  const setSession = useHostStore((s) => s.setSession);
  const roleParam = params.get('role');
  useEffect(() => {
    if (!previewState) return;
    // 미리보기 보드는 서버 세션이 아니라 보드의 사람을 그린다(실제 페이지로 돌아오면 아래 세션 읽기가 다시 채운다)
    setSession(null);
    if (isRole(roleParam)) setRole(roleParam);
  }, [previewState, roleParam, setRole, setSession]);
  // ?designation=으로 지정을 바꿔 본다(이동해도 남는다, add-fraud-investigation-screens design.md 결정 3)
  const setDesignation = useHostStore((s) => s.setDesignation);
  const designationParam = params.get('designation');
  useEffect(() => {
    if (!previewState) return;
    if (isDesignationChoice(designationParam)) setDesignation(designationParam);
  }, [previewState, designationParam, setDesignation]);

  // 셸이 열리면 서버 세션(역할·이름·지정)을 읽어 호스트 저장소에 넣는다(새로 고침·깊은 링크에서도 셸이 실제 사람을 그린다).
  // 401이면 셸을 그리지 않고 로그인 화면으로 보낸다(보호 화면이 잠깐 보였다가 바뀌지 않게). 네트워크 실패는 셸을 열고 '계정 확인 못 함'으로 적는다.
  useEffect(() => {
    if (previewState || !opsApiAvailable()) {
      setSessionChecked(true);
      return;
    }
    if (leaving) return;
    // 비밀번호를 바꿔야 하는 세션이라 누구인지 아직 읽지 못했다. 셸 없이 카드만 보인다
    if (sessionResult?.kind === 'error' && sessionResult.type === PASSWORD_CHANGE_REQUIRED) {
      setSessionChecked(false);
      return;
    }
    if (!sessionResult) {
      setSessionChecked(false);
      return;
    }
    setSessionFailed(sessionResult.kind === 'error');
    if (sessionResult.kind === 'session') {
      const { session } = sessionResult;
      const op = operatorOfSession(session);
      if (!op) {
        // 파트너 역할처럼 관제 콘솔 역할이 아닌 세션은 셸을 그리지 않고 역할 없음 카드로 보낸다
        setSession(null);
        setSessionChecked(false);
        navigate('/login?notice=no-role', { replace: true });
        return;
      }
      confirmIdentity(JSON.stringify([session.adminAccountId, session.role, session.designations]));
      setSession(op);
      if (isRole(session.role)) setRole(session.role);
      setSessionChecked(true);
      return;
    }
    if (sessionResult.kind === 'unauthorized') {
      setSession(null);
      setSessionChecked(false);
      goLogin();
      return;
    }
    setSessionChecked(true);
  }, [previewState, navigate, goLogin, setRole, setSession, sessionResult, leaving]);
  useEffect(() => onSessionEnded(goLogin), [goLogin]);
  const idle = useIdleGuard({ isOn: !previewState && opsApiAvailable() && (sessionChecked || mustChangePassword), onEnded: goLogin });
  const isResting = useSyncExternalStore(subscribeSessionResting, isSessionResting, () => false);

  // 로그아웃: 묻지 않고 서버 세션을 끝낸다. 끝난 것을 확인했을 때만 로그인 화면으로 가고, 아니면 남아서 다시 시도하게 한다(ADR-0508 결정 4)
  const logout = () => {
    if (isGone.current) return;
    isGone.current = true;
    setLeaving(true);
    setLogoutFailed(false);
    void (async () => {
      try {
        clearUiPrefs();
        await endOpsSession();
      } catch {
        isGone.current = false;
        setLeaving(false);
        setLogoutFailed(true);
        return;
      }
      // 끝낸 세션으로 화면이 다시 묻지 않게 먼저 거둔다
      setSessionChecked(false);
      endSessionInEveryTab();
      setSession(null);
      forgetSessionTouched();
      navigate('/login', { replace: true });
    })();
  };

  // 사람이 바뀌면 앞 사람의 관제 흐름과 받은 값도 버린다. 세션을 다시 확인하면 아래에서 새로 연다(그동안 셸과 화면은 그리지 않는다)
  useEffect(
    () =>
      onIdentityChange(() => {
        stopLive();
        hostActions.forgetPerson();
        assistant.forget();
      }),
    [],
  );

  // 탭마다 늘 여는 흐름 하나와 위젯 흐름 하나(ADR-0100 결정 1, ADR-0360). ?state= 미리보기와 관제 API 주소가 없는 빌드에서는 열지 않는다.
  // 한 번 열면 화면을 옮겨도 닫지 않는다(탭을 숨겨도 닫지 않는다, frontend §4.4.4). 토큰 갱신이 401이면 로그인 화면으로 간다
  useEffect(() => {
    if (previewState || !opsApiAvailable() || !sessionChecked) return;
    // 비밀번호를 바꿔야 하는 동안 서버는 흐름도 받지 않는다. 바꾸면 다시 연다
    if (mustChangePassword) return stopLive();
    startLive({
      origin: __OPS_API_ORIGIN__,
      onUnauthorized: goLogin,
    });
  }, [previewState, sessionChecked, mustChangePassword, goLogin]);

  // 대시보드를 처음 그린 뒤 2초 [가정]에 명령 화면 덩어리(낮은 우선순위), 그다음 원격을 같은 무결성 적재기로 미리 싣는다(ADR-0091 결정 1).
  // 경로 lazy가 다 풀려야 navigation이 idle이라 그때 대시보드가 그려져 있다
  const onDashboard = location.pathname === '/dashboard' && navigation.state === 'idle';
  useEffect(() => {
    if (!onDashboard) return undefined;
    return scheduleDashboardPreload({ live: !previewState && opsApiAvailable() });
  }, [onDashboard, previewState]);
  // 메뉴 항목에 포인터가 올라가거나 초점이 가면 그 화면 lazy를 미리 부른다(같은 출처 화면 주소만)
  useEffect(() => {
    const onIntent = (e: Event) => {
      const a = (e.target as Element | null)?.closest?.('nav a[href]');
      const href = a?.getAttribute('href');
      if (href && href.startsWith('/')) preloadScreen(href);
    };
    document.addEventListener('pointerover', onIntent);
    document.addEventListener('focusin', onIntent);
    return () => {
      document.removeEventListener('pointerover', onIntent);
      document.removeEventListener('focusin', onIntent);
    };
  }, []);

  const board = useBoardHost();
  const host = useHost();
  const pausedUntil = useLiveHost((s) => s.control.pausedUntil);
  const isCs = host.session.role === 'cs_agent' || host.session.role === 'cs_lead';
  useEventInfo(!board && sessionChecked);
  useAutoActions(!board && sessionChecked);
  // CS 역할의 승인은 명령이 아니라 승인 업무(SCR-046)라 그 수를 따로 센다
  const csApprovals = useCsApprovals(!board && sessionChecked && isCs, location.pathname);
  const myApprovals = !board && isCs ? csApprovals : host.commands.myApprovals;
  // 판매 승인은 운영자와 총괄 책임자의 일이라 그 두 역할의 메뉴에만 수를 단다
  const canReviewSales = host.session.role === 'operator' || host.session.role === 'commander';
  const waitingReviews = useWaitingSaleReviews(!board && sessionChecked && canReviewSales);
  // 흐름이 끊긴 채면 경보 수는 마지막으로 받은 값이다
  const lost = useLost(!board && !useLiveHost((s) => s.connected));
  const mainStyle = useShellUi((s) => s.mainStyle);
  const singleKey = useUiPrefs((s) => s.singleKey);
  const [isPickingEvent, setPickingEvent] = useState(false);
  const chooseEvent = useChooseEvent();
  const eventLabel = useEventLabel(host.scope.eventId, !board && sessionChecked);
  const eventName = !board && eventLabel ? { label: eventLabel, short: eventLabel } : host.scope.event;
  const [shortcuts, setShortcuts] = useState(false);

  // 한 글자 단축키 '?'(켰을 때만, 입력 칸에 초점이 없을 때만, WCAG 2.1.4)
  useEffect(() => {
    if (!singleKey) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('input, select, textarea, [contenteditable="true"]') || t.isContentEditable)) return;
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setShortcuts(true);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [singleKey]);

  // 경로가 바뀌면 새 화면의 h1로 초점을 옮기고 맨 위로 올린다(docs/frontend.md §2.7)
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (location.hash || keepsPlace(location.state)) return;
    window.scrollTo(0, 0);
    const h1 = document.querySelector<HTMLElement>('main h1');
    if (h1) {
      if (!h1.hasAttribute('tabindex')) h1.setAttribute('tabindex', '-1');
      h1.focus({ preventScroll: true });
    }
  }, [location.pathname, location.hash, location.state]);

  const role = host.session.role;

  const mustChangeCard = mustChangePassword ? (
    <Suspense fallback={null}>
      <MustChangePasswordCard onChanged={onChanged} onLogout={logout} isLeaving={leaving} hasLogoutFailed={hasLogoutFailed} />
    </Suspense>
  ) : null;
  const idleWarning = idle.isWarning ? <IdleWarning onContinue={idle.keepAlive} /> : null;
  if (!sessionChecked) {
    return (
      <>
        {mustChangeCard}
        {idleWarning}
      </>
    );
  }

  return (
    <>
      {mustChangeCard}
      {/* 쓰던 중이면 화면을 지우지 않고 가린다. 적던 글이 그대로 남고, 가린 동안 화면의 조회 주기는 멈춘다 */}
      <Activity mode={mustChangePassword ? 'hidden' : 'visible'}>
        <ConsoleShell
          // '메뉴 열림' 상태로 옮기면 서랍을 연 채로 다시 그린다(퍼블리싱 상태). 배치(layout)는 key에 넣지 않는다:
          // 태블릿을 돌리거나 창 폭을 바꿀 때 화면을 새로 만들어 적던 글이 사라진다
          key={params.get('state') === '메뉴 열림' ? 'menu' : 'shell'}
          layout={layout}
          env={host.env}
          event={eventName ? { ...eventName, ...(board ? {} : { onSelect: () => setPickingEvent(true) }) } : null}
          stage={host.scope.stage}
          control={!board && host.control?.kind === 'paused' && pausedUntil ? { kind: 'paused', remaining: <PauseRemaining until={pausedUntil} /> } : (host.control ?? undefined)}
          autoActions={
            host.autoActions.count > 0
              ? { ...host.autoActions, href: location.pathname === '/dashboard' ? '#w-auto' : '/dashboard?tab=live#w-auto' }
              : undefined
          }
          alerts={{ ...host.alerts, stale: lost, href: '/dashboard#w-alert' }}
          // 보드처럼 0건이어도 늘 보인다(SCR-066·045 '내 승인 대기 0'). 아직 받지 못했으면 '—'다. viewer는 승인할 수 없어 숨긴다(보드 SCR-029 viewer)
          myApprovals={
            role === 'viewer'
              ? undefined
              : // CS 역할은 명령 화면이 없어 승인 업무(SCR-046)로 보낸다
                { count: myApprovals, href: isCs ? '/cs/approvals' : MY_APPROVALS_HREF }
          }
          operators={host.presence.operators}
          clock={host.clock ?? <KstClock />}
          user={{ name: host.session.name, initial: host.session.initial, role }}
          nav={navFor(role, host.session.designations, board ? BOARD_BADGES : liveBadges(waitingReviews))}
          currentKey={navKeyFor(location.pathname)}
          tabs={tabsFor(role, role === 'viewer' ? 0 : (myApprovals ?? 0))}
          currentTabKey={tabKeyFor(location.pathname, location.hash)}
          accountMenu={[
            { key: 'me', label: '내 계정', icon: 'user', href: '/me', isCurrent: location.pathname === '/me' },
            { key: 'shortcuts', label: '단축키 안내', icon: 'help', onSelect: () => setShortcuts(true) },
            { key: 'logout', label: '로그아웃', icon: 'logout', onSelect: logout },
          ]}
          defaultDrawerOpen={params.get('state') === '메뉴 열림'}
          renderLink={renderRouterLink}
          onNavigate={(href) => navigate(href)}
          mainStyle={mainStyle}
          theme={theme}
          onToggleTheme={toggleTheme}
          mainTop={
            <>
              {hasChanged ? (
                <p className="t-sm" role="status">
                  비밀번호를 바꿨습니다. 이 계정의 다른 로그인은 모두 끝났습니다.
                </p>
              ) : null}
              {hasLogoutFailed ? <LogoutFailed onRetry={logout} /> : null}
              {isResting ? <RestNotice onResume={idle.keepAlive} /> : null}
              {sessionFailed ? (
                <div className="banner banner-warning" role="alert">
                  <div className="banner-body">
                    <span className="banner-title">로그인한 계정을 확인하지 못했습니다</span>
                    역할을 몰라 메뉴를 가장 좁게 보입니다. 다시 확인하면 원래 메뉴로 돌아옵니다.
                  </div>
                  <button className="btn btn-outline btn-sm" type="button" onClick={retrySession}>
                    다시 확인
                  </button>
                </div>
              ) : null}
              {navigation.state === 'loading' ? (
                <p className="t-xs muted" role="status" aria-live="polite">
                  화면을 불러오는 중입니다…
                </p>
              ) : null}
            </>
          }
        >
          <Outlet />
        </ConsoleShell>
        {board ? null : <AssistantDock />}
        {board ? null : <ApprovalPopup />}
        {isPickingEvent ? (
          <EventPickerDialog
            selectedId={host.scope.eventId}
            onSelect={(event) => {
              setPickingEvent(false);
              chooseEvent(event.eventId);
            }}
            onClear={() => {
              setPickingEvent(false);
              chooseEvent(null);
            }}
            onClose={() => setPickingEvent(false)}
          />
        ) : null}
        {shortcuts ? <ShortcutsDialog singleKey={singleKey} onClose={() => setShortcuts(false)} /> : null}
      </Activity>
      {idleWarning}
    </>
  );
}
