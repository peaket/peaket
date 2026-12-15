// 고른 언어를 기억하는 쿠키와 언어 고르기 링크의 처음 값. 모든 화면의 첫 JS에 드는 작은 값만 둔다(규칙은 locale-choice.ts)
import type { Locale } from './catalog.ts';

export const LOCALE_COOKIE = '__Host-peaket_locale';
/** 고른 언어를 기억하는 기간 [가정] */
export const LOCALE_COOKIE_MAX_AGE = 180 * 24 * 60 * 60;
/** 한국어로 되돌리는 링크의 쿼리(`/shop?lang=ko`). 접두가 없는 주소만으로는 '한국어를 골랐다'를 알 수 없다 */
export const KO_PARAM = 'lang';
/** 언어 고르기 링크의 처음 값(각 언어의 홈) */
export const LOCALE_HOMES: Record<Locale, string> = { ko: `/?${KO_PARAM}=ko`, en: '/en', ja: '/ja', zh: '/zh' };
