// 로케일 접두(`/en`·`/ja`·`/zh`)가 있는 화면 경로의 한 곳(docs/frontend.md §5.12, ADR-0461).
// 경로 표(page-headers.ts), 요청 가로채기(proxy.ts), 링크 바꾸기(jsx/host.tsx), 경로 파일 만들기(scripts/locale-routes.mjs)가 함께 읽는다.
// 빠진 화면과 까닭: 스태프 화면(한국어만, §5.12 '범위'), 본인확인 복귀(기관에 등록한 주소 하나), 대기실(다른 앱), 오프라인 대체 화면과 미리보기.
import type { Locale } from './catalog.ts';

export type PrefixedLocale = Exclude<Locale, 'ko'>;
export const PREFIXED_LOCALES: readonly PrefixedLocale[] = ['en', 'ja', 'zh'];

export const LOCALE_PATTERNS: readonly string[] = [
  '/',
  '/booking/[eventId]/checkout',
  '/booking/[eventId]/checkout/return',
  '/booking/[eventId]/result',
  '/booking/[eventId]/seats',
  '/events/[id]',
  '/events/[id]/shuffle-proof',
  '/help',
  '/help/inquiries',
  '/help/inquiries/[id]',
  '/help/inquiries/new',
  '/help/shuffle',
  '/login',
  '/login/link',
  '/my/appeals/[id]',
  '/my/compensations/[id]',
  '/my/likes',
  '/my/notifications',
  '/my/orders',
  '/my/orders/[orderId]',
  '/my/refunds/[refundId]/account',
  '/my/settings',
  '/my/settings/notifications',
  '/my/settings/providers',
  '/my/tickets',
  '/my/tickets/[ticketId]',
  '/my/tickets/[ticketId]/addons',
  '/my/tickets/[ticketId]/cancel',
  '/my/tickets/[ticketId]/reissue',
  '/my/tickets/[ticketId]/transfer',
  '/my/transfers/[offerId]',
  '/policy/[slug]',
  '/queue/[eventId]/verify',
  '/search',
  '/shop',
  '/shop/[productId]',
  '/shop/cart',
  '/shop/checkout',
  '/shop/checkout/return',
  '/signup/consent',
];

const toRegExp = (pattern: string) => new RegExp(`^${pattern.replace(/\[[^\]]+\]/g, '[^/]+')}$`);
const compiled = LOCALE_PATTERNS.map(toRegExp);
/** 화면 틀에는 맞지만 화면이 아닌 주소: 로그인 시작·복귀 처리기와 굿즈 대기실 */
const NOT_PAGES = /^\/login\/(?!link$)|^\/shop\/[^/]+\/queue$/;

/** 접두 없는 경로에 로케일 화면이 있는가 */
export function hasLocalePage(pathname: string): boolean {
  return !NOT_PAGES.test(pathname) && compiled.some((re) => re.test(pathname));
}

/** 주소 앞의 로케일과 나머지 경로. 접두가 없으면 ko */
export function splitLocale(pathname: string): { locale: Locale; path: string } {
  const m = /^\/(en|ja|zh)(?=\/|$)(.*)$/.exec(pathname);
  return m ? { locale: m[1] as PrefixedLocale, path: m[2] || '/' } : { locale: 'ko', path: pathname };
}

/** 같은 출처 링크를 그 로케일의 주소로. 로케일 화면이 없거나 이미 접두가 있으면 그대로 둔다 */
export function localizeHref(href: string, locale: Locale): string {
  if (locale === 'ko' || !href.startsWith('/') || href.startsWith('//')) return href;
  const cut = href.search(/[?#]/);
  const path = cut < 0 ? href : href.slice(0, cut);
  if (!hasLocalePage(path)) return href;
  return `/${locale}${path === '/' ? '' : path}${cut < 0 ? '' : href.slice(cut)}`;
}
