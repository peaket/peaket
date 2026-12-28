// 로그인 문서만 사람 확인 도구의 외부 출처를 여는 CSP를 받는다(docs/frontend.md §5.14.1 [C 관제 콘솔] '+' 줄, ADR-0590).
// CSP는 문서를 열 때 정해지므로, 앱 안 이동으로는 권한이 바뀌지 않는다. 그래서 로그인 화면에 들어올 때와 나갈 때 문서를 새로 연다.
import { screenNameOf } from '@/shared/config/nav';

export const LOGIN_PATH = '/login';

let openedPath: string | null = null;

/** 앱이 시작할 때 한 번 부른다: 이 문서를 연 주소를 기억한다 */
export function rememberOpenedPath(): void {
  openedPath ??= window.location.pathname;
}

/** 다른 화면의 문서에서 앱 안 이동으로 로그인 화면에 왔는가 */
export const isForeignDocument = (): boolean => openedPath !== null && openedPath !== LOGIN_PATH;

/** 로그인 주소에 싣는 찾기 조건. 회차·탭 같은 고르기 값만 둔다. 찾기 글(q)은 이메일·전화번호일 수 있어 싣지 않는다 */
const KEPT_PARAMS = ['event', 'eventId', 'tab', 'view', 'date', 'status', 'batch', 'approvalId', 'reviewKind', 'cluster'];
const PLAIN_VALUE = /^[\w.:-]{1,64}$/;

export interface ReturnPlace {
  path: string;
  /** 돌아갈 화면의 이름 */
  name: string;
}

function urlOf(raw: string, base: string): URL | null {
  try {
    return new URL(raw, base);
  } catch {
    return null;
  }
}

/** 로그인한 뒤 돌아갈 곳. 이 사이트의 관제 화면 주소만 받는다(다른 사이트로 보내지 않는다, ADR-0505와 같은 규칙) */
export function returnPlaceOf(raw: string | null): ReturnPlace | null {
  if (!raw?.startsWith('/')) return null;
  const { origin } = window.location;
  const url = urlOf(raw, origin);
  const name = url?.origin === origin ? screenNameOf(url.pathname) : null;
  if (!url || name === null) return null;
  const kept = new URLSearchParams();
  for (const key of KEPT_PARAMS) {
    const value = url.searchParams.get(key);
    if (value !== null && PLAIN_VALUE.test(value)) kept.set(key, value);
  }
  return { path: kept.size > 0 ? `${url.pathname}?${kept}` : url.pathname, name };
}

/** 세션이 끝나 로그인 화면으로 보낼 주소. 지금 화면을 next로 싣는다. notice는 로그인 화면이 보일 까닭이다 */
export function loginHref(notice?: 'expired' | 'ended'): string {
  const { pathname, search } = window.location;
  const query = new URLSearchParams();
  if (notice) query.set('notice', notice);
  const place = returnPlaceOf(`${pathname}${search}`);
  if (place) query.set('next', place.path);
  return query.size > 0 ? `${LOGIN_PATH}?${query}` : LOGIN_PATH;
}

/** 문서를 새로 연다(로그인 화면은 뒤로 가기에 남기지 않는다) */
export const openDocument = (href: string): void => window.location.replace(href);
