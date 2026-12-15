'use client';
// 지금 문서의 언어로 감싸는 부품을 고른다(LocaleFromPath가 늦게 가져온다)
import type { ReactNode } from 'react';
import type { Locale } from '@/shared/i18n/catalog';
import { LocaleProvider } from '@/shared/i18n/jsx/provider';
import { LOCALE_COOKIE } from '@/shared/i18n/locale-cookie';
import { splitLocale } from '@/shared/i18n/locale-routes';

/** 주소 앞머리가 먼저고, 없으면 고른 언어(쿠키)다 */
function localeOfDocument(): Locale {
  const fromPath = splitLocale(window.location.pathname).locale;
  if (fromPath !== 'ko') return fromPath;
  return (new RegExp(`(?:^|; )${LOCALE_COOKIE}=(en|ja|zh)(?:;|$)`).exec(document.cookie)?.[1] as Locale | undefined) ?? 'ko';
}

/** 한국어면 감쌀 것이 없다 */
export function shellOfDocument() {
  const locale = localeOfDocument();
  if (locale === 'ko') return undefined;
  return function DocumentLocale({ children }: { children: ReactNode }) {
    return (
      <LocaleProvider locale={locale}>
        <div className="contents" lang={locale === 'zh' ? 'zh-Hans' : locale}>
          {children}
        </div>
      </LocaleProvider>
    );
  };
}
