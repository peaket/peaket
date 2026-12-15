// 소비자 웹 문구 카탈로그의 첫 조각(docs/frontend.md §5.12, NFR-024, ADR-0079 결정 29).
// 구매 조건 알림처럼 법적 뜻이 있어 번역 검토 표시가 필요한 문구는 messages/에, 나머지 화면 문구는 phrases/에 둔다(ADR-0461).
import type ko from './messages/ko.json';
import type { Phrases } from './phrase.ts';

export const LOCALES = ['ko', 'en', 'ja', 'zh'] as const;
export type Locale = (typeof LOCALES)[number];
export type Messages = typeof ko;
export type MessageKey = keyof Messages;
export type Review = 'machine' | 'native';

const loaders: Record<Locale, () => Promise<{ default: Messages }>> = {
  ko: () => import('./messages/ko.json', { with: { type: 'json' } }),
  en: () => import('./messages/en.json', { with: { type: 'json' } }),
  ja: () => import('./messages/ja.json', { with: { type: 'json' } }),
  zh: () => import('./messages/zh.json', { with: { type: 'json' } }),
};

const phraseLoaders: Record<Exclude<Locale, 'ko'>, () => Promise<{ default: Phrases }>> = {
  en: () => import('./phrases/en.json', { with: { type: 'json' } }),
  ja: () => import('./phrases/ja.json', { with: { type: 'json' } }),
  zh: () => import('./phrases/zh.json', { with: { type: 'json' } }),
};

/** 화면 문구집(열쇠가 한국어 원문, ADR-0461). 그 언어 것 하나만 늦게 읽는다. 한국어는 바꿀 것이 없다 */
export async function loadPhrases(locale: Locale): Promise<Phrases> {
  if (locale === 'ko') return {};
  const [ui, content] = await Promise.all([phraseLoaders[locale](), import('peaket-content-phrases').then((m) => m.loadContentPhrases(locale))]);
  return { ...content, ...ui.default };
}

export function isLocale(value: string): value is Locale {
  return (LOCALES as readonly string[]).includes(value);
}

/** 번역 파일을 로케일 하나만 늦게 읽는다(초기 번들에 네 언어를 넣지 않는다) */
export async function loadMessages(locale: Locale): Promise<Messages> {
  return (await loaders[locale]()).default;
}

/** `{이름}` 자리를 값으로 바꾼다. 사용자 값을 형식 문자열로 쓰지 않는다(ASVS 1.3.10) */
export function translate(messages: Messages, key: MessageKey, vars: Record<string, string | number> = {}): string {
  const entry = messages[key];
  if (!entry || typeof entry.text !== 'string' || entry.text.length === 0) throw new Error(`i18n missing key: ${key}`);
  return entry.text.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}

/** 로케일 접두 주소. 한국어는 접두가 없다(ADR-0060 결정 3) */
export function localePath(locale: Locale, path: string): string {
  return locale === 'ko' ? path : `/${locale}${path.startsWith('/') ? path : `/${path}`}`;
}

/** 페이지의 hreflang 대안 주소. 한국어 접두 없음, 나머지는 /en·/ja·/zh */
export function languageAlternates(path: string): Record<Locale, string> {
  return { ko: path, en: `/en${path}`, ja: `/ja${path}`, zh: `/zh${path}` };
}
