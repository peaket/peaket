// 답변의 그림 여덟 가지와, 결과로 그릴 수 있는 것을 고르는 규칙(docs/features/analytics.md §8.6.5·§8.6.7).
import type { ColumnRole } from './sql-check.js';
import type { ResultColumn, ResultTable } from './result-table.js';

export const TEMPLATES = ['stat', 'timeline', 'bars', 'funnel', 'table', 'summary', 'heatmap', 'sections'] as const;
export type Template = (typeof TEMPLATES)[number];

export interface Block {
  readonly template: Template;
  readonly title: string;
  /** 이름이나 시각을 읽는 칸 */
  readonly label: string | null;
  /** 수를 읽는 칸 */
  readonly value: string | null;
  /** 묶음을 나누는 칸(시간 흐름의 선, 시간 × 등급의 등급) */
  readonly series: string | null;
  /** 전체를 읽는 칸(구역별 좌석의 전체 좌석) */
  readonly total: string | null;
  /** 종합 요약의 짚을 점 */
  readonly points: readonly string[];
}

const BARS_MAX = 12;
const STAT_ROWS_MAX = 4;
const SUMMARY_ROWS_MAX = 12;
const SERIES_MAX = 3;

const withRole = (table: ResultTable, role: ColumnRole): ResultColumn | undefined => table.columns.find((c) => c.role === role);
const numbers = (table: ResultTable): readonly ResultColumn[] => table.columns.filter((c) => c.type === 'NUMBER' && c.role !== 'TIME' && c.role !== 'STAGE_ORDER');
const names = (table: ResultTable): readonly ResultColumn[] => table.columns.filter((c) => c.type === 'TEXT' && c.role !== 'TIME');
const distinct = (table: ResultTable, column: ResultColumn | undefined): number => new Set(table.rows.map((row) => row[table.columns.indexOf(column!)])).size;
/** 이름 하나에 줄 하나여야 막대로 그릴 수 있다 */
const isOneRowPerName = (table: ResultTable, column: ResultColumn | undefined): boolean => column !== undefined && distinct(table, column) === table.rows.length;

const CAN_DRAW: Readonly<Record<Template, (table: ResultTable) => boolean>> = {
  stat: (t) => numbers(t).length > 0 && t.rows.length <= STAT_ROWS_MAX,
  timeline: (t) => withRole(t, 'TIME') !== undefined && numbers(t).length > 0 && t.rows.length > 1,
  bars: (t) => numbers(t).length > 0 && t.rows.length <= BARS_MAX && names(t).some((c) => isOneRowPerName(t, c)),
  funnel: (t) => isOneRowPerName(t, withRole(t, 'STAGE')) && numbers(t).length > 0 && t.rows.length > 1,
  table: () => true,
  summary: (t) => numbers(t).length > 0 && t.rows.length > 1 && t.rows.length <= SUMMARY_ROWS_MAX,
  heatmap: (t) => withRole(t, 'TIME') !== undefined && names(t).length > 0 && numbers(t).length > 0 && distinct(t, names(t)[0]) > 1,
  sections: (t) => isOneRowPerName(t, withRole(t, 'SECTION')) && numbers(t).length > 1,
};

export const drawable = (table: ResultTable): readonly Template[] => (table.rows.length === 0 ? [] : TEMPLATES.filter((t) => CAN_DRAW[t](table)));

/** 이 그림이 이 결과로 그려지는지. AI가 고른 칸이 그림에 맞는지도 본다 */
export function isDrawable(block: Block, table: ResultTable): boolean {
  if (!drawable(table).includes(block.template)) return false;
  const column = (name: string | null): ResultColumn | undefined => table.columns.find((c) => c.name === name);
  const [label, value, series, total] = [column(block.label), column(block.value), column(block.series), column(block.total)];
  const isNumber = value?.type === 'NUMBER';
  switch (block.template) {
    case 'table': return true;
    case 'stat':
    case 'summary': return isNumber;
    case 'timeline': return label?.role === 'TIME' && isNumber && (block.series === null ? distinct(table, label) === table.rows.length : series !== undefined && series !== label && distinct(table, series) <= SERIES_MAX);
    case 'bars': return isNumber && isOneRowPerName(table, label);
    case 'funnel': return label?.role === 'STAGE' && isNumber;
    case 'heatmap': return label?.role === 'TIME' && isNumber && series?.type === 'TEXT';
    case 'sections': return label?.role === 'SECTION' && isNumber && total?.type === 'NUMBER' && total !== value;
  }
}

const block = (template: Template, title: string, o: Partial<Pick<Block, 'label' | 'value' | 'series' | 'total'>> = {}): Block => ({ template, title, label: null, value: null, series: null, total: null, points: [], ...o });

/** 그림마다 쓸 칸을 서버가 정한다. [다른 모양으로 보기]와 AI의 형식이 두 번 틀린 때에 쓴다 */
export function blockFor(template: Template, table: ResultTable): Block | undefined {
  const [value, second] = numbers(table);
  const time = withRole(table, 'TIME');
  const title = value?.label ?? '결과';
  const uniqueName = names(table).find((c) => isOneRowPerName(table, c));
  const candidate = ((): Block => {
    switch (template) {
      case 'timeline': return block(template, title, { label: time?.name ?? null, value: value?.name ?? null, series: distinct(table, time) === table.rows.length ? null : (names(table)[0]?.name ?? null) });
      case 'bars': return block(template, title, { label: uniqueName?.name ?? null, value: value?.name ?? null });
      case 'funnel': return block(template, title, { label: withRole(table, 'STAGE')?.name ?? null, value: value?.name ?? null });
      case 'heatmap': return block(template, title, { label: time?.name ?? null, value: value?.name ?? null, series: names(table)[0]?.name ?? null });
      case 'sections': return block(template, title, { label: withRole(table, 'SECTION')?.name ?? null, ...sectionColumns(value, second) });
      case 'stat':
      case 'summary': return block(template, title, { label: names(table)[0]?.name ?? null, value: value?.name ?? null });
      case 'table': return block(template, title);
    }
  })();
  return isDrawable(candidate, table) ? candidate : undefined;
}

/** [다른 모양으로 보기]에 나오는 그림들. 열이 맞는 것만 나온다 */
export const alternativesOf = (table: ResultTable): readonly Block[] => drawable(table).flatMap((t) => blockFor(t, table) ?? []);

/** 전체 좌석 칸은 이름표에 '좌석 수'가 든 칸이다. 없으면 뒤의 칸을 전체로 본다 */
function sectionColumns(first: ResultColumn | undefined, second: ResultColumn | undefined): Pick<Block, 'value' | 'total'> {
  const isTotal = (c: ResultColumn | undefined): boolean => c?.label.includes('좌석 수') === true || c?.label.includes('전체') === true;
  return isTotal(first) ? { value: second?.name ?? null, total: first?.name ?? null } : { value: first?.name ?? null, total: second?.name ?? null };
}

/** 결과의 모양을 위에서부터 보고 그림 하나를 고른다(§8.6.5의 6) */
export function fallbackBlock(table: ResultTable): Block {
  const [name, ...otherNames] = names(table);
  const isNameAndNumber = name !== undefined && otherNames.length === 0 && numbers(table).length === 1;
  const inOrder: readonly [boolean, Template][] = [
    [table.rows.length === 1 && numbers(table).length > 0 && numbers(table).length <= 4, 'stat'],
    [withRole(table, 'STAGE') !== undefined, 'funnel'],
    [withRole(table, 'TIME') !== undefined, 'timeline'],
    [isNameAndNumber && table.rows.length <= BARS_MAX, 'bars'],
  ];
  for (const [fits, template] of inOrder) {
    const found = fits ? blockFor(template, table) : undefined;
    if (found) return found;
  }
  return block('table', '결과');
}
