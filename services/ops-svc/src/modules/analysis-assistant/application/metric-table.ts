// 고른 지표를 전용 뷰에서 읽는다(docs/features/analytics.md §8.6.2). SQL은 서버가 정해 둔 것 하나이고, 지표 이름은 매개변수로만 들어간다.
import type { GuideMetric } from '../domain/guide.js';
import type { AnalyticsReader, StoreRows } from '../domain/ports.js';
import { cellOf, type Cell, type ResultColumn, type ResultTable } from '../domain/result-table.js';
import type { ColumnRole } from '../domain/sql-check.js';
import { UNITS, type Unit } from '../domain/units.js';
import { GUIDE } from '../gen/guide.js';

const METRIC_SQL = `SELECT event_label, metric, metric_name, breakdown_name, unit, value, baseline_median, baseline_min, baseline_max
FROM gold.ast_metric
WHERE has({metrics:Array(String)}, metric)
ORDER BY indexOf({metrics:Array(String)}, metric), event_label,
         indexOf(['전체', '대기열 진입', '입장', '첫 좌석 잡기', '결제 접수', '결제 승인', '발권'], breakdown_name), breakdown_name
LIMIT 500`;

export const metricsByName: ReadonlyMap<string, GuideMetric> = new Map(GUIDE.metrics.map((m) => [m.name, m]));
export const metricsOf = (names: readonly string[]): readonly GuideMetric[] => names.flatMap((n) => metricsByName.get(n) ?? []);
export const namedMetrics = (names: readonly string[]) => metricsOf(names).map(({ name, label }) => ({ name, label }));

/** 앞 단계를 셈한 지표는 단계별 감소로 그릴 수 있다 */
const STAGED = new Set(['stage_conversion', 'funnel', 'queue']);
const WHOLE = '전체';

/** 지표 이름은 사전에서 온 것만 들어온다. 배열 매개변수 글은 작은따옴표로 싼다 */
const arrayParam = (names: readonly string[]): string => `[${names.map((n) => `'${n}'`).join(',')}]`;

export interface MetricQuery {
  readonly metrics: readonly string[];
  readonly eventIds: readonly string[];
  readonly withBaseline: boolean;
  readonly signal?: AbortSignal;
}

export async function readMetrics(reader: AnalyticsReader, q: MetricQuery): Promise<ResultTable> {
  const known = q.metrics.filter((n) => metricsByName.has(n));
  const result = await reader.query(METRIC_SQL, { eventIds: q.eventIds, params: { metrics: arrayParam(known) }, ...(q.signal ? { signal: q.signal } : {}) });
  return metricTable(result, { ...q, metrics: known });
}

interface Field {
  readonly shown: boolean;
  readonly column: ResultColumn;
  readonly read: (row: Readonly<Record<string, unknown>>) => Cell;
}

function metricTable(result: StoreRows, q: MetricQuery): ResultTable {
  const rows = result.rows.map((row) => Object.fromEntries(result.columns.map((c, i) => [c.name, row[i]])));
  const units = rows.map((r) => (UNITS as readonly string[]).includes(String(r.unit)) ? (r.unit as Unit) : 'NONE');
  const isSameUnit = new Set(units).size <= 1;
  const isStaged = q.metrics.length === 1 && STAGED.has(q.metrics[0]!);
  const text = (name: string, label: string, role: ColumnRole, shown: boolean): Field => ({ shown, column: { name, label, unit: 'NONE', type: 'TEXT', role }, read: (r) => cellOf(r[name], false) });
  const number = (name: string, label: string, shown: boolean): Field => ({ shown, column: { name, label, unit: isSameUnit ? (units[0] ?? 'NONE') : 'NONE', type: 'NUMBER', role: 'OTHER' }, read: (r) => cellOf(r[name], true) });
  const only = q.metrics.length === 1 ? metricsByName.get(q.metrics[0]!) : undefined;
  const fields = [
    text('event_label', '회차', 'EVENT', q.eventIds.length > 1),
    text('metric_name', '지표', 'OTHER', q.metrics.length > 1),
    text('breakdown_name', '나눔', isStaged ? 'STAGE' : 'OTHER', rows.some((r) => r.breakdown_name !== WHOLE)),
    number('value', only?.label ?? '값', true),
    number('baseline_median', '같은 규모의 중앙값', q.withBaseline),
    number('baseline_min', '같은 규모의 최솟값', q.withBaseline),
    number('baseline_max', '같은 규모의 최댓값', q.withBaseline),
  ].filter((f) => f.shown);
  return { columns: fields.map((f) => f.column), rows: rows.map((r) => fields.map((f) => f.read(r))), ...(isSameUnit ? {} : { rowUnits: units }) };
}

/** 회차를 모두 더한 지표의 값. 등급 합계를 견줄 때만 쓴다. 하나라도 셀 수 없으면 null이다 */
export async function metricTotals(reader: AnalyticsReader, metrics: readonly string[], eventIds: readonly string[], signal?: AbortSignal): Promise<Readonly<Record<string, number | null>>> {
  const result = await reader.query('SELECT metric, if(countIf(value IS NULL) > 0, NULL, sum(value)) AS total FROM gold.ast_metric WHERE has({metrics:Array(String)}, metric) GROUP BY metric', {
    eventIds,
    params: { metrics: arrayParam(metrics) },
    ...(signal ? { signal } : {}),
  });
  return Object.fromEntries(result.rows.map(([metric, total]) => [String(metric), cellOf(total, true) as number | null]));
}
