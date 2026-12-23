// 파트너 콘솔 proxy(OPS-340, docs/frontend.md §5.14.1, ADR-0360 결정 7): 모든 화면 경로(정적 자산·/_next 제외)에 화면 보안 헤더를 단다.
// - 비로그인(세션 쿠키 없음)이면 로그인·초대 수락·잠금 해제 화면을 뺀 모든 화면을 /login?next=<원래 주소>로 보낸다.
//   개발 빌드에서는 퍼블리싱 미리보기(화면 목록 /preview와 ?state= 시안)도 로그인 없이 연다. 운영 빌드에는 미리보기가 없다(ADR-0505).
// - 운영 빌드는 미리보기 검색 값(?state=·?role=)을 뗀 주소로 다시 보낸다. 화면이 시안을 그리지 않고 실제 데이터를 그린다(ADR-0224 결정 2, ADR-0505 결정 5).
//   로그인 화면은 늘 문서를 새로 열어 간다. 화면 사이 이동의 데이터 요청에는 401을 준다(ADR-0519 결정 4, ADR-0455).
// - 묶음 B CSP(요청마다 nonce, 'strict-dynamic', 파트너 변형 connect-src. 로그인 화면만 사람 확인 변형을, 공연 등록·등록 정보 고치기 화면만 우편번호 검색 변형을 더한다)를 응답과 요청 머리에 싣는다(Next.js가 요청 CSP의 nonce를 스크립트에 붙인다).
//   루트 레이아웃이 요청 머리 x-nonce로 같은 nonce를 읽어 좁은 기본 Trusted Types 정책 스크립트(public/trusted-types-default.js)에 붙인다
// - 화면 종류별 헤더 PAGE_HEADERS.partner(Referrer-Policy no-referrer·COOP same-origin·Permissions-Policy), Reporting-Endpoints, Cache-Control private, no-store
// - Trusted Types는 보고 모드다. 정책 이름 목록은 실제로 만드는 이름만 둔다: peaket(ds 서식 글 기본 정책), peaket-paste(붙여넣기 해석),
//   nextjs(Next.js 클라이언트), default(좁은 기본 정책). 막는 모드로 바꾸는 것은 30일 위반 없음 뒤다(§5.14.1 'Trusted Types')
// 개발 서버(next dev)는 소비자 웹 proxy와 같게 CSP를 보고 모드로 단다(개발 도구의 인라인 스크립트). 에디터 Worker는 같은 출처 파일이라 worker-src 'self'로 받는다.
import { NextResponse, type NextRequest } from 'next/server';
import { PAGE_HEADERS, REPORTING_ENDPOINTS, renderCsp, type CspVariant } from '@peaket/config/headers/security-headers.mjs';
import { partnerCspOrigins } from '@/shared/config/origins';
import { isPostcodePath } from '@/shared/config/postcode-paths';
import { NONCE_HEADER, PARTNER_TRUSTED_TYPES_REPORT_ONLY } from '@/shared/config/security';

const SESSION_COOKIE = '__Secure-peaket_partner_at';
/** 로그인 전에 열어야 하는 화면(로그인·초대 수락·잠금 해제). 나머지 화면은 세션 쿠키가 없으면 로그인으로 보낸다 */
const PUBLIC_PATHS = new Set(['/login', '/invite', '/unlock']);

/** 사람 확인의 외부 출처(스크립트·프레임)를 여는 유일한 화면(ADR-0519 결정 4) */
const HUMAN_CHECK_PATH = '/login';

/** 그 화면의 CSP 변형. 외부 출처는 그것을 쓰는 화면에만 연다 */
function cspVariants(pathname: string): CspVariant[] {
  if (pathname === HUMAN_CHECK_PATH) return ['partner', 'humanCheck'];
  // 주소 검색(ADR-0507 결정 5)
  if (isPostcodePath(pathname)) return ['partner', 'kakaoPostcode'];
  return ['partner'];
}

/**
 * 문서를 여는 요청이 아니라, 문서를 그대로 둔 채 옮기려고 Next.js가 부르는 화면 데이터 요청인가(미리 받기 포함).
 * 이 요청을 로그인 주소로 넘기면 앞 화면의 CSP를 쥔 문서에 로그인 화면이 그려져 사람 확인 창이 막힌다. 401이면 Next.js가 그 주소로 문서를 새로 열고,
 * 그 문서 요청이 로그인으로 간다. proxy에는 RSC 머리가 오지 않아(Next.js가 뗀다) 브라우저가 붙이는 Sec-Fetch-Dest로 가린다. 머리가 없으면 문서로 본다.
 */
function isScreenDataRequest(req: NextRequest): boolean {
  const dest = req.headers.get('sec-fetch-dest');
  return dest !== null && dest !== 'document';
}

/** 개발 빌드의 퍼블리싱 미리보기 요청인가(화면 목록이나 ?state= 시안). 운영 빌드에서는 늘 false다 */
function isDevPreview(req: NextRequest): boolean {
  if (process.env.NODE_ENV === 'production') return false;
  return req.nextUrl.pathname === '/preview' || req.nextUrl.searchParams.has('state');
}

/** 미리보기만 쓰는 검색 값. ?theme=은 화면 설정이라 남긴다 */
const PREVIEW_PARAMS = ['state', 'role'] as const;

/** 운영 빌드에서 미리보기 검색 값을 뗀 주소. 뗄 것이 없거나 개발 빌드면 null */
function withoutPreviewParams(req: NextRequest): URL | null {
  if (process.env.NODE_ENV !== 'production') return null;
  if (!PREVIEW_PARAMS.some((k) => req.nextUrl.searchParams.has(k))) return null;
  const url = req.nextUrl.clone();
  for (const k of PREVIEW_PARAMS) url.searchParams.delete(k);
  return url;
}

function newNonce(): string {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...b));
}

export function proxy(req: NextRequest) {
  const nonce = newNonce();
  const pathname = req.nextUrl.pathname;
  const csp = renderCsp('B', { nonce, variants: cspVariants(pathname), ...(partnerCspOrigins ? { origins: partnerCspOrigins } : {}) });
  const signedIn = Boolean(req.cookies.get(SESSION_COOKIE)?.value);
  const clean = withoutPreviewParams(req);
  let res: NextResponse;
  const mustLogin = !signedIn && !PUBLIC_PATHS.has(pathname) && !isDevPreview(req);
  if (mustLogin && isScreenDataRequest(req)) {
    res = new NextResponse(null, { status: 401 });
  } else if (mustLogin) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = '';
    const next = `${pathname}${(clean ?? req.nextUrl).search}`;
    if (next !== '/') url.searchParams.set('next', next);
    res = NextResponse.redirect(url);
  } else if (clean && (req.method === 'GET' || req.method === 'HEAD')) {
    res = NextResponse.redirect(clean);
  } else {
    const requestHeaders = new Headers(req.headers);
    requestHeaders.delete('content-security-policy-report-only');
    requestHeaders.set('Content-Security-Policy', csp);
    requestHeaders.set(NONCE_HEADER, nonce);
    res = NextResponse.next({ request: { headers: requestHeaders } });
  }
  const tt = PARTNER_TRUSTED_TYPES_REPORT_ONLY;
  if (process.env.NODE_ENV === 'production') {
    res.headers.set('Content-Security-Policy', csp);
    res.headers.set('Content-Security-Policy-Report-Only', tt);
  } else res.headers.set('Content-Security-Policy-Report-Only', `${csp}, ${tt}`);
  res.headers.set('Reporting-Endpoints', REPORTING_ENDPOINTS);
  for (const [k, v] of Object.entries(PAGE_HEADERS.partner)) res.headers.set(k, v);
  res.headers.set('Cache-Control', 'private, no-store');
  return res;
}

// 정적 자산(/_next/static·/_next/image·확장자가 있는 공개 파일)과 보고 받는 곳(/_t/)은 빼고 모든 화면 경로
export const config = { matcher: ['/((?!_next/static|_next/image|_t/|.*\\.(?:js|mjs|css|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?|txt|json|webmanifest|xml)$).*)'] };
