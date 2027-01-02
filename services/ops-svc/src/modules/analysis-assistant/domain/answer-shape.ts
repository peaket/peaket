// AI가 낸 답변 설정값의 검사와 숫자 채우기(docs/features/analytics.md §8.6.5, A-T30 ⑤⑥⑪⑫㉑).
// 숫자는 AI가 쓰지 않는다. 글에는 {a} 같은 자리만 있고, 어느 칸 어느 줄인지를 받아 서버가 채운다.
import { followUpNames, type FollowUpName } from './follow-ups.js';
import { withParticle } from './korean.js';
import { columnIndex, unitAt, type Cell, type ResultTable } from './result-table.js';
import { isDrawable, type Block } from './templates.js';
import type { Unit } from './units.js';

export const CALCS = ['value', 'sum', 'max', 'min', 'share', 'diff', 'ratio'] as const;
export type Calc = (typeof CALCS)[number];

export interface Ref {
  readonly key: string;
  readonly calc: Calc;
  readonly column: string;
  readonly row: number;
  readonly otherRow: number;
}

export interface AnswerShape {
  readonly conclusion: string;
  readonly explanation: string;
  readonly refs: readonly Ref[];
  readonly blocks: readonly Block[];
  readonly followUps: readonly string[];
}

export interface FilledAnswer {
  readonly conclusion: string;
  readonly explanation: string;
  readonly blocks: readonly Block[];
  readonly followUps: readonly FollowUpName[];
}

export type ShapeProblem = 'EMPTY' | 'TOO_LONG' | 'NUMBER_IN_TEXT' | 'NUMBER_IN_WORDS' | 'MARKUP' | 'BAD_REFERENCE' | 'CANNOT_DRAW' | 'TITLE_NOT_REUSABLE' | 'UNKNOWN_FOLLOW_UP';
export type ShapeResult = { readonly ok: true; readonly answer: FilledAnswer } | { readonly ok: false; readonly problem: ShapeProblem };

export const CONCLUSION_MAX = 80;
export const EXPLANATION_MAX = 300;
export const TITLE_MAX = 40;
export const POINT_MAX = 120;
export const POINTS_MAX = 3;
export const BLOCKS_MAX = 3;
export const FOLLOW_UPS_MAX = 3;

const MARK = /\{([a-z][a-z0-9]{0,7})\}/g;
/** 자리와 바로 뒤에 붙은 글. AI는 채울 값을 모르고 조사, %, '구역' 같은 말을 붙인다 */
const MARK_WITH_TAIL = /\{([a-z][a-z0-9]{0,7})\}((?:%p?)?[가-힣]*)/g;
const PARTICLES: readonly (readonly [string, string])[] = [['이', '가'], ['은', '는'], ['을', '를'], ['과', '와']];
const MARKUP = /<\/?[a-z!]|https?:|www\.|\]\(|javascript:|data:/i;
/** 숫자를 말로 쓴 것. 목록에 없는 말은 지나간다(analytics §14) */
// '세일'·'구석'·'만석'처럼 수가 아닌 낱말은 지나가게 앞뒤를 본다
const NUMBER_WORDS = /절반|반토막|갑절|곱절|(?:두|세|네|다섯|여섯|열|몇)\s?배|(?:하나|둘|셋|넷)\s?중|(?<![가-힣])(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|스무)(?:\s(?:명|석|장|건|번|분|시간|일|원|곳)|(?:명|석|장|건|번|곳))|(?!만석)(?:[일이삼사오육칠팔구]?[십백천만억])+\s?(?:퍼센트|프로|명|석|장|건|원)/;

export interface ShapeContext {
  readonly table: ResultTable;
  readonly question: string;
  /** 공연명처럼 글에 그대로 쓸 수 있는 이름 */
  readonly names: readonly string[];
  readonly productionNames: readonly string[];
}

/** 이름 속 숫자('A구역 1')는 둔다. 숫자만 있는 칸은 이름이 아니다 */
function namesWithDigits(c: ShapeContext): readonly string[] {
  const cells = c.table.rows.flat().filter((v): v is string => typeof v === 'string');
  const words = c.question.split(/\s+/);
  return [...new Set([...cells, ...words, ...c.names])].filter((n) => /\d/.test(n) && /[^\d\s.,:%-]/.test(n)).sort((a, b) => b.length - a.length);
}

function textProblem(text: string, allowed: readonly string[]): ShapeProblem | undefined {
  if (MARKUP.test(text)) return 'MARKUP';
  const bare = allowed.reduce((t, name) => t.replaceAll(name, ''), text.replace(MARK, ''));
  if (/\d/.test(bare)) return 'NUMBER_IN_TEXT';
  return NUMBER_WORDS.test(bare) ? 'NUMBER_IN_WORDS' : undefined;
}

const format = (n: number, digits = 1): string => n.toLocaleString('ko-KR', { maximumFractionDigits: digits });
const percent = (n: number): string => `${(n * 100).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%`;
const cellText = (cell: Cell, unit: Unit): string => (cell === null ? '셀 수 없음' : typeof cell === 'string' ? cell : unit === 'RATIO' ? percent(cell) : format(cell));

/** 자리 하나의 글. 셈할 수 없으면 undefined */
function refText(ref: Ref, table: ResultTable): string | undefined {
  const at = columnIndex(table, ref.column);
  const cell = (row: number): Cell | undefined => table.rows[row]?.[at];
  if (at < 0) return undefined;
  const unit = unitAt(table, ref.row, at);
  if (ref.calc === 'value') {
    const own = cell(ref.row);
    return own === undefined ? undefined : cellText(own, unit);
  }
  if (table.columns[at]!.type !== 'NUMBER' || (table.rowUnits && new Set(table.rowUnits).size > 1 && ref.calc !== 'diff' && ref.calc !== 'ratio')) return undefined;
  const all = table.rows.map((row) => row[at]).filter((v): v is number => typeof v === 'number');
  if (all.length === 0) return undefined;
  const [own, other] = [cell(ref.row), cell(ref.otherRow)];
  const sum = all.reduce((a, b) => a + b, 0);
  switch (ref.calc) {
    // 비율을 더한 값은 뜻이 없다
    case 'sum': return unit === 'RATIO' ? undefined : cellText(sum, unit);
    case 'max': return cellText(Math.max(...all), unit);
    case 'min': return cellText(Math.min(...all), unit);
    case 'share': return typeof own === 'number' && sum > 0 && unit !== 'RATIO' ? percent(own / sum) : undefined;
    case 'diff': return typeof own === 'number' && typeof other === 'number' ? (unit === 'RATIO' ? `${format((own - other) * 100)}%p` : format(own - other)) : undefined;
    case 'ratio': return typeof own === 'number' && typeof other === 'number' && other !== 0 ? format(own / other, 2) : undefined;
  }
}

/** 채운 값과 뒤에 붙은 글을 잇는다. 겹친 %와 겹친 말('C구역구역')은 한 번만 적고, 조사는 이름의 받침에 맞춘다 */
function joinTail(value: string, tail: string): string {
  if (/%p?$/.test(value)) return value + tail.replace(/^%p?/, '');
  if (!/[가-힣]$/.test(value)) return value + tail;
  let rest = tail;
  for (let n = Math.min(value.length, tail.length); n >= 2; n -= 1) {
    if (!value.endsWith(tail.slice(0, n))) continue;
    rest = tail.slice(n);
    break;
  }
  const pair = PARTICLES.find((p) => p.includes(rest));
  return pair ? withParticle(value, pair) : value + rest;
}

/** 형식을 지킨 설정값을 다시 검사하고 숫자를 채운다 */
export function fillAnswer(shape: AnswerShape, c: ShapeContext, offered: readonly FollowUpName[]): ShapeResult {
  const refuse = (problem: ShapeProblem): ShapeResult => ({ ok: false, problem });
  const blocks = shape.blocks.slice(0, BLOCKS_MAX);
  if (shape.conclusion.trim() === '' || blocks.length === 0) return refuse('EMPTY');
  const points = blocks.flatMap((b) => b.points);
  if (shape.conclusion.length > CONCLUSION_MAX || shape.explanation.length > EXPLANATION_MAX || blocks.some((b) => b.title.length > TITLE_MAX || b.points.length > POINTS_MAX) || points.some((p) => p.length > POINT_MAX)) return refuse('TOO_LONG');

  const allowed = namesWithDigits(c);
  for (const text of [shape.conclusion, shape.explanation, ...points]) {
    const problem = textProblem(text, allowed);
    if (problem) return refuse(problem);
  }
  // 고정한 뒤 다른 회차에서 열어도 맞아야 해서 제목에는 숫자와 공연명을 쓰지 않는다
  for (const { title } of blocks) {
    if (MARKUP.test(title)) return refuse('MARKUP');
    if (title.trim() === '' || /[\d{}]/.test(title) || c.productionNames.some((n) => title.includes(n))) return refuse('TITLE_NOT_REUSABLE');
  }

  const texts = new Map(shape.refs.map((r) => [r.key, refText(r, c.table)]));
  let isBroken = [...texts.values()].includes(undefined);
  const fill = (text: string): string =>
    text.replace(MARK_WITH_TAIL, (_, key: string, tail: string) => {
      const value = texts.get(key);
      if (value === undefined) isBroken = true;
      return joinTail(value ?? '', tail);
    });
  const [conclusion, explanation] = [fill(shape.conclusion), fill(shape.explanation)];
  const filled = blocks.map((b) => ({ ...b, points: b.points.map(fill) }));
  if (isBroken || /[{}]/.test(conclusion + explanation + filled.flatMap((b) => b.points).join(''))) return refuse('BAD_REFERENCE');
  if (!blocks.every((b) => isDrawable(b, c.table))) return refuse('CANNOT_DRAW');
  const names = followUpNames(shape.followUps);
  if (!names || names.some((n) => !offered.includes(n))) return refuse('UNKNOWN_FOLLOW_UP');
  return { ok: true, answer: { conclusion, explanation, blocks: filled, followUps: [...new Set(names)].slice(0, FOLLOW_UPS_MAX) } };
}
