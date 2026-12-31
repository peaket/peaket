// 스캐너 경로표(docs/design/d5 §2 인벤토리, docs/frontend.md §2.5). 셸은 화면마다 @peaket/ds/ScannerShell을 쓴다.
// - 실제 연결 화면과 퍼블리싱 화면(고정 값)을 여기서 가른다. 퍼블리싱 쪽은 따로 싣는 덩어리라 실제 연결 화면에 고정 값이 섞일 수 없다.
// - 경로가 바뀌면 새 화면의 h1로 초점을 옮기고 맨 위로 올린다(frontend §2.7). 상태만 바뀔 때(?state=)는 그대로 둔다.
// - '/'는 앱 실행과 같아 로그인(SCR-036)으로 보낸다(d5 §8.1 '들어옴: 앱 실행', 추천안).
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { liveRequested } from "../shared/api/config";
import { enrollScreenEntry, stripEnrollmentFragment } from "../shared/api/enrollment-link";
import { isBoxOfficeStaff, isLeadStaff } from "../shared/api/staff";
import { BoxOfficeScreen } from "../pages/box-office";
import { InvitationsScreen } from "../pages/invitations";
import { EnrollScreen, LoginScreen } from "../pages/login";
import { ManageScreen } from "../pages/manage";
import { PaperExchangeScreen } from "../pages/paper-exchange";
import { ScanScreen } from "../pages/scan";
import { SetupScreen } from "../pages/setup";
import { SyncScreen } from "../pages/sync";
import { SystemScreen } from "../pages/system";
import { deviceLoop, liveRuntime, useLiveView, withLive } from "../widgets/live-session";
import { navigate, useLocation } from "../shared/lib/router";

/** 배포 이미지(VITE_SCANNER_LIVE=1)에는 미리보기 화면과 고정 데이터를 싣지 않는다. 빌드 때 값이 글자로 바뀌어 이 가져오기가 통째로 빠진다 */
const PreviewRoutes = import.meta.env.DEV || import.meta.env.VITE_SCANNER_LIVE !== "1" ? lazy(() => import("./preview/PreviewRoutes")) : undefined;

const TITLES: Record<string, string> = {
  "/": "현장 스태프 로그인",
  "/login": "현장 스태프 로그인",
  "/enroll": "기기 등록",
  "/setup": "근무 준비",
  "/scan": "티켓 스캔 및 판정",
  "/sync": "동기화 상태",
  "/manage": "현장 관리",
  "/box-office": "매표소",
  "/invitations": "초대권",
  "/paper-exchange": "예매 찾기",
  "/error": "시스템 안내",
};

function LiveRoutes({ pathname }: { pathname: string }) {
  switch (pathname) {
    case "/":
    case "/login":
      return <LoginScreen />;
    case "/setup":
      return <SignedIn screen={<SetupScreen />} />;
    case "/scan":
      return <SignedIn screen={<ScanScreen />} />;
    case "/sync":
      return <SignedIn screen={<SyncScreen />} />;
    case "/manage":
      return <SignedIn screen={<ManageScreen />} />;
    case "/box-office":
      return <SignedIn screen={<BoxOfficeScreen />} isBoxOffice />;
    case "/invitations":
      return <SignedIn screen={<InvitationsScreen />} isBoxOffice />;
    case "/paper-exchange":
      return <SignedIn screen={<PaperExchangeScreen />} isBoxOffice />;
    case "/error":
      return <SystemScreen />;
    default:
      return <SystemScreen notFound />;
  }
}

/** 로그인해야 쓰는 화면. 실행 고리를 띄우고, 스태프 세션을 확인하기 전까지 그리지 않는다(세션이 없으면 실행 고리가 로그인 화면으로 보낸다) */
function SignedIn({ screen, isBoxOffice = false }: { screen: ReactNode; isBoxOffice?: boolean }) {
  const { search } = useLocation();
  const { mode, authenticated, staff } = useLiveView();
  // 매표 담당은 매표소·초대권·예매 찾기만, 검표 담당은 그 밖의 화면만 쓴다(ADR-0648·0708·0712). 막는 것은 서버이고, 여기서는 쓸 수 있는 화면으로 보낸다
  const isAllowed = isBoxOffice ? isBoxOfficeStaff(staff) || isLeadStaff(staff) : !isBoxOfficeStaff(staff);
  const home = isBoxOffice ? "/setup" : "/box-office";
  const isLost = authenticated && !isAllowed;
  useEffect(() => {
    if (mode === "idle") liveRuntime.ensure();
  }, [mode]);
  useEffect(() => {
    if (isLost) navigate(withLive(home, search), { replace: true });
  }, [isLost, home, search]);
  return authenticated && isAllowed ? screen : null;
}

/** 등록 QR(/enroll#code=…)로 열리면 ?live=1 없이도 실제 연결 화면이다(offline-gate §6.1 'GAT-170 마감 규칙') */
function EnrollRoute({ live }: { live: boolean }) {
  // 진입 때 한 번 읽고, 그다음 주소창에서 조각을 지운다(새로고침하면 일반 화면이고 코드는 어디에도 남지 않는다)
  const [entry] = useState(() => enrollScreenEntry({ live, hash: window.location.hash }));
  useEffect(() => stripEnrollmentFragment(window.location, (url) => window.history.replaceState(window.history.state, "", url)), []);
  return entry.live ? <EnrollScreen initialCode={entry.initialCode} /> : <Preview pathname="/enroll" />;
}

function Preview({ pathname }: { pathname: string }) {
  return (
    <Suspense fallback={null}>
      {PreviewRoutes ? <PreviewRoutes pathname={pathname} /> : <SystemScreen notFound />}
    </Suspense>
  );
}

export function App() {
  const { pathname, search } = useLocation();
  const live = liveRequested(search);
  const title = TITLES[pathname] ?? (pathname === "/preview" && import.meta.env.DEV ? "화면 목록" : "주소를 찾을 수 없습니다");
  // 근무 화면은 세션을 확인한 뒤에야 그려진다. 그때 초점을 옮긴다
  const signedIn = useSyncExternalStore(liveRuntime.subscribe, () => liveRuntime.snapshot().authenticated);
  const focusedPath = useRef(pathname);

  useLayoutEffect(() => {
    if (pathname === "/") navigate("/login" + window.location.search, { replace: true });
  }, [pathname]);

  useEffect(() => {
    // 남은 기록 올리기와 마감 보고는 어느 화면에서든, 로그인하지 않아도 돈다
    if (live) deviceLoop.start();
  }, [live]);

  useEffect(() => {
    document.title = `${title} · PEAKET 스캐너`;
  }, [title]);

  useEffect(() => {
    if (focusedPath.current === pathname) return;
    const h1 = document.querySelector<HTMLElement>("main h1");
    if (!h1) return;
    focusedPath.current = pathname;
    window.scrollTo(0, 0);
    h1.setAttribute("tabindex", "-1");
    h1.focus();
  }, [pathname, signedIn]);

  if (pathname === "/enroll") return <EnrollRoute live={live} />;
  return live ? <LiveRoutes pathname={pathname} /> : <Preview pathname={pathname} />;
}
