'use client';
// 로케일 화면에만 싣는 쪽: 언어를 주는 제공자와, 그 안에서 한국어 원문을 지키는 감싸개. 한국어 화면의 첫 JS에 들지 않게 host.tsx와 나눈다.
import { createElement, Fragment, use, useEffect, type ReactNode } from 'react';
import type { Locale } from '../catalog';
import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE } from '../locale-cookie';
import { LocaleContext, useLocale } from './host';
import type { Localizer } from './localize';

const localizers = new Map<Locale, Promise<Localizer>>();

/** 바꾸는 코드와 문구집은 로케일 화면에서만 받는다 */
function localizerOf(locale: Locale): Promise<Localizer> {
  let p = localizers.get(locale);
  if (!p) localizers.set(locale, (p = import('./localize').then((m) => m.loadLocalizer(locale))));
  return p;
}

/** 로케일 루트 레이아웃이 둔다. 문구집은 그 언어 것 하나만 받는다 */
export function LocaleProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const value = use(localizerOf(locale));
  useEffect(() => {
    // 접두 없는 링크와 다음 방문도 이 언어로 이어지게 기억한다. 캐시 화면 응답에는 쿠키를 싣지 않으므로 화면이 적는다
    document.cookie = `${LOCALE_COOKIE}=${locale}; Path=/; Max-Age=${LOCALE_COOKIE_MAX_AGE}; SameSite=Lax; Secure`;
  }, [locale]);
  return createElement(LocaleContext.Provider, { value }, children);
}

/**
 * 안쪽 글을 한국어 원문 그대로 둔다(약관처럼 한국어본이 효력을 가지는 글). 띄엄띄엄 바뀌어 두 언어가 섞이지 않게 하고,
 * 다른 언어 화면에서는 낭독기가 한국어로 읽도록 lang을 단다.
 */
export function KoreanOriginal({ notice, children }: { notice?: ReactNode; children: ReactNode }) {
  const locale = useLocale();
  if (locale === 'ko') return children;
  return createElement(Fragment, null, notice, createElement(LocaleContext.Provider, { value: null }, createElement('div', { lang: 'ko', style: { display: 'contents' } }, children)));
}
