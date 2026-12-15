// JSX 요소를 만들 때 언어를 타는 것만 골라 바꿔 넣는다(ADR-0461). 화면 코드는 한국어를 그대로 쓴다.
// 한국어 화면의 브라우저에서는 아무것도 바꾸지 않는다: 부품이 늘지 않고 React가 하는 일이 그대로다.
import NextLink from 'next/link';
import { Fragment, type ElementType } from 'react';
import { hasKorean } from '../korean';
import { L10nHost, L10nLink, L10nText } from './host';
import { TEXT_PROPS } from './props';

type Props = Record<string, unknown>;

/** 글을 바꾸면 뜻이 달라지는 요소 */
const RAW = new Set(['script', 'style', 'code', 'pre', 'svg', 'path']);
const PLAIN = typeof document !== 'undefined' && document.documentElement.lang === 'ko';

const koreanText = (v: unknown): boolean => (typeof v === 'string' ? hasKorean(v) : Array.isArray(v) && v.some((c) => typeof c === 'string' && hasKorean(c)));

export function swap(type: ElementType | symbol, props: Props): [ElementType | symbol, Props] {
  if (PLAIN) return [type, props];
  if (typeof type === 'string') {
    if (RAW.has(type) || props.translate === 'no') return [type, props];
    const touched = koreanText(props.children) || (type === 'a' && typeof props.href === 'string' && props.href.startsWith('/')) || TEXT_PROPS.some((p) => koreanText(props[p]));
    return touched ? [L10nHost, { ...props, l10nAs: type }] : [type, props];
  }
  if (type === Fragment) return koreanText(props.children) ? [L10nText, props] : [type, props];
  return type === NextLink ? [L10nLink, props] : [type, props];
}
