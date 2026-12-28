// 관제 API 대역이 함께 쓰는 답(openapi ops). 화면마다 다른 답은 그 검사가 처리기로 더한다
import { http, HttpResponse } from 'msw';
import { routeToMsw } from './msw-route.mjs';

const ANY_OPS_API = '**/v1/ops/**';

/** 내 관제 세션(AdminSessionSelf). 콘솔은 adminAccountId로 내가 올린 요청을 가린다 */
export const opsSession = ({ adminAccountId = '0190f3a1-7c2e-7a00-8000-000000000b01', role = 'operator', displayName = '검사용 운영자', designations = [] } = {}) => ({ adminAccountId, role, displayName, designations });
export const signedInAs = (session) => http.get('*/v1/ops/auth/sessions/me', () => HttpResponse.json(opsSession(session)));
export const EMPTY_PAGE = { items: [], nextCursor: null };
export const answers = (path, body) => http.get(`*${path}`, () => HttpResponse.json(body));

export const opsProblem = (status, type, extensions = {}) =>
  HttpResponse.json({ type: `https://peaket.example/problems/${type}`, title: type, status, ...extensions }, { status, headers: { 'content-type': 'application/problem+json' } });

/** 페이지의 관제 API 요청을 처리기로 답한다. 맡은 처리기가 없으면 503이다(o.unhandled로 바꾼다) */
export const mockOpsApi = (page, handlers, o) => routeToMsw(page, ANY_OPS_API, handlers, o);
