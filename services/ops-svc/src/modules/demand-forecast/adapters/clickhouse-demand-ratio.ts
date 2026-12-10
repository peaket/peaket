// 골드 뷰 gold.mtr_demand_ratio 읽기 어댑터(docs/features/analytics.md §6.3 끝 문단, ADR-0078 결정 1, ADR-0416 결정 4).
// - 뷰에는 회차별 오픈 30분 전 구독 수(subscribers_30m)와 실제 진입 인원(entrants)이 최근 2년 치 있고 사람 단위 행이 없다.
// - SQL은 고정 문장이고 회차 ID·구독 수 범위만 매개변수로 넘긴다. 읽기 사용자는 an_ops_reader(gold.* SELECT, 0001_users.sql)다.
// - 64비트 정수는 FORMAT JSON에서 글자로 오므로 숫자로 바꾼다. 읽지 못하면 DemandSourceUnavailable.
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import type { ForecastHistoryRow } from '../domain/demand-forecast.js';
import { DemandSourceUnavailable, type DemandRatioHistory } from '../domain/ports.js';

export const DEMAND_RATIO_CLICKHOUSE_READER = 'an_ops_reader';
/** 조회 하나의 서버 실행 상한(초, analytics §11 읽기 사용자 상한 10초 안) */
export const DEMAND_RATIO_MAX_EXECUTION_SECONDS = 5;
export const DEMAND_RATIO_HTTP_TIMEOUT_MS = 6_000;
/** 한 번에 읽는 지난 회차 상한(최근 오픈 순). 2년 치 비슷한 회차가 이보다 많아도 중앙값·백분위에 충분하다 [가정] */
export const DEMAND_RATIO_MAX_ROWS = 1_000;

export const DEMAND_RATIO_SQL = `SELECT toUInt64(subscribers_30m) AS subscribers_30m, toUInt64(entrants) AS entrants
FROM gold.mtr_demand_ratio
WHERE event_id != {event_id:String}
  AND subscribers_30m >= {low:UInt64}
  AND subscribers_30m <= {high:UInt64}
ORDER BY open_at DESC
LIMIT ${DEMAND_RATIO_MAX_ROWS}
FORMAT JSON`;

export interface ClickHouseDemandRatioOptions {
  readonly baseUrl: string;
  readonly user?: string;
  readonly password?: string;
  readonly timeoutCapMs?: number;
  readonly fetch?: typeof fetch;
}

const num = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : Number.NaN);

export class ClickHouseDemandRatio implements DemandRatioHistory {
  readonly #client: ExternalHttpClient;
  readonly #authorization: string;

  constructor(o: ClickHouseDemandRatioOptions) {
    this.#client = createExternalHttpClient({
      provider: 'demand-ratio-clickhouse',
      baseUrl: o.baseUrl,
      timeoutCapMs: o.timeoutCapMs ?? DEMAND_RATIO_HTTP_TIMEOUT_MS,
      ...(o.fetch ? { fetch: o.fetch } : {}),
    });
    this.#authorization = `Basic ${Buffer.from(`${o.user ?? DEMAND_RATIO_CLICKHOUSE_READER}:${o.password ?? ''}`, 'utf8').toString('base64')}`;
  }

  async similar(q: { eventId: string; low: number; high: number }): Promise<readonly ForecastHistoryRow[]> {
    let data: unknown;
    try {
      const res = await this.#client.request({
        method: 'POST',
        path: '/',
        query: {
          max_execution_time: String(DEMAND_RATIO_MAX_EXECUTION_SECONDS),
          param_event_id: q.eventId,
          param_low: String(Math.max(0, Math.trunc(q.low))),
          param_high: String(Math.max(0, Math.trunc(q.high))),
          // 실버 조회 기록과 같은 꼴로 회차를 남긴다(analytics README '실버 조회 기록')
          log_comment: `event_id=${q.eventId}`,
        },
        headers: { 'content-type': 'text/plain; charset=utf-8', authorization: this.#authorization },
        body: DEMAND_RATIO_SQL,
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new DemandSourceUnavailable(`clickhouse ${res.status}`);
      }
      data = ((await res.json()) as { data?: unknown }).data;
    } catch (e) {
      if (e instanceof DemandSourceUnavailable) throw e;
      throw new DemandSourceUnavailable('clickhouse request failed');
    }
    if (!Array.isArray(data)) throw new DemandSourceUnavailable('mtr_demand_ratio 응답 모양이 다르다');
    const out: ForecastHistoryRow[] = [];
    for (const item of data) {
      if (typeof item !== 'object' || item === null) continue;
      const r = item as Record<string, unknown>;
      const subscribers30m = num(r.subscribers_30m);
      const entrants = num(r.entrants);
      if (!Number.isFinite(subscribers30m) || !Number.isFinite(entrants)) throw new DemandSourceUnavailable('mtr_demand_ratio 칸 모양이 다르다');
      out.push({ subscribers30m, entrants });
    }
    return out;
  }
}

/** 분석 주소가 없을 때(local·ci): 지난 회차가 없다(기본 비율). 운영은 주소가 있어야 비율이 실제 값이 된다 */
export class EmptyDemandRatio implements DemandRatioHistory {
  async similar(): Promise<readonly ForecastHistoryRow[]> {
    return [];
  }
}
