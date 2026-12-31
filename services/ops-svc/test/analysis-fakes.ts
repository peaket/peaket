// 분석 도우미 시험의 짝 가짜. 분석 저장소의 분석 글은 실제 ClickHouse가 낸 것이고(fixtures/assistant-explain.json),
// 통합 시험 analysis-assistant.int.test.ts가 같은 서비스 코드를 실제 저장소로 돌린다.
import { readFileSync } from 'node:fs';
import type { AssistantWiring } from '../src/modules/analysis-assistant/index.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { ChainAuditLog, MemoryPinStore, MemoryQuestionStore, MemorySettingsStore, assistantServices } from '../src/modules/analysis-assistant/index.js';
import { AssistantStoreError, type AiClient, type AiReply, type AiRequest, type AnalyticsReader, type AssistantSettings, type EventDirectory, type EventFacts, type QueryOptions, type StoreRows } from '../src/modules/analysis-assistant/domain/ports.js';
import type { Question } from '../src/modules/analysis-assistant/domain/question.js';
import { NO_TOKENS, dollars } from '../src/modules/analysis-assistant/domain/spend.js';

type Explained = { readonly text?: string; readonly error?: number };
const cases = (JSON.parse(readFileSync(new URL('./fixtures/assistant-explain.json', import.meta.url), 'utf8')) as { cases: Record<string, { sql: string; ast: Explained; tree: Explained }> }).cases;
export const sqlOf = (name: string): string => cases[name]!.sql;

export const OWN = '11111111-1111-4111-8111-111111111111';
export const PREVIOUS = '22222222-2222-4222-8222-222222222222';
export const ASKER = '33333333-3333-4333-8333-333333333333';
export const REVIEWER = '44444444-4444-4444-8444-444444444444';
export const commander = { accountId: ASKER, role: 'commander' };
export const reviewer = { accountId: REVIEWER, role: 'operator' };

export const factsOf = (eventId: string, o: Partial<EventFacts> = {}): EventFacts => ({
  eventId,
  label: eventId === OWN ? '겨울 콘서트 2026-12-25 19:30' : '겨울 콘서트 2026-12-18 19:30',
  productionName: '겨울 콘서트',
  openAt: '2026-12-01 20:00',
  startsAt: '2026-12-25 19:30',
  closeStage: '최종(R3)',
  asOf: '2026-12-27 09:00',
  tiers: ['VIP석', 'R석', 'S석'],
  sections: ['A구역', 'B구역', 'C구역'],
  ...o,
});

export interface MetricRow {
  readonly metric: string;
  readonly label?: string;
  readonly breakdown?: string;
  readonly unit: string;
  readonly value: number | null;
}

/** SQL마다 정해 둔 결과를 준다. EXPLAIN은 받아 둔 글을 그대로 준다 */
export class FakeReader implements AnalyticsReader {
  readonly asked: { readonly sql: string; readonly options: QueryOptions }[] = [];
  readonly results = new Map<string, StoreRows | number>();
  metrics: readonly MetricRow[] = [];
  guarded = true;

  async query(sql: string, options: QueryOptions): Promise<StoreRows> {
    this.asked.push({ sql, options });
    if (options.signal?.aborted) throw new AssistantStoreError(null);
    const explained = /^EXPLAIN (AST|QUERY TREE) (.*)$/s.exec(sql);
    if (explained) {
      const found = Object.values(cases).find((c) => c.sql === explained[2]);
      if (!found) throw new Error(`받아 둔 분석 결과가 없다: ${explained[2]}`);
      const { text, error } = explained[1] === 'AST' ? found.ast : found.tree;
      if (error) throw new AssistantStoreError(error);
      return { columns: [{ name: 'explain', type: 'String' }], rows: text!.split('\n').map((line) => [line]) };
    }
    if (sql.includes('FROM gold.ast_metric')) return this.#metricRows(sql, options);
    const result = this.results.get(sql);
    if (result === undefined) throw new Error(`정해 둔 결과가 없다: ${sql}`);
    if (typeof result === 'number') throw new AssistantStoreError(result);
    return result;
  }

  #metricRows(sql: string, { params, eventIds }: QueryOptions): StoreRows {
    const wanted = this.metrics.filter((m) => params!.metrics!.includes(`'${m.metric}'`));
    if (sql.includes('AS total')) return { columns: [{ name: 'metric', type: 'String' }, { name: 'total', type: 'Nullable(Float64)' }], rows: wanted.map((m) => [m.metric, m.value]) };
    const columns = ['event_label', 'metric', 'metric_name', 'breakdown_name', 'unit', 'value', 'baseline_median', 'baseline_min', 'baseline_max'].map((name) => ({ name, type: 'String' }));
    return { columns, rows: eventIds.flatMap((id) => wanted.map((m) => [factsOf(id).label, m.metric, m.label ?? m.metric, m.breakdown ?? '전체', m.unit, m.value, null, null, null])) };
  }

  async isGuarded(): Promise<boolean> {
    return this.guarded;
  }
}

export class FakeEvents implements EventDirectory {
  known: readonly EventFacts[] = [factsOf(OWN), factsOf(PREVIOUS)];
  previous: string | undefined = PREVIOUS;
  found: readonly { eventId: string; label: string }[] = [];

  async facts(ids: readonly string[]): Promise<readonly EventFacts[]> {
    return ids.flatMap((id) => this.known.find((f) => f.eventId === id) ?? []);
  }

  async previousOf(eventId: string): Promise<string | undefined> {
    return eventId === OWN ? this.previous : undefined;
  }

  async find(): Promise<readonly { eventId: string; label: string }[]> {
    return this.found;
  }
}

type Scripted = { readonly format: string; readonly value: unknown } | Extract<AiReply, { ok: false }>['failure'] | ((request: AiRequest) => Promise<AiReply>);

/** 차례대로 정해 둔 답을 낸다. 보낸 글을 모두 남겨 무엇이 밖으로 나갔는지 본다 */
export class ScriptedAi implements AiClient {
  readonly requests: AiRequest[] = [];
  readonly #script: Scripted[];

  constructor(
    readonly model: string,
    script: readonly Scripted[] = [],
  ) {
    this.#script = [...script];
  }

  add(...script: readonly Scripted[]): void {
    this.#script.push(...script);
  }

  async ask(request: AiRequest): Promise<AiReply> {
    this.requests.push(request);
    const next = this.#script.shift();
    if (next === undefined) throw new Error('정해 둔 답이 없다. AI를 더 불렀다');
    if (typeof next === 'function') return next(request);
    return typeof next === 'string' ? { ok: false, failure: next, tokens: NO_TOKENS } : { ok: true, ...next, tokens: { ...NO_TOKENS, input: 1_000, output: 100 } };
  }
}

export const useMetrics = (metrics: readonly string[], compare = 'none', compareWords = '') => ({ format: 'use_metrics', value: { metrics, compare, compareWords } });
export const needsSql = (compare = 'none') => ({ format: 'needs_sql', value: { compare, compareWords: '', instead: ['sold_seats'] } });
export const writes = (sql: string, columns: readonly (readonly [string, string, string])[], restated = '다시 쓴 질문') => ({ format: 'write_query', value: { restated, cannotAnswer: null, views: [], sql, columns: columns.map(([name, label, unit]) => ({ name, label, unit })) } });
export const explains = (o: Record<string, unknown> = {}) => ({ format: 'explain', value: { conclusion: '결론 {a}', explanation: '', refs: [{ key: 'a', calc: 'value', column: 'value', row: 0, otherRow: 0 }], blocks: [{ template: 'table', title: '결과', label: '', value: '', series: '', total: '', points: [] }], followUps: [], ...o } });

export const NOW = Date.parse('2026-12-31T03:00:00Z');

export function harness(o: { settings?: Partial<AssistantSettings>; isRehearsal?: boolean; sqlWriter?: boolean; router?: boolean; limits?: AssistantWiring['limits'] } = {}) {
  let nowMs = NOW;
  const chain = new MemoryAuditChain();
  const auditLog = new ChainAuditLog(chain);
  const reader = new FakeReader();
  const events = new FakeEvents();
  const router = new ScriptedAi('router-model');
  const sqlWriter = new ScriptedAi('sql-model');
  const questions = new MemoryQuestionStore(auditLog);
  const settings = new MemorySettingsStore(auditLog, { version: 1, enabled: true, sqlMode: 'PILOT', stoppedReason: null, pilotMembers: [], reviewers: [REVIEWER], evaluation: null, changedAtMs: null, ...o.settings });
  const logs: Record<string, unknown>[] = [];
  const write = (fields: unknown): void => void logs.push(fields as Record<string, unknown>);
  const wiring: AssistantWiring = { reader, events, limits: o.limits ?? { totalMicros: dollars(10), sqlMicros: dollars(8) }, isRehearsal: o.isRehearsal ?? true, warnings: [], ...(o.router === false ? {} : { router }), ...(o.sqlWriter === false ? {} : { sqlWriter }) };
  const services = assistantServices({ questions, pins: new MemoryPinStore(), settings, auditLog, wiring }, { now: () => nowMs }, { info: write, warn: write, error: write } as never);
  /** 물은 뒤 뒤에서 도는 일이 끝날 때까지 기다린다 */
  const ask = async (text = '질문', extra: Partial<Parameters<typeof services.questions.ask>[1]> = {}, actor = commander): Promise<Question> => {
    const asked = await services.questions.ask(actor, { eventId: OWN, text, ...extra });
    for (let i = 0; i < 1_000 && (await questions.isRunning(asked.questionId)); i += 1) await new Promise((resolve) => setImmediate(resolve));
    return (await questions.get(asked.questionId))!;
  };
  return { ...services, chain, reader, events, router, sqlWriter, store: questions, settingsStore: settings, logs, ask, advance: (ms: number) => void (nowMs += ms) };
}
