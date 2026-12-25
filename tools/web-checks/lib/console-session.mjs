// 관제 화면 검사의 로그인 대역. 운영 빌드는 세션 확인(GET …/sessions/me)이 실패하면 어느 화면이든 로그인으로 넘긴다.
// 이 검사들은 원격 위젯·CSP·미리 받기만 보므로 세션만 답하고, 그 밖의 관제 API는 일시 장애(503)로 닫는다(값이 없는 위젯은 '받지 못함'을 그린다).
import { sendCookieWithDocuments } from './session-cookie.mjs';

const OPS_API = 'https://ops-api.peaket.example';

/** 미리보기 서버의 화면 문 앞(scripts/access-gate.mjs)이 보는 쿠키. 이 검사는 값을 확인하는 서버를 두지 않아 있기만 하면 된다 */
export const SESSION = '__Host-peaket_ops_at=web-checks';

export async function signInConsole(page) {
  await sendCookieWithDocuments(page, undefined, SESSION);
  await page.route(`${OPS_API}/**`, (route) => {
    const req = route.request();
    const cors = { 'access-control-allow-origin': req.headers().origin ?? '', 'access-control-allow-credentials': 'true', vary: 'Origin', 'cache-control': 'no-store' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, POST, PUT, DELETE', 'access-control-allow-headers': req.headers()['access-control-request-headers'] ?? '' } });
    if (req.method() === 'GET' && new URL(req.url()).pathname.endsWith('/sessions/me'))
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ adminAccountId: '0190f3a1-7c2e-7a00-8000-000000000b01', role: 'commander', displayName: '검사용 지휘자', designations: [] }) });
    return route.fulfill({ status: 503, headers: { ...cors, 'content-type': 'application/problem+json' }, body: JSON.stringify({ type: 'about:blank', title: 'Service Unavailable', status: 503 }) });
  });
}
