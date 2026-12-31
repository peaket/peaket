// 답의 표와 그림 설정을 그림마다의 값으로 바꾼다(docs/features/analytics.md §8.6.7). 칸을 찾지 못하면 null이고, 화면은 표로 보인다.
import type { AnalysisBlock, AnalysisColumn, AnalysisTable } from '@peaket/api-client/model';
import { cellText, unitOf, unitWord } from './assistant-text';

type Cell = AnalysisTable['rows'][number][number];

const columnAt = (table: AnalysisTable, name: string | null): number => (name === null ? -1 : table.columns.findIndex((c) => c.name === name));
const numberIn = (cell: Cell | undefined): number | null => (typeof cell === 'number' ? cell : null);
/** 분 칸은 '12분', 날짜와 이름은 그대로 */
const labelIn = (cell: Cell | undefined, column: AnalysisColumn | undefined): string => cellText(cell ?? null, column?.unit ?? 'NONE');

export interface NamedNumber {
  name: string;
  value: number | null;
  text: string;
}

export function namedNumbers(block: AnalysisBlock, table: AnalysisTable): readonly NamedNumber[] | null {
  const [label, value] = [columnAt(table, block.label), columnAt(table, block.value)];
  const column = table.columns[value];
  if (!column) return null;
  return table.rows.map((row, i) => ({ name: label < 0 ? column.label : labelIn(row[label], table.columns[label]), value: numberIn(row[value]), text: cellText(row[value] ?? null, unitOf(table, i, column)) }));
}

export interface StageDrop extends NamedNumber {
  /** 첫 단계에 대한 비율. 막대의 길이다 */
  share: number;
  /** 앞 단계에서 남은 비율 */
  kept: number | null;
}
export function stageDrops(block: AnalysisBlock, table: AnalysisTable): readonly StageDrop[] | null {
  const steps = namedNumbers(block, table);
  const first = steps?.[0]?.value;
  if (!steps || !first) return null;
  return steps.map((step, i) => {
    const before = i === 0 ? null : steps[i - 1]!.value;
    return { ...step, share: (step.value ?? 0) / first, kept: before && step.value !== null ? step.value / before : null };
  });
}

export interface TimelineData {
  labels: string[];
  series: { id: string; label: string; data: (number | null)[] }[];
  unit: string;
}
export function timelineData(block: AnalysisBlock, table: AnalysisTable): TimelineData | null {
  const [time, value, split] = [columnAt(table, block.label), columnAt(table, block.value), columnAt(table, block.series)];
  const column = table.columns[value];
  if (time < 0 || !column) return null;
  const isRatio = column.unit === 'RATIO';
  const keyOf = (row: readonly Cell[]): string => labelIn(row[time], table.columns[time]);
  const labels = [...new Set(table.rows.map(keyOf))];
  const names = split < 0 ? [column.label] : [...new Set(table.rows.map((row) => String(row[split] ?? '')))];
  const series = names.map((name) => {
    const own = new Map(table.rows.filter((row) => split < 0 || String(row[split] ?? '') === name).map((row) => [keyOf(row), numberIn(row[value])]));
    // 그 시각에 줄이 없으면 0이 아니라 비운다
    return { id: name, label: name, data: labels.map((l) => scaled(own.get(l) ?? null, isRatio)) };
  });
  return { labels, series, unit: unitWord(column.unit) };
}
const scaled = (value: number | null, isRatio: boolean): number | null => (value !== null && isRatio ? value * 100 : value);

export interface HeatmapData {
  times: readonly string[];
  names: readonly string[];
  /** names × times. 줄이 없으면 null */
  cells: readonly (readonly { value: number | null; text: string; strength: number }[])[];
}
export function heatmapData(block: AnalysisBlock, table: AnalysisTable): HeatmapData | null {
  const [time, value, split] = [columnAt(table, block.label), columnAt(table, block.value), columnAt(table, block.series)];
  const column = table.columns[value];
  if (time < 0 || split < 0 || !column) return null;
  const timeOf = (row: readonly Cell[]): string => labelIn(row[time], table.columns[time]);
  const times = [...new Set(table.rows.map(timeOf))];
  const names = [...new Set(table.rows.map((row) => String(row[split] ?? '')))];
  const highest = Math.max(...table.rows.map((row) => numberIn(row[value]) ?? 0), 0);
  const cells = names.map((name) =>
    times.map((t) => {
      const row = table.rows.find((r) => String(r[split] ?? '') === name && timeOf(r) === t);
      const number = numberIn(row?.[value]);
      return { value: number, text: row ? cellText(row[value] ?? null, column.unit) : '없음', strength: number !== null && highest > 0 ? Math.max(0, number) / highest : 0 };
    }),
  );
  return { times, names, cells };
}

export interface SectionSeats {
  name: string;
  sold: number;
  total: number;
  ratio: number;
}
export function sectionSeats(block: AnalysisBlock, table: AnalysisTable): readonly SectionSeats[] | null {
  const [name, sold, total] = [columnAt(table, block.label), columnAt(table, block.value), columnAt(table, block.total)];
  if (name < 0 || sold < 0 || total < 0) return null;
  return table.rows.map((row) => {
    const [own, all] = [numberIn(row[sold]) ?? 0, numberIn(row[total]) ?? 0];
    return { name: String(row[name] ?? ''), sold: own, total: all, ratio: all > 0 ? own / all : 0 };
  });
}
