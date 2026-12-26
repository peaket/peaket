// 파트너 로그인한 것처럼 여는 test. 세션 쿠키가 없으면 proxy가 위저드 대신 로그인 화면으로 보낸다. proxy는 값이 있는지만 보고, 이 검사는 서버 API의 답을 쓰지 않는다.
// 쿠키는 화면 HTML 요청에 직접 싣는다. WebKit은 http 주소에서 Secure 쿠키(__Secure- 접두)를 저장하지 않고, extraHTTPHeaders로 넣은 Cookie 머리도 지운다
// (2026-12-25 CI 실행 51801377891에서 WebKit만 31개가 로그인 화면으로 갔다).
import { test as base } from '@playwright/test';
import { sendCookieWithDocuments } from '../lib/session-cookie.mjs';

const SESSION = '__Secure-peaket_partner_at=web-checks';

export const PARTNER_ACCOUNT_KEY = 'W'.repeat(22);
/** 내 세션의 답. 초안을 계정별로 나누는 accountKey가 있어야 초안이 저장된다(ADR-0607) */
export const PARTNER_SESSION = { displayName: '한하늘', emailMasked: 'ha***@haeoreum.example', role: 'partner_admin', accountKey: PARTNER_ACCOUNT_KEY };
const SESSION_URL = 'https://partner-api.peaket.example/v1/partner/auth/sessions/me';

export const answerSession = (context) =>
  context.route(SESSION_URL, (route) =>
    route.fulfill({
      json: PARTNER_SESSION,
      headers: { 'access-control-allow-origin': new URL(route.request().frame().url()).origin, 'access-control-allow-credentials': 'true', 'cache-control': 'no-store' },
    }),
  );

/** 시험이 스스로 만든 창에도 같은 세션을 싣는다 */
export const signInPartner = (context) => sendCookieWithDocuments(context, undefined, SESSION);

export const test = base.extend({
  context: async ({ context }, use) => {
    await signInPartner(context);
    await answerSession(context);
    await use(context);
  },
});
