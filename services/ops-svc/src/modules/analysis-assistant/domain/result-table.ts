// 질의 결과의 표(docs/features/analytics.md §8.6.5). 지표로 답하든 AI의 SQL로 답하든 같은 모양이다.
import type { ColumnRole } from './sql-check.js';
import type { Unit } from './units.js';

export type Cell = string | number | null;

export interface ResultColumn {
  readonly name: string;
  readonly label: string;
  readonly unit: Unit;
  readonly type: 'TEXT' | 'NUMBER';
  readonly role: ColumnRole;
}

export interface ResultTable {
  readonly columns: readonly ResultColumn[];
  readonly rows: readonly (readonly Cell[])[];
  /** 줄마다 단위가 다른 표(지표 여럿)에서 수 칸의 단위 */
  readonly rowUnits?: readonly Unit[];
}

export const unitAt = (table: ResultTable, row: number, column: number): Unit => {
  const own = table.columns[column]?.unit ?? 'NONE';
  return own === 'NONE' ? (table.rowUnits?.[row] ?? 'NONE') : own;
};

export const columnIndex = (table: ResultTable, name: string): number => table.columns.findIndex((c) => c.name === name);

/** 셀 수 없는 값(빈칸)은 0이 아니다 */
export const isAllZero = (table: ResultTable): boolean => {
  const numbers = table.rows.flatMap((row) => row.filter((_, i) => table.columns[i]?.type === 'NUMBER'));
  return numbers.length > 0 && numbers.every((n) => n === 0);
};

const NUMERIC = /^(?:Nullable\()?(?:U?Int\d+|Float\d+|Decimal(?:\d+)?(?:\(|\)|$))/;
export const isNumericType = (type: string): boolean => NUMERIC.test(type.replace(/^LowCardinality\(/, ''));

/** 저장소는 64비트 정수를 글자로 준다 */
export function cellOf(raw: unknown, numeric: boolean): Cell {
  if (raw === null || raw === undefined) return null;
  if (!numeric) return String(raw);
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}
