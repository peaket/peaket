// 어느 언어로 보일지 고르는 규칙(ADR-0461, ADR-0060의 '자동 이동 없음·언어 쿠키 없음'을 소유자 결정 2026-12-14로 바꿨다). 순수 함수다.
//   ① 주소에 접두가 있으면 그 언어 ② 고른 적이 있으면(쿠키) 그 언어 ③ 처음 온 사람은 접속한 나라의 언어.
// 나라는 CDN이 다는 머리(CloudFront-Viewer-Country)로 안다. 운영에서는 캐시 앞의 엣지 함수가 같은 규칙을 먼저 쓴다(docs/frontend.md §5.12).
import { hasLocalePage, localizeHref, splitLocale } from './locale-routes.ts';
import type { Locale } from './catalog.ts';
import { KO_PARAM, LOCALE_HOMES } from './locale-cookie.ts';

export const COUNTRY_HEADER = 'cloudfront-viewer-country';

const COUNTRY_LOCALE: Readonly<Record<string, Locale>> = { KR: 'ko', JP: 'ja', CN: 'zh', TW: 'zh', HK: 'zh', MO: 'zh', SG: 'zh' };

/** 나라 두 글자 → 언어. 표에 없는 나라는 영어, 나라를 모르면 고르지 않는다 */
export function localeOfCountry(country: string | null | undefined): Locale | undefined {
  const code = country?.trim().toUpperCase();
  return code && /^[A-Z]{2}$/.test(code) ? (COUNTRY_LOCALE[code] ?? 'en') : undefined;
}

const asLocale = (v: string | undefined): Locale | undefined => (v === 'ko' || v === 'en' || v === 'ja' || v === 'zh' ? v : undefined);

export interface ChoiceInput {
  pathname: string;
  /** '?a=1' 또는 '' */
  search: string;
  cookie: string | undefined;
  country: string | null | undefined;
  /** Accept-Language. 첫 언어가 한국어인 사람은 해외에서 접속해도 한국어로 둔다 */
  acceptLanguage: string | null | undefined;
}

export type LocaleChoice =
  | { kind: 'stay' }
  /** location으로 옮긴다. remember가 있으면 쿠키에 적는다 */
  | { kind: 'move'; location: string; remember?: Locale };

/**
 * 이동 주소로 써도 되는 같은 출처 경로인가(docs/frontend.md §5.14.3 `safeNext()`와 같은 꼴). Next 서버는 미들웨어 전에 `//`를 정리하지만
 * 같은 규칙을 쓰는 엣지 함수에는 그 정리가 없어, `//evil.example/x?lang=ko`가 다른 출처로 가는 열린 이동이 된다(리뷰 WEB-polish-2026-12-14 RV-01)
 */
const sameOriginPath = (p: string): boolean =>
  p.startsWith('/') && !p.startsWith('//') && !p.startsWith('/\\') && !/[\\\u0000-\u001f\u007f]/.test(p) && !/%(2f%2f|5c)/i.test(p);

export function chooseLocale(i: ChoiceInput): LocaleChoice {
  if (!sameOriginPath(i.pathname)) return { kind: 'stay' };
  if (splitLocale(i.pathname).locale !== 'ko') return { kind: 'stay' };
  const params = new URLSearchParams(i.search);
  if (params.get(KO_PARAM) === 'ko') {
    params.delete(KO_PARAM);
    const rest = params.toString();
    return { kind: 'move', location: i.pathname + (rest ? `?${rest}` : ''), remember: 'ko' };
  }
  if (!hasLocalePage(i.pathname)) return { kind: 'stay' };
  const chosen = asLocale(i.cookie);
  // 언어를 밝히지 않는 요청(검색 로봇)은 옮기지 않는다. 해외에서 오는 로봇이 한국어 주소를 못 읽게 된다
  const first = i.acceptLanguage ?? '';
  const locale = chosen ?? (first === '' || /^ko\b/i.test(first) ? 'ko' : (localeOfCountry(i.country) ?? 'ko'));
  return locale === 'ko' ? { kind: 'stay' } : { kind: 'move', location: localizeHref(i.pathname, locale) + i.search };
}


/** 지금 화면을 다른 언어로 여는 주소 넷. 로케일 화면이 없는 주소는 그 언어의 홈으로 간다 */
export function localeHrefsOf({ pathname, search }: { pathname: string; search: string }): Record<Locale, string> {
  const { path } = splitLocale(pathname);
  if (!hasLocalePage(path)) return LOCALE_HOMES;
  const ko = new URLSearchParams(search);
  ko.set(KO_PARAM, 'ko');
  const to = (locale: Locale) => localizeHref(path, locale) + search;
  return { ko: `${path}?${ko}`, en: to('en'), ja: to('ja'), zh: to('zh') };
}
