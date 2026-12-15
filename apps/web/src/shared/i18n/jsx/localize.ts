// 요소의 글과 속성을 그 언어로 바꾸는 쪽(ADR-0461). host.tsx가 로케일 화면에서만 늦게 가져온다: 한국어 화면의 첫 JS에 들지 않는다.
import type { ReactNode } from 'react';
import { loadPhrases, type Locale } from '../catalog';
import { localizeHref } from '../locale-routes';
import { hasKorean } from '../korean';
import { createTranslator, type Translator } from '../phrase';
import { TEXT_PROPS } from './props';

type Props = Record<string, unknown> & { children?: ReactNode };

const isText = (c: unknown): c is string | number => typeof c === 'string' || typeof c === 'number';

/** 글과 요소가 섞인 자식을 바꾼다. 문장 전체의 틀이 문구집에 있으면 어순까지, 없으면 글 조각마다 바꾼다 */
export function localizeChildren(children: ReactNode, t: Translator): ReactNode[] {
  const list = (Array.isArray(children) ? children : [children]) as ReactNode[];
  // 이어진 글·숫자는 한 문장이다('총 ' + 3 + '개')
  const runs: ReactNode[] = [];
  for (const c of list) {
    if (c === null || c === undefined || typeof c === 'boolean') continue;
    const last = runs.length - 1;
    if (isText(c) && isText(runs[last])) runs[last] = `${runs[last]}${c}`;
    else runs.push(c);
  }
  const slots = runs.filter((c) => !isText(c));
  // 앞뒤에 아이콘·배지만 붙은 글('♥찜하기')은 그 글만 찾는다
  const texts = runs.filter(isText);
  const alone = slots.length > 0 && texts.length === 1 ? t.exact(String(texts[0])) : undefined;
  if (alone !== undefined) return runs.map((c) => (isText(c) ? alone : c));
  if (slots.length > 0 && runs.length > slots.length) {
    let k = 0;
    const whole = t.template(runs.map((c) => (isText(c) ? String(c) : `<${k++}/>`)).join(''));
    if (whole !== undefined) {
      return whole.split(/(<\d+\/>)/).map((part) => {
        const m = /^<(\d+)\/>$/.exec(part);
        return m ? slots[Number(m[1])] : part;
      });
    }
  }
  return runs.map((c) => (isText(c) ? t.text(String(c)) : c));
}

export function localizeProps(props: Props, t: Translator, locale: Locale): Props {
  const out: Props = { ...props };
  for (const name of TEXT_PROPS) {
    const v = out[name];
    if (typeof v === 'string' && hasKorean(v)) out[name] = t.text(v);
  }
  if (typeof out.href === 'string' && out.hrefLang === undefined) out.href = localizeHref(out.href, locale);
  return out;
}

export interface Localizer {
  locale: Locale;
  children(children: ReactNode): ReactNode[];
  props(props: Props): Props;
}

/** 그 언어의 문구집 하나를 받아 바꾸는 함수 둘을 만든다 */
export async function loadLocalizer(locale: Locale): Promise<Localizer> {
  const t = createTranslator(locale, await loadPhrases(locale));
  return { locale, children: (children) => localizeChildren(children, t), props: (props) => localizeProps(props, t, locale) };
}
