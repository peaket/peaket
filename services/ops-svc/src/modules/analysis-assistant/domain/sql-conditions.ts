// AI가 쓴 SQL이 건 조건을 한글로 푼다(docs/features/analytics.md §8.6.4, ADR-0669 결정 14). AI에게 번역시키지 않는다:
// 번역이 틀리면 틀린 SQL이 맞아 보이기 때문이다. 저장소가 실제로 풀어 준 나무만 읽고, 옮기지 못한 것은 그렇다고 알린다.
import type { ColumnOrigins } from './column-origin.js';
import { itemsOf, walk, type QueryNode } from './explain-tree.js';
import type { GuideColumn } from './guide.js';
import { withParticle } from './korean.js';
import { constantValues, type ConstantValue } from './sql-constant.js';

export interface Conditions {
  readonly texts: readonly string[];
  /** 글로 옮기지 못한 조건이 하나라도 있다 */
  readonly untranslated: boolean;
  /** 날짜나 분에 건 조건만 */
  readonly period: readonly string[];
}

const TIME_COLUMNS = new Set(['open_minute', 'day', 'slot_at', 'open_at', 'starts_at', 'sold_out_at']);
const UNIT_WORDS: Readonly<Record<string, string>> = { SEAT: '석', PERSON: '명', COUNT: '건', TICKET: '장', WON: '원', MINUTE: '분' };
const MIRRORED: Readonly<Record<string, string>> = { less: 'greater', greater: 'less', lessOrEquals: 'greaterOrEquals', greaterOrEquals: 'lessOrEquals' };
const AGGREGATE_WORDS: Readonly<Record<string, string>> = { sum: '합', avg: '평균', min: '가장 작은 값', max: '가장 큰 값', uniqExact: '서로 다른 수', count: '수' };
const ARITHMETIC: Readonly<Record<string, string>> = { plus: '+', minus: '−', multiply: '×', divide: '÷' };
const FILTERS = ['PREWHERE', 'WHERE', 'HAVING', 'QUALIFY'] as const;
/** 줄을 거르지만 글로 옮기지 않는 자리 */
const UNREAD_FILTERS = ['LIMIT BY', 'OFFSET'] as const;

const args = (node: QueryNode): readonly QueryNode[] => itemsOf(node, 'ARGUMENTS');
const nameOf = (node: QueryNode): string => node.fields.function_name ?? '';

/** text가 없으면 옮기지 못한 조건이다 */
interface ConditionPart {
  readonly text: string | undefined;
  readonly about: QueryNode;
}

class ConditionWriter {
  constructor(private readonly origins: ColumnOrigins) {}

  /** 조건 하나를 글로. 옮기지 못하면 undefined */
  write(node: QueryNode): string | undefined {
    if (node.kind !== 'FUNCTION') return undefined;
    const name = nameOf(node);
    if (name === 'and') return this.#all(this.parts(node).map((p) => p.text));
    if (name === 'or') return this.#joined(args(node), ' 또는 ');
    if (name === 'not') return this.#wrap(args(node)[0], (text) => `(${text})이 아닌 것`);
    if (name === 'isNull' || name === 'isNotNull') return this.#wrapName(args(node)[0], (label) => `${withParticle(label, ['이', '가'])} ${name === 'isNull' ? '비어 있음' : '비어 있지 않음'}`);
    return this.#comparison(node);
  }

  /** 'a 그리고 b'를 나누고, 같은 칸의 위아래 끝은 하나로 합친다 */
  parts(node: QueryNode): readonly ConditionPart[] {
    const flat = this.#flatten(node);
    const used = new Set<QueryNode>();
    const out: ConditionPart[] = [];
    for (const part of flat) {
      if (used.has(part)) continue;
      const mate = nameOf(part) === 'greaterOrEquals' ? flat.find((other) => !used.has(other) && nameOf(other) === 'lessOrEquals' && this.#sameColumn(part, other)) : undefined;
      const range = mate && this.#range(part, mate);
      if (range) used.add(mate!);
      out.push({ text: range ?? this.write(part), about: part });
    }
    return out;
  }

  #flatten(node: QueryNode): readonly QueryNode[] {
    return node.kind === 'FUNCTION' && nameOf(node) === 'and' ? args(node).flatMap((n) => this.#flatten(n)) : [node];
  }

  #all(texts: readonly (string | undefined)[]): string | undefined {
    return texts.includes(undefined) ? undefined : texts.join(' 그리고 ');
  }

  #joined(nodes: readonly QueryNode[], between: string): string | undefined {
    const texts = nodes.map((n) => this.write(n));
    return texts.includes(undefined) ? undefined : `(${texts.join(between)})`;
  }

  #wrap(node: QueryNode | undefined, wrap: (text: string) => string): string | undefined {
    const text = node && this.write(node);
    return text === undefined ? undefined : wrap(text);
  }

  #wrapName(node: QueryNode | undefined, wrap: (label: string) => string): string | undefined {
    const label = node && this.name(node);
    return label === undefined ? undefined : wrap(label);
  }

  #sameColumn(a: QueryNode, b: QueryNode): boolean {
    const [left, right] = [args(a)[0], args(b)[0]];
    return left?.kind === 'COLUMN' && right?.kind === 'COLUMN' && left.id === right.id;
  }

  #range(low: QueryNode, high: QueryNode): string | undefined {
    const column = this.#columnOf(args(low)[0]!);
    const [from] = valuesOf(args(low)[1]) ?? [];
    const [to] = valuesOf(args(high)[1]) ?? [];
    if (!column || from === undefined || to === undefined) return undefined;
    return `${headOf(column)} ${from}~${valueText(to, column)}`;
  }

  #comparison(node: QueryNode): string | undefined {
    let name = nameOf(node);
    let [left, right] = args(node);
    if (left?.kind === 'CONSTANT' && right?.kind !== 'CONSTANT') {
      [left, right] = [right, left];
      name = MIRRORED[name] ?? name;
    }
    if (!left || !right) return undefined;
    const label = this.name(left);
    const values = valuesOf(right);
    if (label === undefined || values === undefined) return undefined;
    const column = this.#columnOf(left);
    const subject = withParticle(label, ['이', '가']);
    const text = values.map((v) => valueText(v, column)).join(', ');
    const bound = `${column ? headOf(column) : label} ${text}`;
    switch (name) {
      case 'equals': return isTime(column) ? bound : `${subject} ${text}`;
      case 'notEquals': return `${subject} ${withParticle(text, ['이', '가'])} 아님`;
      case 'in': return values.length === 1 ? `${subject} ${text}` : `${subject} ${text} 가운데 하나`;
      case 'notIn': return values.length === 1 ? `${subject} ${withParticle(text, ['이', '가'])} 아님` : `${subject} ${text} 가운데 어느 것도 아님`;
      case 'less': return `${bound}보다 ${isTime(column) ? '앞' : '작음'}`;
      case 'greater': return `${bound}보다 ${isTime(column) ? '뒤' : '큼'}`;
      case 'lessOrEquals': return `${bound}까지`;
      case 'greaterOrEquals': return isTime(column) ? `${bound}부터` : `${bound} 이상`;
      default: return undefined;
    }
  }

  #columnOf(node: QueryNode): GuideColumn | undefined {
    return this.origins.originOf(node)?.column;
  }

  /** 칸이나 셈의 이름. 셈을 풀어 적지 못하면 undefined다 */
  name(node: QueryNode): string | undefined {
    if (node.kind === 'COLUMN') {
      const column = this.#columnOf(node);
      if (column) return column.label;
      const expression = this.origins.expressionOf(node);
      return expression && this.name(expression);
    }
    if (node.kind !== 'FUNCTION') return undefined;
    const name = nameOf(node);
    const inside = args(node);
    if (name === 'count' && inside.length === 0) return '줄 수';
    if (AGGREGATE_WORDS[name] && inside.length === 1) return this.#wrapName(inside[0], (label) => `${label}의 ${AGGREGATE_WORDS[name]}`);
    if (ARITHMETIC[name] && inside.length === 2) {
      const [a, b] = inside.map((n) => this.name(n) ?? numberText(n));
      return a !== undefined && b !== undefined ? `(${a} ${ARITHMETIC[name]} ${b})` : undefined;
    }
    return undefined;
  }
}

const isTime = (column: GuideColumn | undefined): boolean => column !== undefined && TIME_COLUMNS.has(column.name);
/** '오픈 뒤 분'은 '오픈 뒤 0~9분'처럼 읽는다 */
const headOf = (column: GuideColumn): string => (column.name === 'open_minute' ? '오픈 뒤' : column.label);
const valueText = (value: ConstantValue, column: GuideColumn | undefined): string => (value === null ? '없음' : typeof value === 'number' ? `${value.toLocaleString('ko-KR')}${UNIT_WORDS[column?.unit ?? ''] ?? ''}` : value);
const numberText = (node: QueryNode): string | undefined => {
  const [value] = valuesOf(node) ?? [];
  return typeof value === 'number' ? value.toLocaleString('ko-KR') : undefined;
};
/** 하위 질의를 셈한 상수는 값만 보고는 무슨 조건인지 알 수 없어 옮기지 않는다 */
function valuesOf(node: QueryNode | undefined): readonly ConstantValue[] | undefined {
  if (node?.kind !== 'CONSTANT' || [...walk(node)].some((n) => n.kind === 'QUERY')) return undefined;
  return constantValues(node);
}

/** 셈 안에 든 조건: sumIf의 마지막 인자, if·multiIf의 조건 자리 */
function conditionsInside(node: QueryNode): readonly QueryNode[] {
  const inside = args(node);
  const name = nameOf(node);
  if (/If$/.test(name) && node.fields.function_type === 'aggregate') return inside.slice(-1);
  if (name === 'if') return inside.slice(0, 1);
  if (name === 'multiIf') return inside.filter((_, i) => i % 2 === 0 && i < inside.length - 1);
  return [];
}

export function conditionsOf(root: QueryNode, origins: ColumnOrigins): Conditions {
  const writer = new ConditionWriter(origins);
  const texts = new Set<string>();
  const period = new Set<string>();
  let untranslated = false;
  const add = (part: { readonly text: string | undefined; readonly about?: QueryNode }, before = ''): void => {
    if (part.text === undefined) {
      untranslated = true;
      return;
    }
    texts.add(`${before}${part.text}`);
    if (part.about && [...origins.columnsIn(part.about)].some((c) => TIME_COLUMNS.has(c.column.name))) period.add(part.text);
  };
  const isAlwaysTrue = (n: QueryNode): boolean => n.kind === 'CONSTANT' && constantValues(n)?.[0] === 1;

  for (const node of walk(root)) {
    // 짝이 없는 줄을 버리는 결합과 겹치는 줄을 버리는 합치기도 줄을 거른다
    if (node.kind === 'JOIN' && !/^LEFT$/i.test(node.fields.kind ?? '')) untranslated = true;
    if (node.kind === 'UNION' && !/ALL/i.test(node.fields.union_mode ?? '')) untranslated = true;
    if (node.kind === 'FUNCTION') for (const c of conditionsInside(node)) for (const part of writer.parts(c)) add(part, '셈에 넣은 것: ');
    if (node.kind !== 'QUERY') continue;
    for (const section of FILTERS) for (const filter of node.sections.get(section) ?? []) if (!isAlwaysTrue(filter)) for (const part of writer.parts(filter)) add(part);
    if (UNREAD_FILTERS.some((s) => node.sections.has(s))) untranslated = true;
    const [limit] = node.sections.get('LIMIT') ?? [];
    const lines = limit && numberText(limit);
    if (limit) add({ text: lines && `앞의 ${lines}줄만` });
  }
  return { texts: [...texts], untranslated, period: [...period] };
}
