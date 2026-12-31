// AI가 쓴 SQL을 검사하고 실행한다(docs/features/analytics.md §8.6.4, A-T30). 검사를 모두 지난 것만 저장소에서 돈다.
import { AssistantStoreError, type AnalyticsReader, type EventFacts } from '../domain/ports.js';
import type { SqlColumn } from '../domain/question.js';
import { cellOf, isNumericType, type ResultTable } from '../domain/result-table.js';
import { checkQueryTree, checkStatement, kindOfStoreError, type SqlAnalysis, type SqlMistake, type SqlRefusal } from '../domain/sql-check.js';
import { checkText } from '../domain/sql-text.js';
import { GUIDE } from '../gen/guide.js';

export type SqlRun =
  | { readonly kind: 'DONE'; readonly sql: string; readonly table: ResultTable; readonly analysis: SqlAnalysis }
  | { readonly kind: 'MISTAKE'; readonly mistake: SqlMistake }
  | { readonly kind: 'REFUSED'; readonly reason: string }
  | { readonly kind: 'TOO_BIG' }
  /** 저장소가 응답하지 않거나 분석 결과를 읽지 못했다. 다시 시키지 않는다 */
  | { readonly kind: 'UNREADABLE' };

const unique = (names: readonly string[]): readonly string[] => [...new Set(names)];

export interface SqlToRun {
  readonly sql: string;
  readonly columns: readonly SqlColumn[];
  readonly events: readonly EventFacts[];
  readonly signal?: AbortSignal;
}

export class SqlRunner {
  constructor(
    private readonly reader: AnalyticsReader,
    private readonly onStoreError: (code: number | null) => void,
  ) {}

  async run(q: SqlToRun): Promise<SqlRun> {
    const text = checkText(q.sql);
    if (!text.ok) return { kind: 'REFUSED', reason: text.reason };
    try {
      return await this.#analyzeAndRun(text.sql, q);
    } catch (error) {
      if (!(error instanceof AssistantStoreError)) throw error;
      return this.#storeFailure(error);
    }
  }

  async #analyzeAndRun(sql: string, q: SqlToRun): Promise<SqlRun> {
    const options = { eventIds: q.events.map((e) => e.eventId), ...(q.signal ? { signal: q.signal } : {}) };
    const statement = checkStatement(await this.#explain(`EXPLAIN AST ${sql}`, options));
    if (statement) return stopped(statement);
    const verdict = checkQueryTree(await this.#explain(`EXPLAIN QUERY TREE ${sql}`, options), {
      guide: GUIDE,
      names: { event: q.events.map((e) => e.label), production: unique(q.events.map((e) => e.productionName)), tier: unique(q.events.flatMap((e) => e.tiers)), section: unique(q.events.flatMap((e) => e.sections)) },
      eventCount: q.events.length,
      declared: q.columns.map((c) => c.name),
    });
    if (verdict.kind !== 'OK') return stopped(verdict);

    const result = await this.reader.query(sql, options);
    const labels = new Map(q.columns.map((c) => [c.name, c]));
    const columns = result.columns.map((c, i) => {
      const written = labels.get(c.name);
      const role = verdict.analysis.columns[i]?.role ?? 'OTHER';
      return { name: c.name, label: written?.label ?? c.name, unit: written?.unit ?? ('NONE' as const), type: isNumericType(c.type) ? ('NUMBER' as const) : ('TEXT' as const), role };
    });
    return { kind: 'DONE', sql, analysis: verdict.analysis, table: { columns, rows: result.rows.map((row) => row.map((v, i) => cellOf(v, columns[i]?.type === 'NUMBER'))) } };
  }

  async #explain(sql: string, options: { eventIds: readonly string[]; signal?: AbortSignal }): Promise<string> {
    const { rows } = await this.reader.query(sql, options);
    return rows.map((r) => String(r[0] ?? '')).join('\n');
  }

  #storeFailure({ code }: AssistantStoreError): SqlRun {
    const kind = code === null ? undefined : kindOfStoreError(code);
    if (kind?.kind === 'MISTAKE') return kind;
    this.onStoreError(code);
    if (kind?.kind === 'VIOLATION') return { kind: 'REFUSED', reason: kind.reason };
    return kind?.kind === 'TOO_BIG' ? { kind: 'TOO_BIG' } : { kind: 'UNREADABLE' };
  }
}

function stopped(verdict: SqlRefusal): SqlRun {
  if (verdict.kind === 'VIOLATION') return { kind: 'REFUSED', reason: verdict.reason };
  return verdict.kind === 'MISTAKE' ? verdict : { kind: 'UNREADABLE' };
}
