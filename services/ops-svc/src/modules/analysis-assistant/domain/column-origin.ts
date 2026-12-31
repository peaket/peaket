// 분석 나무에서 칸이 어느 뷰의 어느 칸에서 왔는지 따라간다(docs/features/analytics.md §8.6.4). 안쪽 질의가 붙인 다른 이름도 원래 칸까지 간다.
import { itemsOf, walk, type QueryNode } from './explain-tree.js';
import type { AssistantGuide, GuideColumn, GuideView } from './guide.js';

export const VIEW_PREFIX = 'gold.';

export interface ColumnOrigin {
  readonly view: GuideView;
  readonly column: GuideColumn;
}

export class ColumnOrigins {
  readonly #sources = new Map<string, QueryNode>();
  readonly #views: ReadonlyMap<string, GuideView>;

  constructor(root: QueryNode, guide: AssistantGuide) {
    this.#views = new Map(guide.views.map((v) => [`${VIEW_PREFIX}${v.name}`, v]));
    for (const node of walk(root)) if (['TABLE', 'QUERY', 'UNION'].includes(node.kind)) this.#sources.set(node.id, node);
  }

  viewOf(table: QueryNode): GuideView | undefined {
    return this.#views.get(table.fields.table_name ?? '');
  }

  sourceOf(column: QueryNode): QueryNode | undefined {
    return this.#sources.get(column.fields.source_id ?? '');
  }

  /** 안쪽 질의가 만든 칸이면 그 식을, 뷰의 칸이면 undefined를 준다 */
  expressionOf(column: QueryNode): QueryNode | undefined {
    const source = this.sourceOf(column);
    if (source?.kind !== 'QUERY') return undefined;
    const at = source.projected.findIndex((p) => p.name === column.fields.column_name);
    return itemsOf(source, 'PROJECTION')[at];
  }

  /** 이름만 바꾼 칸은 끝까지 따라간다. 셈을 거친 칸이면 undefined다 */
  originOf(node: QueryNode): ColumnOrigin | undefined {
    if (node.kind !== 'COLUMN') return undefined;
    const source = this.sourceOf(node);
    if (source?.kind === 'TABLE') {
      const view = this.viewOf(source);
      const column = view?.columns.find((c) => c.name === node.fields.column_name);
      return view && column && { view, column };
    }
    const expression = this.expressionOf(node);
    return expression && this.originOf(expression);
  }

  /** 식이 쓰는 뷰의 칸 모두. 집계 안의 칸도 든다 */
  *columnsIn(node: QueryNode): Generator<ColumnOrigin> {
    if (node.kind === 'COLUMN') {
      const origin = this.originOf(node);
      if (origin) yield origin;
      else {
        const expression = this.expressionOf(node);
        if (expression) yield* this.columnsIn(expression);
      }
      return;
    }
    for (const nodes of node.sections.values()) for (const n of nodes) yield* this.columnsIn(n);
  }
}
