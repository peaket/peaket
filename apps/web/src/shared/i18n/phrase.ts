// 화면 문구 바꾸기(NFR-024, docs/frontend.md §5.12, ADR-0461). 원문(한국어)이 곧 열쇠다: 화면 코드는 한국어를 그대로 쓰고, 그릴 때 문구집에서 찾아 바꾼다.
// 문구집은 phrases/{en,ja,zh}.json이고 scripts/l10n-phrases.mjs가 화면 코드에서 뽑은 열쇠와 맞는지 본다.
// 열쇠의 자리 표시: {0}·{1}… 값이 들어가는 자리(숫자·이름), <0/>·<1/>… 글 사이에 낀 요소(링크·굵은 글).
// 문구집에 없는 글(공연 이름, 후기 본문처럼 사람이 쓴 글)은 원문 그대로 둔다.
import type { Locale } from './catalog.ts';
import { hasKorean } from './korean.ts';

export type Phrases = Readonly<Record<string, string>>;

/** 값 하나: 숫자 덩어리(1,200 · 19:00 · 12/24) */
const NUMBER = /\d+(?:[.,:/]\d+)*/g;
/** 낱말 묶음을 잇는 구분. 이어 붙인 글은 조각마다 찾는다 */
const JOINERS = [/(^· | · | \| )/, /(^\d+\. |, )/, /(: )/];

const WEEKDAYS: Record<Exclude<Locale, 'ko'>, readonly string[]> = {
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  ja: ['日', '月', '火', '水', '木', '金', '土'],
  zh: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'],
};
const KO_WEEKDAYS = '일월화수목금토';
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 날짜 글의 한국어 조각: '12/24(목)' · '10월 25일' · '2026년' */
function dates(text: string, locale: Exclude<Locale, 'ko'>): string {
  const t = text.replace(/\(([일월화수목금토])\)/g, (_, d: string) => {
    const name = WEEKDAYS[locale][KO_WEEKDAYS.indexOf(d)];
    return locale === 'en' ? ` (${name})` : `(${name})`;
  });
  if (locale !== 'en') return t.replace(/(\d+)년/g, '$1年').replace(/(\d+)월 ?(\d+)일/g, '$1月$2日');
  return t
    .replace(/(\d{4})년 ?(\d+)월 ?(\d+)일/g, (_, y: string, m: string, d: string) => `${EN_MONTHS[Number(m) - 1] ?? m} ${d}, ${y}`)
    .replace(/(\d+)월 ?(\d+)일/g, (_, m: string, d: string) => `${EN_MONTHS[Number(m) - 1] ?? m} ${d}`);
}

interface Pattern {
  re: RegExp;
  /** re의 묶음 차례대로의 자리 이름 */
  slots: readonly string[];
  /** 한국어 글자에 바로 붙은 자리(차례 번호). 글자가 적은 틀('{0}원')이 이름('별빛 정원')을 값으로 잘못 읽지 않게 본다 */
  glued: ReadonlySet<number>;
  out: string;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 자리가 있는 열쇠를 정규식으로. 값이 비는 자리(조건에 따라 없는 글)도 맞게 한다. 글자가 많은 열쇠부터 견줘 짧은 틀이 먼저 삼키지 않게 한다 */
function compile(phrases: Phrases): Pattern[] {
  const weight = (k: string) => k.replace(/\{\d+\}/g, '').length;
  return Object.keys(phrases)
    .filter((k) => /\{\d+\}/.test(k) && hasKorean(k))
    .sort((a, b) => weight(b) - weight(a))
    .map((k) => {
      const slots: string[] = [];
      const glued = new Set<number>();
      const letters = k.replace(/[^가-힣]/g, '').length;
      if (letters <= 2) for (const [i, m] of [...k.matchAll(/([가-힣]?)\{\d+\}([가-힣]?)/g)].entries()) if (m[1] || m[2]) glued.add(i);
      const body = k
        .split(/(\{\d+\})/)
        .map((part) => (/^\{\d+\}$/.test(part) ? (slots.push(part), '(.*?)') : escape(part)))
        .join('');
      return { re: new RegExp(`^${body}$`, 's'), slots, glued, out: phrases[k]! };
    });
}

export interface Translator {
  /** 글 하나. 앞뒤 공백은 지킨다 */
  text(s: string): string;
  /** 문구집에 그대로 있는 글만. 이름이 든 틀이나 이어 붙인 글은 찾지 않는다 */
  exact(s: string): string | undefined;
  /** 요소가 낀 글 전체의 틀(<0/> 자리 포함). 문구집에 없으면 undefined */
  template(s: string): string | undefined;
}

export function createTranslator(locale: Locale, phrases: Phrases): Translator {
  if (locale === 'ko') return { text: (s) => s, exact: () => undefined, template: () => undefined };
  const lang = locale;
  const cache = new Map<string, string | undefined>();
  let patterns: Pattern[] | undefined;

  function byPattern(core: string): string | undefined {
    patterns ??= compile(phrases);
    for (const p of patterns) {
      const m = p.re.exec(core);
      // 요소(<0/>)는 값 자리 하나를 통째로 채울 때만 값이다. 글과 섞여 들어가면 앞 낱말만 바뀐 채 굳는다
      if (!m || m.slice(1).some((v) => /<\d+\/>/.test(v) && !/^<\d+\/>$/.test(v))) continue;
      if (p.slots.some((_, i) => p.glued.has(i) && hasKorean(m[i + 1]!) && find(m[i + 1]!) === undefined)) continue;
      const value = new Map(p.slots.map((slot, i) => [slot, find(m[i + 1]!) ?? m[i + 1]!]));
      return p.out.replace(/\{\d+\}/g, (slot) => value.get(slot) ?? slot);
    }
    return undefined;
  }

  function find(core: string): string | undefined {
    if (!hasKorean(core)) return undefined;
    if (cache.has(core)) return cache.get(core);
    let out: string | undefined = phrases[core];
    if (out === undefined) {
      const numbers: string[] = [];
      const key = core.replace(NUMBER, (n) => `{${numbers.push(n) - 1}}`);
      if (numbers.length > 0) out = phrases[key]?.replace(/\{(\d+)\}/g, (_, i: string) => numbers[Number(i)] ?? '');
    }
    if (out === undefined) {
      const dated = dates(core, lang);
      if (dated !== core) out = find(dated) ?? byPattern(core) ?? dated;
    }
    out ??= byPattern(core);
    for (const joiner of JOINERS) {
      if (out !== undefined) break;
      const parts = core.split(joiner);
      const done = parts.map((p) => (p === core ? p : (find(p) ?? p)));
      if (done.some((p, i) => p !== parts[i])) out = done.join('');
    }
    cache.set(core, out);
    return out;
  }

  const around = (s: string, f: (core: string) => string | undefined): string | undefined => {
    const core = s.trim().replace(/\s+/g, ' ');
    const out = f(core);
    return out === undefined ? undefined : s.slice(0, s.length - s.trimStart().length) + out + s.slice(s.trimEnd().length);
  };
  return {
    text: (s) => around(s, find) ?? s,
    exact: (s) => around(s, (core) => phrases[core] ?? byNumbers(phrases, core)),
    template: (s) => around(s, (core) => (hasKorean(core) ? (phrases[core] ?? byNumbers(phrases, core) ?? byPattern(core)) : undefined)),
  };
}

/** 요소 자리(<0/>)의 숫자는 빼고, 글 속 숫자만 자리로 바꿔 찾는다 */
function byNumbers(phrases: Phrases, core: string): string | undefined {
  const numbers: string[] = [];
  const key = core.replace(/<\d+\/>|\d+(?:[.,:/]\d+)*/g, (m) => (m.startsWith('<') ? m : `{${numbers.push(m) - 1}}`));
  return numbers.length > 0 ? phrases[key]?.replace(/\{(\d+)\}/g, (_, i: string) => numbers[Number(i)] ?? '') : undefined;
}
