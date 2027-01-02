'use client';
// 한국어가 든 HTML 요소와 링크를 지금 언어로 그린다(ADR-0461). jsx-runtime이 그런 요소만 이 부품으로 바꿔 넣는다.
// 언어는 로케일 루트 레이아웃의 LocaleProvider(provider.tsx)가 준다. 제공자가 없는 한국어 화면은 받은 그대로 그린다.
import NextLink from 'next/link';
import { createContext, createElement, Fragment, useContext, type ComponentProps, type ReactNode } from 'react';
import type { Locale } from '../catalog';
import type { Localizer } from './localize';

export const LocaleContext = createContext<Localizer | null>(null);

/** 지금 화면의 언어. 한국어 화면은 ko */
export const useLocale = (): Locale => useContext(LocaleContext)?.locale ?? 'ko';

type Props = Record<string, unknown> & { children?: ReactNode };

const isText = (c: unknown): c is string | number => typeof c === 'string' || typeof c === 'number';

/** HTML 요소 하나. as가 요소 이름이다. lang="ko"를 단 요소는 일부러 한국어로 둔 글이라 바꾸지 않는다(언어 고르기의 '한국어') */
export function L10nHost({ l10nAs, children, ...props }: Props & { l10nAs: string }) {
  const ctx = useContext(LocaleContext);
  const kids = Array.isArray(children) ? children : [children];
  if (!ctx || ctx.locale === 'ko' || props.lang === 'ko') return createElement(l10nAs, props, ...(children === undefined ? [] : kids));
  const next = ctx.props(props);
  // <option>은 값이 없으면 글이 값이 된다. 바꾼 글이 서버로 가지 않게 원문을 값으로 둔다
  if (l10nAs === 'option' && next.value === undefined && isText(children)) next.value = String(children);
  return createElement(l10nAs, next, ...(children === undefined ? [] : ctx.children(children)));
}

/** 요소 없이 바로 놓인 글(<>글</>) */
export function L10nText({ children }: { children?: ReactNode }) {
  const ctx = useContext(LocaleContext);
  const kids = ctx && ctx.locale !== 'ko' ? ctx.children(children) : Array.isArray(children) ? children : [children];
  return createElement(Fragment, null, ...kids);
}

/** next/link: 같은 출처 화면 주소에 로케일을 붙인다 */
export function L10nLink({ children, ...props }: ComponentProps<typeof NextLink>) {
  const ctx = useContext(LocaleContext);
  if (!ctx || ctx.locale === 'ko') return createElement(NextLink, props, ...(Array.isArray(children) ? children : [children]));
  return createElement(NextLink, ctx.props(props as unknown as Props) as unknown as ComponentProps<typeof NextLink>, ...ctx.children(children));
}
