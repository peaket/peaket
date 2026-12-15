// 로케일 화면의 제목·설명과 hreflang(docs/frontend.md §5.12, ADR-0461). 서버에서만 부른다.
import type { Metadata, ResolvingMetadata } from 'next';
import { SITE_ORIGIN } from '@/shared/config/origins';
import { isLocale, languageAlternates, loadPhrases } from './catalog';
import { createTranslator } from './phrase';

type Params = Record<string, string | string[] | undefined>;
type PageProps = { params: Promise<Params>; searchParams: Promise<Params> };
type Base = Metadata | ((props: never, parent: ResolvingMetadata) => Metadata | Promise<Metadata>);

/** 제목은 글이거나, 뒤에 붙는 이름을 빼는 { absolute }다 */
function titleOf(title: Metadata['title'], text: (s: string) => string): Pick<Metadata, 'title'> {
  if (typeof title === 'string') return { title: text(title) };
  return title && 'absolute' in title && title.absolute ? { title: { absolute: text(title.absolute) } } : {};
}

/** 한국어 화면의 메타데이터를 받아 그 언어의 generateMetadata를 만든다 */
export function localizedMetadata(pattern: string, base: Base) {
  return async function generateMetadata(props: PageProps, parent: ResolvingMetadata): Promise<Metadata> {
    const params = await props.params;
    const { locale } = params;
    const meta = typeof base === 'function' ? await base(props as never, parent) : base;
    if (typeof locale !== 'string' || !isLocale(locale)) return meta;
    const t = createTranslator(locale, await loadPhrases(locale));
    const path = pattern.replace(/\[([^\]]+)\]/g, (_, name: string) => encodeURIComponent(String(params[name] ?? '')));
    const languages = languageAlternates(path === '/' ? '' : path);
    return {
      ...meta,
      ...titleOf(meta.title, t.text),
      ...(typeof meta.description === 'string' ? { description: t.text(meta.description) } : {}),
      alternates: { canonical: `${SITE_ORIGIN}${languages[locale]}`, languages: Object.fromEntries(Object.entries(languages).map(([k, v]) => [k, `${SITE_ORIGIN}${v}`])) },
    };
  };
}
