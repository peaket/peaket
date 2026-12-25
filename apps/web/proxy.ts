// 소비자 웹의 요청 가로채기(Next.js 16 proxy, 화면을 그리기 전에 요청을 먼저 본다).
// ① 화면 묶음별 보안 헤더(docs/frontend.md §2.5·§5.14.1, ADR-0065 결정 4, BUILD_ORDER HOT-290):
//    요청마다 그리는 화면(B·E·F)은 요청마다 nonce를 만들어 요청 헤더 Content-Security-Policy·x-nonce에 싣는다.
//    Next.js가 요청 CSP에서 nonce를 읽어 프레임워크 스크립트에 붙이고, 루트 레이아웃이 x-nonce를 읽는다. 같은 CSP를 응답에도 단다.
//    캐시 화면(A)은 요청 값 없이 같은 헤더를 단다. 막는 CSP는 앞 서버(server/csp-hash-server.mjs)가 HTML의 인라인 스크립트 해시를
//    채워 단다(응답 때 해시, ADR-0193). CDN은 본문과 그 CSP를 함께 캐시한다.
//    개발 서버(next dev)는 HMR이 인라인·eval 스크립트를 쓰므로 CSP를 보고 모드로만 단다.
// ② 본인확인 복귀 화면의 서버 처리기(docs/features/identity.md §5 '복귀 화면의 서버 처리기', BUILD_ORDER BOT-010).
// ③ 공연 상세(`/events/{id}`)와 로케일 상세(`/{locale}/events/{id}`)의 없는 회차를 그리기 전에 거른다(ADR-0201 결정 3, BUILD_ORDER HOT-311, src/_app/routing/event-gate.ts):
//    어느 경로에도 맞지 않는 내부 주소로 재작성해 Next.js의 404 화면을 낸다. 회차 주소마다 ISR 항목이 생기지 않는다.
//    판매 중지(410)는 화면이 안내와 상태 표시를 그리고 앞 서버가 상태를 맞춘다(server/csp-hash-server.mjs).
// ④ 캐시 화면의 경로 조각을 정규 주소 하나로 모은다(docs/frontend.md §5.18 '정규 주소 하나로 모은다', BAT-170 W7L2-S10,
//    src/_app/routing/route-normalize.ts): 경로 일곱의 조각이 대소문자·퍼센트 감싸기만 다르면 정본 주소로 308(쿼리 그대로), 꼴 밖이면 404.
//    같은 자료를 가리키는 여러 글자가 저마다 공유 캐시 키를 만들지 않게 한다. 화면도 같은 규칙을 겹쳐 지킨다.
// ⑤ 언어 고르기(docs/frontend.md §5.12, ADR-0461, src/shared/i18n/locale-choice.ts): 접두 없는 화면을 열 때 고른 언어(쿠키)나 접속한 나라의 언어 주소로 307.
//    사람마다 다른 응답이라 저장하지 않게 한다. `/en`·`/ja`·`/zh`가 아닌 첫 조각이 로케일 화면 틀에 맞으면(`/fr/shop`) 404다.
import { NextResponse, type NextRequest } from 'next/server';
import { createEventGate, eventCacheTags, gatedEventIdFromPath } from './src/_app/routing/event-gate.ts';
import { normalizeRoute } from './src/_app/routing/route-normalize.ts';
import { NONCE_HEADER, cachedCsp, cspOriginsFromEnv, matchRoute, newNonce, pageHeaders, scriptOriginModeFromEnv } from './src/_app/security/page-headers.ts';
import { chooseLocale, COUNTRY_HEADER } from './src/shared/i18n/locale-choice.ts';
import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE } from './src/shared/i18n/locale-cookie.ts';
import { splitLocale } from './src/shared/i18n/locale-routes.ts';
import { verifyReturnProxy } from './src/features/identity-verify/server/return-post.ts';

const dev = process.env.NODE_ENV === 'development';

/** 환경마다 다른 출처(로컬 실행 등, page-headers.ts cspOriginsFromEnv). 본인확인기관 출처가 틀린 꼴이면 그 출처만 빼고 경고한다(웹 전체가 500이 되지 않게) */
const origins = cspOriginsFromEnv(process.env);
/** 결제 화면의 스크립트 출처를 한 겹 더 볼지. 기본은 꺼짐이다 */
const scriptOrigins = scriptOriginModeFromEnv(process.env);

/** 서버 API(gw-fan)에 묻는 앞 거르기. 주소가 없으면(개발·CI) 모양이 틀린 ID만 거른다 */
const eventGate = createEventGate({ apiOrigin: process.env.PEAKET_API_ORIGIN?.trim() || undefined });
/** 어느 경로에도 맞지 않는 내부 주소. 재작성하면 Next.js가 맞는 경로가 없는 주소의 404 화면을 낸다 */
const NOT_FOUND_PATH = '/_peaket/not-found';
/** CDN 태그 머리(docs/infra.md §4.1: ISR 태그와 같은 값을 쉼표로, 공연 상세 `event:{id}`·`production:{id}`, 홈 `home`) */
const CACHE_TAG_HEADER = 'x-peaket-cache-tag';

/**
 * 손님이 실어 보낸 CSP·nonce 요청 머리를 지운다. Next.js는 요청 CSP의 nonce를 스크립트에 붙이므로, 남겨 두면 손님이 고른 값이
 * 캐시 화면 HTML에 들어가 CDN에 캐시될 수 있다(요청 화면은 아래에서 서버가 만든 값으로 덮는다)
 */
function stripSpoofed(h: Headers): Headers {
  // Next.js는 content-security-policy가 없으면 content-security-policy-report-only에서도 nonce를 읽는다
  h.delete('content-security-policy');
  h.delete('content-security-policy-report-only');
  h.delete(NONCE_HEADER);
  return h;
}

/** 화면 헤더를 응답에 단다. 개발 서버에서는 CSP를 보고 모드로 바꾼다 */
function applyHeaders(res: NextResponse, headers: Record<string, string>): NextResponse {
  for (const [k, v] of Object.entries(headers)) {
    if (dev && k === 'Content-Security-Policy') res.headers.set('Content-Security-Policy-Report-Only', v);
    // 개발 서버의 본 정책도 이 머리라 덮지 않고 잇는다
    else if (dev && k === 'Content-Security-Policy-Report-Only') res.headers.append(k, v);
    else res.headers.set(k, v);
  }
  return res;
}

/** 언어에 맞는 주소로 옮기는 응답. 옮길 것이 없으면 undefined */
function localeRedirect(req: NextRequest): NextResponse | undefined {
  if (req.method !== 'GET' && req.method !== 'HEAD') return undefined;
  const choice = chooseLocale({
    pathname: req.nextUrl.pathname,
    search: req.nextUrl.search,
    cookie: req.cookies.get(LOCALE_COOKIE)?.value,
    // 개발 서버에는 CDN이 없어 나라를 환경값으로 흉내 낸다
    country: req.headers.get(COUNTRY_HEADER) ?? (dev ? process.env.PEAKET_DEV_VIEWER_COUNTRY : undefined),
    acceptLanguage: req.headers.get('accept-language'),
  });
  if (choice.kind === 'stay') return undefined;
  const res = NextResponse.redirect(new URL(choice.location, req.nextUrl), 307);
  res.headers.set('cache-control', 'private, no-store');
  if (choice.remember) res.cookies.set(LOCALE_COOKIE, choice.remember, { path: '/', maxAge: LOCALE_COOKIE_MAX_AGE, sameSite: 'lax', secure: true });
  return res;
}

/** 스태프 전용 호스트인가(ADR-0490). 팬 호스트의 /staff*는 404다 */
function staffHostOf(req: NextRequest): boolean {
  const configured = process.env.PEAKET_STAFF_WEB_ORIGIN || (dev ? 'http://staff.localhost:3000' : 'https://staff.peaket.example');
  try {
    const expected = new URL(configured).host.toLowerCase();
    const host = (req.headers.get('host') ?? '').toLowerCase();
    return host === expected;
  } catch {
    return false;
  }
}

export async function proxy(req: NextRequest): Promise<NextResponse> {
  const { pathname } = req.nextUrl;
  const staffHost = staffHostOf(req);
  if (!staffHost) {
    const moved = localeRedirect(req);
    if (moved) return moved;
    if (pathname === '/staff' || pathname.startsWith('/staff/')) {
      const url = req.nextUrl.clone();
      url.pathname = NOT_FOUND_PATH;
      url.search = '';
      return NextResponse.rewrite(url);
    }
  } else {
    if (pathname.startsWith('/v1/')) {
      // 운영에서는 gw-staff가 /v1을 먼저 받는다(ADR-0573). 앱까지 왔으면 계약에 없는 경로다
      const gateway = process.env.PEAKET_DEV_STAFF_GATEWAY_ORIGIN || (dev ? 'http://localhost:4014' : undefined);
      if (!gateway) return new NextResponse(null, { status: 404, headers: { 'cache-control': 'no-store' } });
      return NextResponse.rewrite(new URL(`${pathname}${req.nextUrl.search}`, gateway));
    }
    if (pathname === '/' || pathname === '/login' || pathname === '/invitations' || pathname === '/approve') {
      const target = new URL(pathname === '/' ? '/staff' : `/staff${pathname}`, req.nextUrl);
      target.search = req.nextUrl.search;
      return NextResponse.redirect(target, 307);
    }
    if (!pathname.startsWith('/staff') && pathname !== '/verify/return') {
      const url = req.nextUrl.clone();
      url.pathname = NOT_FOUND_PATH;
      url.search = '';
      return NextResponse.rewrite(url);
    }
  }

  if (pathname === '/verify/return') {
    const d = await verifyReturnProxy(req);
    if (d.kind === 'reject') {
      return new NextResponse(d.status === 405 ? 'POST·GET만 받습니다' : '본인확인 결과 값이 틀렸습니다', {
        status: d.status,
        headers: { ...d.responseHeaders, 'content-type': 'text/plain; charset=utf-8', ...(d.status === 405 ? { allow: 'GET, HEAD, POST' } : {}) },
      });
    }
    stripSpoofed(d.requestHeaders);
    const res = applyHeaders(NextResponse.next({ request: { headers: d.requestHeaders } }), { ...pageHeaders(pathname)!, ...cachedCsp(pathname, { origins }) });
    for (const [k, v] of Object.entries(d.responseHeaders)) res.headers.set(k, v);
    return res;
  }

  const rule = matchRoute(pathname);
  if (rule?.kind === 'route') return NextResponse.next({ request: { headers: stripSpoofed(new Headers(req.headers)) } });

  /**
   * 로케일 자리에 모르는 글자가 온 주소(`/fr/shop`, `/foo`). 화면 묶음과 관계없이 404 화면이다.
   * 마지막 조각에 확장자가 있는 주소(`/sale-paused.html` 같은 public 파일)는 화면이 아니라 정적 파일이라 고쳐 쓰지 않는다.
   * 고쳐 쓰면 월렛 워커의 미리 저장 목록에 든 파일이 404가 되어 워커 설치가 실패한다(WEB-polish-2026-12-14 검증)
   */
  const foreign = rule?.pattern.startsWith('/[locale]') === true && splitLocale(pathname).locale === 'ko' && !/\.[A-Za-z0-9]+$/.test(pathname);
  // 경로 표에 없는 주소(없는 화면의 404 등)는 캐시 화면처럼 헤더와 CSP 틀을 단다(page-headers.ts FALLBACK)
  if (!rule || rule.group === 'cached' || foreign) {
    const requestHeaders = stripSpoofed(new Headers(req.headers));
    const headers: Record<string, string> = { ...pageHeaders(pathname, { origins })!, ...cachedCsp(pathname, { origins }) };
    const readOnly = req.method === 'GET' || req.method === 'HEAD';
    if (readOnly) {
      // 정규 주소 표(④): 변형은 정본 주소로 308, 꼴 밖은 404 화면으로 재작성(캐시 함수·원본을 부르지 않는다)
      const normalized = normalizeRoute(pathname, req.nextUrl.search);
      const decision = normalized.kind === 'ok' && foreign ? ({ kind: 'not-found' } as const) : normalized;
      if (decision.kind === 'redirect') {
        const url = req.nextUrl.clone();
        const q = decision.location.indexOf('?');
        url.pathname = q < 0 ? decision.location : decision.location.slice(0, q);
        url.search = q < 0 ? '' : decision.location.slice(q);
        return applyHeaders(NextResponse.redirect(url, 308), headers);
      }
      if (decision.kind === 'not-found') {
        const url = req.nextUrl.clone();
        url.pathname = NOT_FOUND_PATH;
        url.search = '';
        return applyHeaders(NextResponse.rewrite(url, { request: { headers: requestHeaders } }), headers);
      }
    }
    // 없는 회차 앞 거르기는 공연 상세와 로케일 상세 모두에 건다(정규화 뒤라 로케일·ID는 정본 꼴이다, BAT-170 계획 §17 G-1)
    const eventId = readOnly ? gatedEventIdFromPath(pathname) : undefined;
    if (eventId !== undefined) {
      const gate = await eventGate.check(eventId);
      if (gate.kind === 'missing') {
        const url = req.nextUrl.clone();
        url.pathname = NOT_FOUND_PATH;
        url.search = '';
        return applyHeaders(NextResponse.rewrite(url, { request: { headers: requestHeaders } }), headers);
      }
      headers[CACHE_TAG_HEADER] = eventCacheTags(eventId, gate.productionId);
    } else if (pathname === '/') headers[CACHE_TAG_HEADER] = 'home';
    return applyHeaders(NextResponse.next({ request: { headers: requestHeaders } }), headers);
  }

  const nonce = newNonce();
  const headers = pageHeaders(pathname, { nonce, origins, scriptOrigins })!;
  const requestHeaders = stripSpoofed(new Headers(req.headers));
  requestHeaders.set(NONCE_HEADER, nonce);
  requestHeaders.set('Content-Security-Policy', headers['Content-Security-Policy']!);
  return applyHeaders(NextResponse.next({ request: { headers: requestHeaders } }), headers);
}

// 정적 자산·텔레메트리 입구(/_t/*, 게이트웨이 수집기로 간다)·public/의 자산 확장자 파일만 건너뛴다.
// 마지막 조각에 점이 든 화면 주소(/events/a.b 등)와 없는 주소의 404도 헤더를 받게, 확장자는 자산 종류로만 좁힌다.
// 공연 상세(`/events/…`)는 확장자와 상관없이 늘 거친다(`/events/x.json`이 앞 거르기를 건너뛰어 주소마다 ISR 항목을 만들지 않게, HOT-311 리뷰)
export const config = {
  matcher: ['/((?!_next/static|_next/image|_t/|.*\\.(?:js|mjs|css|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?|txt|json|webmanifest|xml)$).*)', '/events/:path*'],
};
