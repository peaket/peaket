// 로케일 접두 화면(`/en`·`/ja`·`/zh`)의 루트 레이아웃 둘(ADR-0461). 한국어 루트 레이아웃과 같은 일을 하고 <html lang>과 문구집만 다르다.
// 접두가 정해진 셋이 아니면 proxy.ts가 먼저 404로 보낸다. 여기서 한 번 더 막는다.
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { isLocale, type Locale } from '@/shared/i18n/catalog';
import { LocaleProvider } from '@/shared/i18n/jsx/provider';
import { PREFIXED_LOCALES } from '@/shared/i18n/locale-routes';
import { NONCE_HEADER } from '../security/page-headers';
import { RootDocument } from './RootDocument';

type LayoutProps = { children: ReactNode; params: Promise<{ locale: string }> };

type CachedLocaleRootLayoutProps = LayoutProps;
type RequestLocaleRootLayoutProps = LayoutProps;

async function localeOf(params: LayoutProps['params']): Promise<Locale> {
  const { locale } = await params;
  if (!isLocale(locale) || locale === 'ko') notFound();
  return locale;
}

export async function CachedLocaleRootLayout({ children, params }: CachedLocaleRootLayoutProps) {
  const locale = await localeOf(params);
  return (
    <RootDocument locale={locale}>
      <LocaleProvider locale={locale}>{children}</LocaleProvider>
    </RootDocument>
  );
}

export async function RequestLocaleRootLayout({ children, params }: RequestLocaleRootLayoutProps) {
  const nonce = (await headers()).get(NONCE_HEADER);
  if (!nonce) throw new Error('요청 화면에 nonce가 없다: proxy.ts의 matcher가 이 경로를 거치는지 본다(docs/frontend.md §5.14.1)');
  const locale = await localeOf(params);
  return (
    <RootDocument locale={locale} nonce={nonce}>
      <LocaleProvider locale={locale}>{children}</LocaleProvider>
    </RootDocument>
  );
}

/** 로케일은 이 셋뿐이다 */
export const localeStaticParams = (): { locale: string }[] => PREFIXED_LOCALES.map((locale) => ({ locale }));
