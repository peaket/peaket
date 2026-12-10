// 표본 후보 원장 쓰기 어댑터(ClickHouse trust 데이터베이스, BOT-080 잔여, FR-049, ADR-0406).
// - 사용자는 bot_sample_writer다(trust의 사본 두 표·원장에 SELECT·INSERT만, data/clickhouse/analytics/0004_bot_sample_review.sql).
// - SQL은 고정 문장이고 회차 ID·시각만 매개변수로 넘긴다.
// - 원장 만들기는 회차마다 한 번이다. 원장에 그 회차 행이 있으면 만들지 않는다(배정 CronJob은 concurrencyPolicy Forbid로 겹치지 않는다).
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import type { BotSampleLedger, BotSampleQueueRow, BotSampleVerdictRow } from '../domain/ports.js';

/** 쓰기 사용자(docs/security/secrets-and-keys.md). 비밀은 Secret에서 온다 */
export const CLICKHOUSE_BOT_SAMPLE_WRITER = 'bot_sample_writer';

export interface ClickHouseBotSampleLedgerOptions {
  readonly baseUrl: string;
  readonly user?: string;
  readonly password?: string;
  /** 요청 하나의 상한(ms). 원장 만들기는 회차 하나의 사본을 모두 읽어 60초 [가정] */
  readonly timeoutCapMs?: number;
  readonly fetch?: typeof fetch;
}

const APPLIED = `shadow = 0 AND source = 'REALTIME' AND category IN ('PASS', 'CHALLENGED')`;

/**
 * 원장 만들기(ADR-0406 결정 3·4). 대기 번호마다 가장 늦은 실시간 적용 판정 하나가 후보다.
 * 짝 그림자 판정이 CHALLENGED면 SHADOW_CHALLENGED, 아니고 적용 판정이 PASS면 PASSED, 둘 다 아니면 후보가 아니다.
 * 대기 기록이 없는 판정은 pid가 없어 후보가 아니다. 오픈 시각은 그 회차의 첫 실시간 적용 판정 시각이다.
 */
const BUILD_SQL = `INSERT INTO trust.bot_sample_review
  (event_id, review_batch, applied_verdict, verdict_event_key, session_ref, pid, timeline, evidence_available, occurred_at, open_at, retain_until)
SELECT
  {event_id:UUID} AS event_id,
  if(s.challenged = 1, 'SHADOW_CHALLENGED', 'PASSED') AS review_batch,
  if(a.last_category = 'PASS', 'ALLOW', 'CHALLENGE') AS applied_verdict,
  a.last_key AS verdict_event_key,
  concat('s_', lower(substring(hex(SHA256(concat(toString({event_id:UUID}), ':', a.queue_entry_id))), 1, 16))) AS session_ref,
  q.entry_pid AS pid,
  concat('[{"step":"ENTRY","atMs":', toString(toUnixTimestamp64Milli(q.first_entered_at)), '}]') AS timeline,
  arraySort(arrayConcat(ev.kinds, if(pl.labeled = 1, ['POST_LABEL'], []))) AS evidence_available,
  a.last_at AS occurred_at,
  o.open_at AS open_at,
  o.open_at + toIntervalDay(30) AS retain_until
FROM
(
  SELECT queue_entry_id, argMax(event_key, occurred_at) AS last_key, argMax(category, occurred_at) AS last_category, max(occurred_at) AS last_at
  FROM trust.bot_sample_verdict FINAL
  WHERE event_id = {event_id:UUID} AND ${APPLIED} AND queue_entry_id != ''
  GROUP BY queue_entry_id
) AS a
CROSS JOIN
(
  SELECT min(occurred_at) AS open_at FROM trust.bot_sample_verdict WHERE event_id = {event_id:UUID} AND ${APPLIED}
) AS o
INNER JOIN
(
  SELECT queue_entry_id, any(pid) AS entry_pid, min(entered_at) AS first_entered_at
  FROM trust.bot_sample_queue FINAL
  WHERE event_id = {event_id:UUID}
  GROUP BY queue_entry_id
) AS q ON q.queue_entry_id = a.queue_entry_id
LEFT JOIN
(
  SELECT paired_event_key, max(category = 'CHALLENGED') AS challenged
  FROM trust.bot_sample_verdict FINAL
  WHERE event_id = {event_id:UUID} AND shadow = 1
  GROUP BY paired_event_key
) AS s ON s.paired_event_key = toString(a.last_key)
LEFT JOIN
(
  SELECT queue_entry_id, groupUniqArray(if(category = 'CHALLENGE_FAILED', 'VERIFICATION_FAILED', 'CONFIRMED_SIGNAL')) AS kinds
  FROM trust.bot_sample_verdict FINAL
  WHERE event_id = {event_id:UUID} AND shadow = 0 AND category IN ('CHALLENGE_FAILED', 'HONEYPOT', 'BLOCKED') AND queue_entry_id != ''
  GROUP BY queue_entry_id
) AS ev ON ev.queue_entry_id = a.queue_entry_id
LEFT JOIN
(
  SELECT pid, 1 AS labeled
  FROM trust.bot_sample_verdict FINAL
  WHERE event_id = {event_id:UUID} AND category = 'LABELED_BOT' AND source = 'POST_LABEL' AND pid != ''
  GROUP BY pid
) AS pl ON pl.pid = q.entry_pid
WHERE a.last_category = 'PASS' OR s.challenged = 1
SETTINGS join_use_nulls = 0`;

const OPENED_SQL = `SELECT toString(event_id) AS event_id, toUnixTimestamp64Milli(min(occurred_at)) AS open_ms
FROM trust.bot_sample_verdict
WHERE ${APPLIED}
GROUP BY event_id
HAVING open_ms >= {from_ms:Int64} AND open_ms < {to_ms:Int64}
FORMAT JSON`;

const COUNT_SQL = 'SELECT count() AS n FROM trust.bot_sample_review WHERE event_id = {event_id:UUID} FORMAT JSON';

export class ClickHouseBotSampleLedger implements BotSampleLedger {
  readonly #client: ExternalHttpClient;
  readonly #authorization: string;

  constructor(o: ClickHouseBotSampleLedgerOptions) {
    this.#client = createExternalHttpClient({
      provider: 'analytics-clickhouse',
      baseUrl: o.baseUrl,
      timeoutCapMs: o.timeoutCapMs ?? 60_000,
      ...(o.fetch ? { fetch: o.fetch } : {}),
    });
    this.#authorization = `Basic ${Buffer.from(`${o.user ?? CLICKHOUSE_BOT_SAMPLE_WRITER}:${o.password ?? ''}`, 'utf8').toString('base64')}`;
  }

  insertVerdicts(rows: readonly BotSampleVerdictRow[], token: string): Promise<void> {
    return this.#insert('trust.bot_sample_verdict', rows, token);
  }

  insertQueue(rows: readonly BotSampleQueueRow[], token: string): Promise<void> {
    return this.#insert('trust.bot_sample_queue', rows, token);
  }

  async openedEvents(q: { readonly fromMs: number; readonly toMs: number }): Promise<readonly { readonly eventId: string; readonly openAtMs: number }[]> {
    const rows = await this.#rows(OPENED_SQL, { from_ms: Math.trunc(q.fromMs), to_ms: Math.trunc(q.toMs) });
    return rows.flatMap((r) => {
      const eventId = typeof r.event_id === 'string' ? r.event_id : '';
      const openAtMs = Number(r.open_ms);
      return eventId !== '' && Number.isFinite(openAtMs) ? [{ eventId, openAtMs }] : [];
    });
  }

  async build(eventId: string): Promise<{ readonly built: boolean; readonly rows: number }> {
    const params = { event_id: eventId.toLowerCase() };
    const before = await this.#count(params);
    if (before > 0) return { built: false, rows: before };
    await this.#exec(BUILD_SQL, params);
    const after = await this.#count(params);
    return { built: after > 0, rows: after };
  }

  async #count(params: Readonly<Record<string, string>>): Promise<number> {
    const rows = await this.#rows(COUNT_SQL, params);
    return Number(rows[0]?.n ?? 0) || 0;
  }

  async #insert(table: string, rows: readonly object[], token: string): Promise<void> {
    if (rows.length === 0) return;
    const body = `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`;
    await this.#exec(body, {}, {
      query: `INSERT INTO ${table} FORMAT JSONEachRow`,
      insert_deduplicate: '1',
      insert_deduplication_token: token,
      date_time_input_format: 'best_effort',
    });
  }

  async #rows(sql: string, params: Readonly<Record<string, string | number>>): Promise<Record<string, unknown>[]> {
    const text = await this.#exec(sql, params);
    const data = (JSON.parse(text) as { data?: unknown }).data;
    return Array.isArray(data) ? data.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null) : [];
  }

  async #exec(body: string, params: Readonly<Record<string, string | number>>, settings: Readonly<Record<string, string>> = {}): Promise<string> {
    const query: Record<string, string> = { ...settings };
    for (const [name, value] of Object.entries(params)) query[`param_${name}`] = String(value);
    const res = await this.#client.request({
      method: 'POST',
      path: '/',
      query,
      headers: { 'content-type': 'text/plain; charset=utf-8', authorization: this.#authorization },
      body,
    });
    const text = await res.text();
    // 응답 본문(오류 글)에는 행 값이 실릴 수 있어 첫 줄 앞부분만 남긴다
    if (!res.ok) throw new Error(`clickhouse ${res.status}: ${text.split('\n')[0]?.slice(0, 200) ?? ''}`);
    return text;
  }
}
