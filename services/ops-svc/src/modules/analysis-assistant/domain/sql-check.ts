// AI가 쓴 SQL을 저장소가 풀어 준 결과로 검사한다(docs/features/analytics.md §8.6.4, ADR-0669 결정 9·14, A-T30).
// 규칙을 어긴 것(VIOLATION)은 다시 시키지 않는다: 무엇에 막혔는지 알려 주면 비켜 가는 SQL을 쓰도록 돕는 셈이 된다.
// 단순한 실수(MISTAKE)만 한 번 고치게 하고, 그때 돌려주는 것은 오류의 종류와 AI가 쓴 이름뿐이다.
import { ColumnOrigins, VIEW_PREFIX, type ColumnOrigin } from './column-origin.js';
import { itemsOf, readIndented, readQueryTree, walk, type QueryNode, type TextNode } from './explain-tree.js';
import type { AssistantGuide, GuideColumn, NameList } from './guide.js';
import { similarNames } from './names.js';
import { conditionsOf, type Conditions } from './sql-conditions.js';
import { constantValues } from './sql-constant.js';
import { ALLOWED_FUNCTIONS } from './sql-functions.js';
import type { ViolationReason } from './sql-text.js';
import { tierTotalPlanOf, type TierTotalPlan } from './tier-totals.js';

export type MistakeCode = 'SYNTAX' | 'UNKNOWN_COLUMN' | 'UNKNOWN_FUNCTION' | 'UNKNOWN_TABLE' | 'NOT_GROUPED' | 'WRONG_TYPE' | 'NAME_NOT_FOUND' | 'NAME_NOT_EXACT' | 'COLUMNS_DIFFER' | 'TOO_MANY_COLUMNS' | 'EVENT_NOT_SPLIT' | 'TOO_MANY_ROWS';

export interface SqlMistake {
  readonly code: MistakeCode;
  /** AI가 쓴 SQL에 있는 이름만 넣는다 */
  readonly name?: string;
  /** 이름이 틀렸을 때 비슷한 실제 이름 */
  readonly similar?: readonly string[];
}

/** 결과 칸이 어떤 뜻의 칸에서 왔는지. 그릴 수 있는 그림을 여기서 고른다 */
export type ColumnRole = 'EVENT' | 'TIME' | 'STAGE' | 'STAGE_ORDER' | 'SECTION' | 'TIER' | 'OTHER';

export interface SqlAnalysis {
  readonly columns: readonly { readonly name: string; readonly role: ColumnRole }[];
  readonly conditions: Conditions;
  readonly tierTotals: TierTotalPlan;
}

export type SqlRefusal =
  | { readonly kind: 'VIOLATION'; readonly reason: ViolationReason }
  | { readonly kind: 'MISTAKE'; readonly mistake: SqlMistake }
  | { readonly kind: 'UNREADABLE' };
export type SqlVerdict = { readonly kind: 'OK'; readonly analysis: SqlAnalysis } | SqlRefusal;

export interface SqlContext {
  readonly guide: AssistantGuide;
  /** 이번 질문이 보는 회차의 실제 이름들 */
  readonly names: Readonly<Record<NameList, readonly string[]>>;
  readonly eventCount: number;
  /** AI가 적어 낸 결과 칸의 이름 */
  readonly declared: readonly string[];
}

export const RESULT_COLUMNS_MAX = 8;

const violation = (reason: ViolationReason): SqlRefusal => ({ kind: 'VIOLATION', reason });
const mistake = (code: MistakeCode, extra: Omit<SqlMistake, 'code'> = {}): SqlRefusal => ({ kind: 'MISTAKE', mistake: { code, ...extra } });

function* textNodes(node: TextNode): Generator<TextNode> {
  yield node;
  for (const child of node.children) yield* textNodes(child);
}

/** 문장의 뼈대(EXPLAIN AST). 이 검사를 지나야 이름 풀이를 시킨다: 이름을 푸는 동안 표 함수가 바깥을 부른다 */
export function checkStatement(ast: string): SqlRefusal | undefined {
  const root = readIndented(ast, 1);
  if (!root) return { kind: 'UNREADABLE' };
  if (!root.text.startsWith('SelectWithUnionQuery')) return violation('NOT_ONE_SELECT');
  for (const node of textNodes(root)) {
    // FORMAT·INTO OUTFILE은 뿌리에 둘째 가지로, SETTINGS는 Set으로 나온다
    if (node.text.startsWith('SelectWithUnionQuery') && node.children.length !== 1) return violation('FORBIDDEN_SETTING');
    if (/^Set(?:Query)?\b/.test(node.text)) return violation('FORBIDDEN_SETTING');
    const [kind, name = ''] = node.text.split(' ');
    if (kind === 'Function' && !ALLOWED_FUNCTIONS.has(name.toLowerCase())) return violation('FORBIDDEN_FUNCTION');
    if (kind === 'TableIdentifier' && name.includes('.') && !name.startsWith(`${VIEW_PREFIX}ast_`)) return violation('FORBIDDEN_TABLE');
  }
  return undefined;
}

const READABLE = new Set(['QUERY', 'UNION', 'TABLE', 'COLUMN', 'CONSTANT', 'FUNCTION', 'LIST', 'SORT', 'WINDOW', 'JOIN', 'CROSS_JOIN']);

function checkReach(nodes: readonly QueryNode[], origins: ColumnOrigins): SqlRefusal | undefined {
  if (nodes.some((n) => n.kind === 'TABLE_FUNCTION')) return violation('FORBIDDEN_TABLE');
  if (nodes.some((n) => !READABLE.has(n.kind))) return { kind: 'UNREADABLE' };
  const tables = nodes.filter((n) => n.kind === 'TABLE');
  if (tables.length === 0 || tables.some((t) => !origins.viewOf(t))) return violation('FORBIDDEN_TABLE');
  if (nodes.some((n) => n.kind === 'FUNCTION' && !ALLOWED_FUNCTIONS.has((n.fields.function_name ?? '').toLowerCase()))) return violation('FORBIDDEN_FUNCTION');
  const unknown = nodes.find((n) => n.kind === 'COLUMN' && origins.sourceOf(n)?.kind === 'TABLE' && !origins.originOf(n));
  return unknown && mistake('UNKNOWN_COLUMN', { name: unknown.fields.column_name ?? '' });
}

const EXACT_COMPARISONS = new Set(['equals', 'notEquals', 'in', 'notIn']);
const LOOSE_COMPARISONS = new Set(['like', 'notLike', 'ilike', 'notILike', 'less', 'greater', 'lessOrEquals', 'greaterOrEquals', 'transform', 'caseWithExpression']);
const isListed = (column: GuideColumn): boolean => column.names !== undefined || column.values !== undefined;

/** 글자로 남는 함수 안에 든 이름 칸(lower(tier_name))을 찾는다. 집계 안의 조건은 따로 검사되므로 들어가지 않는다 */
function listedInside(node: QueryNode, origins: ColumnOrigins): GuideColumn | undefined {
  if (node.kind === 'COLUMN') {
    const column = origins.originOf(node)?.column;
    return column && isListed(column) ? column : undefined;
  }
  if (node.kind !== 'FUNCTION' || !/String/.test(node.fields.result_type ?? '') || node.fields.function_type !== 'ordinary') return undefined;
  for (const argument of itemsOf(node, 'ARGUMENTS')) {
    const found = listedInside(argument, origins);
    if (found) return found;
  }
  return undefined;
}

function checkNames(nodes: readonly QueryNode[], origins: ColumnOrigins, names: SqlContext['names']): SqlRefusal | undefined {
  for (const node of nodes) {
    const name = node.fields.function_name ?? '';
    if (node.kind !== 'FUNCTION' || (!EXACT_COMPARISONS.has(name) && !LOOSE_COMPARISONS.has(name))) continue;
    const sides = itemsOf(node, 'ARGUMENTS');
    const column = sides.map((s) => listedInside(s, origins)).find((c) => c !== undefined);
    if (!column || sides.every((s) => s.kind === 'COLUMN')) continue;
    const constant = sides.find((s) => s.kind === 'CONSTANT');
    const isDirect = sides.some((s) => origins.originOf(s)?.column === column);
    const values = constant && constantValues(constant);
    if (!EXACT_COMPARISONS.has(name) || !isDirect || !values) return mistake('NAME_NOT_EXACT', { name: column.name });
    const real = column.names ? names[column.names] : column.values!;
    const wrong = values.find((v) => typeof v !== 'string' || !real.includes(v));
    if (wrong !== undefined) return mistake('NAME_NOT_FOUND', { name: String(wrong), similar: similarNames(String(wrong), real) });
  }
  return undefined;
}

const EVENT_COLUMN = 'event_label';
const reaches = (nodes: readonly QueryNode[], origins: ColumnOrigins): boolean => nodes.some((n) => origins.originOf(n)?.column.name === EVENT_COLUMN);

/** 회차가 둘 이상이면 뷰를 바로 읽는 묶음마다 회차로 나누고, 답에도 회차 칸이 있어야 한다. 아니면 두 공연의 숫자가 더해진다 */
function isEventSplit(root: QueryNode, nodes: readonly QueryNode[], origins: ColumnOrigins): boolean {
  const outer = nodes.find((n) => n.kind === 'QUERY');
  if (!outer || !reaches(itemsOf(outer, 'PROJECTION'), origins)) return false;
  return nodes
    .filter((n) => n.kind === 'QUERY' && (n.sections.get('JOIN TREE') ?? []).some((j) => j.kind !== 'QUERY' && j.kind !== 'UNION'))
    .filter((n) => n.sections.has('GROUP BY') || itemsOf(n, 'PROJECTION').some((p) => [...walk(p)].some((x) => x.fields.function_type === 'aggregate')))
    .every((n) => reaches(itemsOf(n, 'GROUP BY'), origins));
}

function checkShape(root: QueryNode, nodes: readonly QueryNode[], origins: ColumnOrigins, context: SqlContext): SqlRefusal | undefined {
  const outer = nodes.find((n) => n.kind === 'QUERY')!;
  const produced = (root.projected.length > 0 ? root : outer).projected.map((p) => p.name);
  if (produced.length > RESULT_COLUMNS_MAX) return mistake('TOO_MANY_COLUMNS');
  if (produced.length !== context.declared.length || produced.some((name) => !context.declared.includes(name))) return mistake('COLUMNS_DIFFER', { name: produced.find((n) => !context.declared.includes(n)) ?? produced[0] ?? '' });
  if (context.eventCount > 1 && !isEventSplit(root, nodes, origins)) return mistake('EVENT_NOT_SPLIT');
  return undefined;
}

const TIME_NAMES = new Set(['open_minute', 'day', 'slot_at']);
const ROLE_OF_COLUMN: Readonly<Record<string, ColumnRole>> = { event_label: 'EVENT', stage_name: 'STAGE', stage_order: 'STAGE_ORDER', section_name: 'SECTION', tier_name: 'TIER' };

function roleOf(projection: QueryNode, origins: ColumnOrigins): ColumnRole {
  const origin = origins.originOf(projection);
  if (origin && ROLE_OF_COLUMN[origin.column.name]) return ROLE_OF_COLUMN[origin.column.name]!;
  const isAggregated = [...walk(projection)].some((n) => n.kind === 'FUNCTION' && n.fields.function_type !== 'ordinary');
  const used: ColumnOrigin[] = [...origins.columnsIn(projection)];
  return !isAggregated && used.length > 0 && used.every((o) => TIME_NAMES.has(o.column.name)) ? 'TIME' : 'OTHER';
}

/** 이름 풀이(EXPLAIN QUERY TREE)를 보고 실행해도 되는지 정한다 */
export function checkQueryTree(text: string, context: SqlContext): SqlVerdict {
  const root = readQueryTree(text);
  if (!root) return { kind: 'UNREADABLE' };
  const nodes = [...walk(root)];
  const origins = new ColumnOrigins(root, context.guide);
  const found = checkReach(nodes, origins) ?? checkNames(nodes, origins, context.names) ?? checkShape(root, nodes, origins, context);
  if (found) return found;
  const outer = nodes.find((n) => n.kind === 'QUERY')!;
  const projections = itemsOf(outer, 'PROJECTION');
  const conditions = conditionsOf(root, origins);
  return {
    kind: 'OK',
    analysis: {
      columns: outer.projected.map((p, i) => ({ name: p.name, role: projections[i] ? roleOf(projections[i], origins) : 'OTHER' })),
      conditions,
      tierTotals: tierTotalPlanOf(root, origins, conditions),
    },
  };
}

/** 저장소가 낸 오류 번호를 갈래로 나눈다. 모르는 번호는 undefined이고, 부른 쪽은 다시 시키지 않는다 */
const MISTAKE_OF_ERROR: Readonly<Record<number, MistakeCode>> = { 62: 'SYNTAX', 47: 'UNKNOWN_COLUMN', 46: 'UNKNOWN_FUNCTION', 60: 'UNKNOWN_TABLE', 81: 'UNKNOWN_TABLE', 215: 'NOT_GROUPED', 43: 'WRONG_TYPE', 386: 'WRONG_TYPE', 53: 'WRONG_TYPE', 42: 'WRONG_TYPE', 184: 'NOT_GROUPED', 396: 'TOO_MANY_ROWS' };
const TOO_BIG_ERRORS = new Set([158, 159, 160, 241, 307]);
/** 권한(497), 읽기 전용(164), 설정(115·452) */
const VIOLATION_ERRORS: Readonly<Record<number, ViolationReason>> = { 497: 'FORBIDDEN_TABLE', 164: 'NOT_ONE_SELECT', 115: 'FORBIDDEN_SETTING', 452: 'FORBIDDEN_SETTING' };

export type StoreErrorKind = { readonly kind: 'MISTAKE'; readonly mistake: SqlMistake } | { readonly kind: 'TOO_BIG' } | { readonly kind: 'VIOLATION'; readonly reason: ViolationReason } | { readonly kind: 'UNKNOWN' };

export function kindOfStoreError(code: number): StoreErrorKind {
  const known = MISTAKE_OF_ERROR[code];
  if (known) return { kind: 'MISTAKE', mistake: { code: known } };
  if (TOO_BIG_ERRORS.has(code)) return { kind: 'TOO_BIG' };
  const reason = VIOLATION_ERRORS[code];
  return reason ? { kind: 'VIOLATION', reason } : { kind: 'UNKNOWN' };
}
