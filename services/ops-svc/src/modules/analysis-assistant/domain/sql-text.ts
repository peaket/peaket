// AI가 쓴 SQL의 글자를 먼저 본다(docs/features/analytics.md §8.6.4). 저장소의 해석기가 마지막 판정을 하지만, 해석하는 동안에도
// 표 함수가 바깥을 부르거나 따옴표 친 이름의 줄바꿈이 분석 결과를 흉내 낼 수 있어, 그런 글자는 저장소에 보내기 전에 막는다.
import { ALLOWED_FUNCTIONS } from './sql-functions.js';

export type TextVerdict = { readonly ok: true; readonly sql: string } | { readonly ok: false; readonly reason: ViolationReason };

export type ViolationReason = 'NOT_ONE_SELECT' | 'FORBIDDEN_TEXT' | 'FORBIDDEN_FUNCTION' | 'FORBIDDEN_TABLE' | 'FORBIDDEN_SETTING';

const STRING = /'(?:[^'\\]|\\.|'')*'/gs;
/** 주석, 문장 나누기, 따옴표 친 이름, 매개변수 자리 */
const FORBIDDEN = /--|\/\*|\*\/|#|;|`|"|\{|\}|\\|[^\S \n\r\t]/;
const SETTING_WORDS = /\b(?:settings|format|outfile|dumpfile)\b/i;
const CALLED = /([A-Za-z_][A-Za-z0-9_.]*)\s*\(/g;
/** 괄호 앞에 올 수 있는 말. 함수가 아니다 */
const WORDS_BEFORE_PARENTHESIS = new Set(['select', 'with', 'as', 'from', 'join', 'on', 'where', 'prewhere', 'having', 'and', 'or', 'not', 'in', 'between', 'when', 'then', 'else', 'case', 'by', 'over', 'all', 'any', 'distinct', 'exists', 'union', 'limit', 'like', 'is', 'using', 'filter', 'interval', 'values']);

export const SQL_MAX_LENGTH = 4_000;

/** 문자열 안의 글자는 보지 않는다. 등급 이름에 무엇이 들어 있든 값일 뿐이다 */
export function checkText(raw: string): TextVerdict {
  const sql = raw.trim().replace(/;$/, '').trimEnd();
  const bare = sql.replace(STRING, "''").replaceAll("''", ' ');
  const refuse = (reason: ViolationReason): TextVerdict => ({ ok: false, reason });
  if (sql.length > SQL_MAX_LENGTH || bare.includes("'") || FORBIDDEN.test(bare)) return refuse('FORBIDDEN_TEXT');
  if (!/^(?:select|with)\b/i.test(bare.trimStart())) return refuse('NOT_ONE_SELECT');
  if (SETTING_WORDS.test(bare)) return refuse('FORBIDDEN_SETTING');
  for (const [, name = ''] of bare.matchAll(CALLED)) {
    const word = name.toLowerCase();
    if (!WORDS_BEFORE_PARENTHESIS.has(word) && !ALLOWED_FUNCTIONS.has(word)) return refuse('FORBIDDEN_FUNCTION');
  }
  return { ok: true, sql };
}
