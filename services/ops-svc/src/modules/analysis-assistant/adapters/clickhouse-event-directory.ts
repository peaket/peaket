// 회차의 이름과 견줄 회차(docs/features/analytics.md §8.6.1·§8.6.2). 질문한 회차의 이름은 도우미 전용 뷰에서,
// 앞 회차와 다른 공연 찾기는 공연 리포트의 읽기 사용자(an_ops_reader)로 회차 차원에서 읽는다. 관제 운영자는 모든 회차를 볼 수 있다.
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import { AssistantStoreError, type AnalyticsReader, type EventDirectory, type EventFacts } from '../domain/ports.js';

const HTTP_TIMEOUT_MS = 11_000;
const FOUND_MAX = 5;
/** 찾는 말이 너무 짧으면 거의 모든 공연이 나온다 */
const WORDS_MIN = 2;

const CURRENT = '(event_id, run_id) IN (SELECT event_id, argMax(run_id, switched_at) FROM gold.current_run GROUP BY event_id)';
const LABEL = "concat(production_name, ' ', formatDateTime(starts_at, '%Y-%m-%d %H:%i', 'Asia/Seoul'))";
const PREVIOUS_SQL = `SELECT event_id FROM gold.dim_event
WHERE ${CURRENT} AND (production_id, starts_at) IN (
  SELECT d.production_id, max(d.starts_at) FROM gold.dim_event AS d
  INNER JOIN (SELECT production_id, starts_at FROM gold.dim_event WHERE event_id = {event_id:String} AND ${CURRENT} LIMIT 1) AS own ON own.production_id = d.production_id
  WHERE d.starts_at < own.starts_at GROUP BY d.production_id)
LIMIT 1 FORMAT JSON`;
/** 공연명에 든 말이거나, 'M월 D일'·'YYYY-MM-DD'가 공연 날짜다 */
const FIND_SQL = `SELECT event_id, ${LABEL} AS label FROM gold.dim_event
WHERE ${CURRENT} AND event_id != {except:String} AND (
  positionCaseInsensitiveUTF8(replaceAll(production_name, ' ', ''), {words:String}) > 0
  OR positionCaseInsensitiveUTF8({words:String}, replaceAll(production_name, ' ', '')) > 0
  OR position({words:String}, concat(toString(toMonth(starts_at, 'Asia/Seoul')), '월', toString(toDayOfMonth(starts_at, 'Asia/Seoul')), '일')) > 0
  OR position({words:String}, formatDateTime(starts_at, '%Y-%m-%d', 'Asia/Seoul')) > 0)
ORDER BY abs(dateDiff('day', starts_at, now())) LIMIT ${FOUND_MAX} FORMAT JSON`;

const FACTS_SQL = `SELECT event_label, production_name, toString(open_at) AS open_at, toString(starts_at) AS starts_at, close_stage, toString(as_of) AS as_of,
       (SELECT groupArray((event_label, tier_name)) FROM (SELECT event_label, tier_name FROM gold.ast_tier ORDER BY price_rank, tier_name)) AS tiers,
       (SELECT groupArray((event_label, section_name)) FROM (SELECT event_label, section_name FROM gold.ast_section ORDER BY section_name LIMIT 300)) AS sections
FROM gold.ast_event`;

export interface EventDirectoryOptions {
  readonly baseUrl: string;
  readonly user?: string;
  readonly password?: string;
  readonly fetch?: typeof fetch;
}

/** '2026-12-25 19:30:00.000' → '2026-12-25 19:30' */
const minuteOf = (raw: unknown): string => String(raw ?? '').slice(0, 16);
const namesOf = (pairs: unknown, label: string): readonly string[] => (Array.isArray(pairs) ? pairs : []).flatMap((p) => (Array.isArray(p) && p[0] === label ? [String(p[1])] : []));

export class ClickHouseEventDirectory implements EventDirectory {
  readonly #client: ExternalHttpClient;
  readonly #authorization: string;

  constructor(
    private readonly reader: AnalyticsReader,
    o: EventDirectoryOptions,
  ) {
    this.#client = createExternalHttpClient({ provider: 'report-clickhouse', baseUrl: o.baseUrl, timeoutCapMs: HTTP_TIMEOUT_MS, ...(o.fetch ? { fetch: o.fetch } : {}) });
    this.#authorization = `Basic ${Buffer.from(`${o.user ?? 'an_ops_reader'}:${o.password ?? ''}`, 'utf8').toString('base64')}`;
  }

  async facts(eventIds: readonly string[], signal?: AbortSignal): Promise<readonly EventFacts[]> {
    // 이름표로는 어느 회차인지 되짚을 수 없어 회차마다 따로 읽는다. 많아야 둘이다
    const found = await Promise.all(eventIds.map((eventId) => this.#factsOf(eventId, signal)));
    return found.filter((f): f is EventFacts => f !== undefined);
  }

  async #factsOf(eventId: string, signal?: AbortSignal): Promise<EventFacts | undefined> {
    const { columns, rows } = await this.reader.query(FACTS_SQL, { eventIds: [eventId], ...(signal ? { signal } : {}) });
    if (!rows[0]) return undefined;
    const row = Object.fromEntries(columns.map((c, i) => [c.name, rows[0]![i]]));
    const label = String(row.event_label);
    return {
      eventId,
      label,
      productionName: String(row.production_name),
      openAt: minuteOf(row.open_at),
      startsAt: minuteOf(row.starts_at),
      closeStage: String(row.close_stage),
      asOf: minuteOf(row.as_of),
      tiers: namesOf(row.tiers, label),
      sections: namesOf(row.sections, label),
    };
  }

  async previousOf(eventId: string): Promise<string | undefined> {
    const [row] = await this.#query(PREVIOUS_SQL, { event_id: eventId });
    return row && String(row.event_id);
  }

  async find(words: string, except: string): Promise<readonly { readonly eventId: string; readonly label: string }[]> {
    const plain = words.replace(/\s+/g, '').replace(/(?:공연|회차)$/, '');
    if (plain.length < WORDS_MIN) return [];
    return (await this.#query(FIND_SQL, { words: plain, except })).map((r) => ({ eventId: String(r.event_id), label: String(r.label) }));
  }

  async #query(sql: string, params: Readonly<Record<string, string>>): Promise<readonly Readonly<Record<string, unknown>>[]> {
    try {
      const response = await this.#client.request({
        method: 'POST',
        path: '/',
        query: Object.fromEntries(Object.entries(params).map(([name, value]) => [`param_${name}`, value])),
        headers: { 'content-type': 'text/plain; charset=utf-8', authorization: this.#authorization },
        body: sql,
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new AssistantStoreError(Number(response.headers.get('x-clickhouse-exception-code')) || null);
      }
      const { data } = (await response.json()) as { data?: Record<string, unknown>[] };
      return data ?? [];
    } catch (error) {
      if (error instanceof AssistantStoreError) throw error;
      throw new AssistantStoreError(null);
    }
  }
}
