// gold.partner_sales_gold(파트너 판매 요약)와 gold.dim_event.open_at(부정 예매 준비 확인) 읽기 어댑터.
// 정본: data/models/metrics/partner_sales_gold.sql, docs/features/analytics.md §8.4·§11, docs/streaming.md §4.3 '읽기 상한'.
// - SQL은 고정 문장이고 회차 ID만 매개변수(param_event_id)로 넘긴다. 사용자가 SQL·열 이름을 넘기지 못한다.
// - 읽기 사용자는 deploy/workloads/ops-svc/values.yaml의 analytics ClickHouse 값을 따른다(기본 an_ops_reader).
// - 64비트 정수·시각은 FORMAT JSON에서 글자로 오므로 숫자로 바꾼다. 배열 원소(tuple)도 같은 규칙이다.
// - 읽지 못하면 PartnerGoldFailure다(받는 층이 503 dependency-unavailable + Retry-After 60으로 답한다).
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import type { PartnerSalesCurveCell, PartnerSalesGoldRow, PartnerSalesTier } from '../domain/partner-reports.js';
import { PartnerGoldFailure, type PartnerSalesGoldSource } from '../domain/ports.js';

/** ops-svc 분석 ClickHouse 읽기 사용자(docs/features/analytics.md §11). 비밀은 Secret에서 온다 */
export const PARTNER_GOLD_CLICKHOUSE_READER = 'an_ops_reader';
/** 조회 하나의 서버 실행 상한(초). analytics §11의 읽기 사용자 상한 10초를 따른다 */
export const PARTNER_GOLD_MAX_EXECUTION_SECONDS = 10;
/** HTTP 상한(ms): 서버 상한 10초 + 전송 여유 */
export const PARTNER_GOLD_HTTP_TIMEOUT_MS = 11_000;

export interface ClickHousePartnerGoldOptions {
  readonly baseUrl: string;
  readonly user?: string;
  readonly password?: string;
  readonly timeoutCapMs?: number;
  readonly fetch?: typeof fetch;
}

const SQL = {
  report: `SELECT event_id,
       toUInt64(sold_seats) AS sold_seats,
       if(isNull(sold_out_at), NULL, toUnixTimestamp64Milli(assumeNotNull(sold_out_at))) AS sold_out_ms,
       arrayMap(t -> (toString(t.1), toUInt64(t.2), toUInt64(t.3), toInt64(t.4), if(isNull(t.5), NULL, toUnixTimestamp64Milli(assumeNotNull(t.5)))), by_tier) AS by_tier,
       arrayMap(c -> (toString(c.1), toInt32(c.2), toInt32(c.3), toUInt64(c.4), toUInt8(c.5)), sales_curve) AS sales_curve,
       toUInt64(tupleElement(refunds, 1)) AS refund_count,
       toInt64(tupleElement(refunds, 2)) AS refund_amount,
       recommendations
FROM gold.partner_sales_gold
WHERE event_id = {event_id:String}
LIMIT 1
FORMAT JSON`,
  openAt: `SELECT toUnixTimestamp64Milli(open_at) AS open_ms
FROM gold.dim_event
WHERE event_id = {event_id:String}
  AND (event_id, run_id) IN (SELECT event_id, argMax(run_id, switched_at) FROM gold.current_run GROUP BY event_id)
ORDER BY built_at DESC
LIMIT 1
FORMAT JSON`,
} as const;

const text = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const num = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : Number.NaN);
const nullableNum = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const n = num(v);
  return Number.isFinite(n) ? n : null;
};
const rowsOf = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null) : [];
const tupleOf = (v: unknown): unknown[] | null => (Array.isArray(v) ? v : null);

function tiersOf(v: unknown): PartnerSalesTier[] {
  if (!Array.isArray(v)) return [];
  const out: PartnerSalesTier[] = [];
  for (const item of v) {
    const t = tupleOf(item);
    if (!t) continue;
    const soldSeats = num(t[1]);
    const refundedSeats = num(t[2]);
    const salesAmount = num(t[3]);
    if (!Number.isFinite(soldSeats) || !Number.isFinite(refundedSeats) || !Number.isFinite(salesAmount)) continue;
    out.push({ tier: text(t[0]), soldSeats, refundedSeats, salesAmount, soldOutAtMs: nullableNum(t[4]) });
  }
  return out;
}

function curveOf(v: unknown): PartnerSalesCurveCell[] {
  if (!Array.isArray(v)) return [];
  const out: PartnerSalesCurveCell[] = [];
  for (const item of v) {
    const c = tupleOf(item);
    if (!c) continue;
    const minuteFrom = num(c[1]);
    const minuteTo = num(c[2]);
    const soldSeats = num(c[3]);
    if (!Number.isFinite(minuteFrom) || !Number.isFinite(minuteTo) || !Number.isFinite(soldSeats)) continue;
    out.push({ section: text(c[0]), minuteFrom, minuteTo, soldSeats, merged: num(c[4]) === 1 });
  }
  return out;
}

export class ClickHousePartnerGold implements PartnerSalesGoldSource {
  readonly #client: ExternalHttpClient;
  readonly #authorization: string;

  constructor(o: ClickHousePartnerGoldOptions) {
    this.#client = createExternalHttpClient({
      provider: 'partner-gold-clickhouse',
      baseUrl: o.baseUrl,
      timeoutCapMs: o.timeoutCapMs ?? PARTNER_GOLD_HTTP_TIMEOUT_MS,
      ...(o.fetch ? { fetch: o.fetch } : {}),
    });
    const user = o.user ?? PARTNER_GOLD_CLICKHOUSE_READER;
    this.#authorization = `Basic ${Buffer.from(`${user}:${o.password ?? ''}`, 'utf8').toString('base64')}`;
  }

  async salesReport(eventId: string): Promise<PartnerSalesGoldRow | null> {
    const row = (await this.#query(SQL.report, eventId))[0];
    if (!row) return null;
    const soldSeats = num(row.sold_seats);
    if (!Number.isFinite(soldSeats)) throw new PartnerGoldFailure('partner_sales_gold.sold_seats 모양이 다르다');
    const refundCount = num(row.refund_count);
    const refundAmount = num(row.refund_amount);
    if (!Number.isFinite(refundCount) || !Number.isFinite(refundAmount)) throw new PartnerGoldFailure('partner_sales_gold.refunds 모양이 다르다');
    return {
      eventId: text(row.event_id),
      soldSeats,
      soldOutAtMs: nullableNum(row.sold_out_ms),
      byTier: tiersOf(row.by_tier),
      salesCurve: curveOf(row.sales_curve),
      refunds: { count: refundCount, amount: refundAmount },
      recommendations: Array.isArray(row.recommendations) ? row.recommendations.filter((x): x is string => typeof x === 'string') : [],
    };
  }

  async eventOpenAtMs(eventId: string): Promise<number | null> {
    const row = (await this.#query(SQL.openAt, eventId))[0];
    if (!row) return null;
    const openMs = num(row.open_ms);
    if (!Number.isFinite(openMs)) throw new PartnerGoldFailure('gold.dim_event.open_at 모양이 다르다');
    return openMs;
  }

  async #query(sql: string, eventId: string): Promise<Record<string, unknown>[]> {
    try {
      const res = await this.#client.request({
        method: 'POST',
        path: '/',
        query: { max_execution_time: String(PARTNER_GOLD_MAX_EXECUTION_SECONDS), param_event_id: eventId },
        headers: { 'content-type': 'text/plain; charset=utf-8', authorization: this.#authorization },
        body: sql,
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new PartnerGoldFailure(`clickhouse ${res.status}`);
      }
      const body = (await res.json()) as { data?: unknown };
      return rowsOf(body.data);
    } catch (e) {
      if (e instanceof PartnerGoldFailure) throw e;
      throw new PartnerGoldFailure('clickhouse request failed');
    }
  }
}

/** 설정이 없을 때. 읽을 때마다 503 dependency-unavailable로 닫힌다 */
export class UnavailablePartnerSalesGold implements PartnerSalesGoldSource {
  async salesReport(): Promise<PartnerSalesGoldRow | null> {
    throw new PartnerGoldFailure('PEAKET_ANALYTICS_CLICKHOUSE_URL이 없다');
  }

  async eventOpenAtMs(): Promise<number | null> {
    throw new PartnerGoldFailure('PEAKET_ANALYTICS_CLICKHOUSE_URL이 없다');
  }
}
