// 답의 표를 CSV로(docs/features/analytics.md §8.6.9, A-T31). 화면에 보이는 결과만 담고, 수식으로 읽힐 글은 막는다(ASVS v5.0.0-1.2.10).
import type { Question } from '../domain/question.js';
import type { Cell } from '../domain/result-table.js';

export interface CsvFile {
  readonly name: string;
  readonly body: string;
}

const FORMULA = /^[=+\-@\t\r]/;
const cell = (value: Cell): string => {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  const safe = FORMULA.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

export function csvOf({ questionId, answer }: Question): CsvFile {
  const { table, provenance } = answer!;
  const isAiQuery = provenance.source === 'AI_SQL';
  const about: readonly (readonly Cell[])[] = [
    ...(isAiQuery ? [['AI가 쓴 계산. 정산과 파트너 보고에 쓰지 마세요']] : []),
    ['계산', provenance.restated],
    ['기간', provenance.period],
    ...(provenance.conditions.length > 0 ? [['건 조건', provenance.conditions.join(' · ')]] : []),
    ...(provenance.hasUntranslatedCondition ? [['건 조건', '글로 옮기지 못한 조건이 있습니다']] : []),
  ];
  const hasUnits = table.rowUnits !== undefined;
  const header = [...table.columns.map((c) => (c.unit === 'NONE' ? c.label : `${c.label}(${c.unit})`)), ...(hasUnits ? ['단위'] : [])];
  const rows = table.rows.map((row, i) => [...row, ...(hasUnits ? [table.rowUnits![i] ?? null] : [])]);
  const lines = [...about, header, ...rows].map((line) => line.map(cell).join(','));
  // 엑셀이 한글을 알아보게 앞에 바이트 순서 표시를 둔다
  return { name: `${isAiQuery ? 'ai-query' : 'analysis'}-${questionId.slice(0, 8)}.csv`, body: `\uFEFF${lines.join('\r\n')}\r\n` };
}
