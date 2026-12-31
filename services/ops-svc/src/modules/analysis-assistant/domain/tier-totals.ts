// 등급으로 나눈 답의 합계를 정한 지표와 견준다(docs/features/analytics.md §8.6.4, ADR-0669 결정 14).
// 합계만 본다. 두 등급의 수가 서로 바뀌어도 합계는 같다.
import type { ColumnOrigins } from './column-origin.js';
import { itemsOf, walk, type QueryNode } from './explain-tree.js';
import type { Conditions } from './sql-conditions.js';

export interface TierMeasure {
  /** 결과의 몇째 칸인지 */
  readonly column: number;
  readonly metric: string;
}

export type TierTotalPlan =
  /** 등급으로 나눈 답이 아니다 */
  | { readonly kind: 'NOT_BY_TIER' }
  /** 등급으로 나눴지만 견줄 지표가 없다 */
  | { readonly kind: 'NO_MATCHING_METRIC' }
  | { readonly kind: 'COMPARE'; readonly measures: readonly TierMeasure[] };

export type TierTotalResult = 'SAME' | 'DIFFERENT' | 'NOT_CHECKED';

/** 그대로 더하면 지표와 같아야 하는 칸. 오픈 7일 뒤에 얼리는 뷰(ast_sales_minute·ast_section)는 넣지 않는다 */
const METRIC_OF: Readonly<Record<string, string>> = {
  'ast_tier.net_seats': 'sold_seats',
  'ast_sales_daily.net_seats': 'sold_seats',
  'ast_sales_daily.sales_amount': 'sales_amount',
  'ast_refund_daily.refund_amount': 'refunds',
};

function measuredColumn(projection: QueryNode, isGrouped: boolean): QueryNode | undefined {
  if (!isGrouped) return projection;
  const inside = itemsOf(projection, 'ARGUMENTS');
  return projection.fields.function_name === 'sum' && inside.length === 1 ? inside[0] : undefined;
}

export function tierTotalPlanOf(root: QueryNode, origins: ColumnOrigins, conditions: Conditions): TierTotalPlan {
  const projections = itemsOf(root, 'PROJECTION');
  if (root.kind !== 'QUERY' || !projections.some((p) => origins.originOf(p)?.column.name === 'tier_name')) {
    const usesTier = [...walk(root)].some((n) => n.kind === 'QUERY' && itemsOf(n, 'PROJECTION').some((p) => origins.originOf(p)?.column.name === 'tier_name'));
    return { kind: usesTier && root.kind !== 'QUERY' ? 'NO_MATCHING_METRIC' : 'NOT_BY_TIER' };
  }
  const isWhole = conditions.texts.length === 0 && !conditions.untranslated && [...walk(root)].filter((n) => n.kind === 'TABLE').length === 1 && !root.sections.has('LIMIT');
  if (!isWhole) return { kind: 'NO_MATCHING_METRIC' };
  const isGrouped = root.sections.has('GROUP BY');
  const measures = projections.flatMap((projection, column) => {
    const source = measuredColumn(projection, isGrouped);
    const origin = source && origins.originOf(source);
    const metric = origin && METRIC_OF[`${origin.view.name}.${origin.column.name}`];
    return metric ? [{ column, metric }] : [];
  });
  return measures.length > 0 ? { kind: 'COMPARE', measures } : { kind: 'NO_MATCHING_METRIC' };
}

/** 원은 1원, 좌석은 한 석까지 같아야 한다. 합계를 읽지 못했으면 견주지 못한 것이다 */
export function compareTierTotals(measures: readonly TierMeasure[], rows: readonly (readonly unknown[])[], totals: Readonly<Record<string, number | null>>): TierTotalResult {
  for (const { column, metric } of measures) {
    const total = totals[metric];
    if (total === undefined || total === null) return 'NOT_CHECKED';
    const sum = rows.reduce((n, row) => n + Number(row[column] ?? 0), 0);
    if (Math.abs(sum - total) >= 0.5) return 'DIFFERENT';
  }
  return 'SAME';
}
