// 같은 규모 퍼널 기준선 골드 읽기(docs/observability.md §5 483행·§13 '데이터 기반 비교 기준선', OPS-140, 계획 F-01-11-s4 §3.3).
// - 지표 뷰 gold.mtr_event_metric(현재 판·마감 단계)의 stage_conversion first_hold·payment_accepted 값을, 현재 판 gold.dim_event의 size_grade·open_date로 거른다.
//   뜻은 data/macros/metrics.sql baseline_band와 같다(같은 규모·확정 R1~R3·값이 있는 줄·730일 안, 중앙값 quantileExact(0.5)).
//   다른 점: 포트에 회차 ID가 없어 기준 회차는 오픈 날이 그 회차보다 엄격히 앞선 것만 센다(그 회차 자신과 같은 날 연 회차가 빠진다).
// - SQL은 고정 문장이고 규모·오픈 날만 매개변수로 넘긴다(문자열 잇기 금지). 읽기 사용자는 an_ops_reader(gold.* SELECT)다.
// - 64비트 정수는 FORMAT JSON에서 글자로 오므로 숫자로 바꾼다. 읽지 못하면 던진다(갱신 작업이 다음 틱에 다시 묻는다).
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import { type BaselineMedian, type BaselineScale, type BaselineSource, TRANSITION_OF_DIM } from '../domain/funnel-baseline.js';

export const FUNNEL_BASELINE_CLICKHOUSE_READER = 'an_ops_reader';
/** 조회 하나의 서버 실행 상한(초, analytics §11 읽기 사용자 상한 10초 안) */
export const FUNNEL_BASELINE_MAX_EXECUTION_SECONDS = 5;
export const FUNNEL_BASELINE_HTTP_TIMEOUT_MS = 6_000;
/** 기준선 기간(정본 §13 '최근 2년', baseline_band와 같은 730일) */
export const FUNNEL_BASELINE_DAYS = 730;

export const FUNNEL_BASELINE_SQL = `SELECT m.dim AS dim, toFloat64(quantileExact(0.5)(assumeNotNull(m.value))) AS median, toUInt64(count()) AS n
FROM gold.mtr_event_metric AS m
INNER JOIN (
  SELECT event_id, size_grade, open_date FROM gold.dim_event
  WHERE (event_id, run_id) IN (SELECT event_id, argMax(run_id, switched_at) FROM gold.current_run GROUP BY event_id)
) AS d ON d.event_id = m.event_id
WHERE m.metric = 'stage_conversion'
  AND m.dim IN ('first_hold', 'payment_accepted')
  AND m.close_stage IN ('R1', 'R2', 'R3')
  AND m.value IS NOT NULL
  AND d.size_grade = {scale:String}
  AND d.open_date < toDate({open_date:String})
  AND d.open_date > toDate({open_date:String}) - ${FUNNEL_BASELINE_DAYS}
GROUP BY m.dim
FORMAT JSON`;

export interface ClickHouseBaselineSourceOptions {
  readonly baseUrl: string;
  readonly user?: string;
  readonly password?: string;
  readonly timeoutCapMs?: number;
  readonly fetch?: typeof fetch;
}

const SCALES: readonly BaselineScale[] = ['LARGE', 'MEDIUM', 'SMALL'];
const OPEN_DATE = /^\d{4}-\d{2}-\d{2}$/;
const num = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : Number.NaN);

export class ClickHouseBaselineSource implements BaselineSource {
  readonly #client: ExternalHttpClient;
  readonly #authorization: string;

  constructor(o: ClickHouseBaselineSourceOptions) {
    this.#client = createExternalHttpClient({
      provider: 'funnel-baseline-clickhouse',
      baseUrl: o.baseUrl,
      timeoutCapMs: o.timeoutCapMs ?? FUNNEL_BASELINE_HTTP_TIMEOUT_MS,
      ...(o.fetch ? { fetch: o.fetch } : {}),
    });
    this.#authorization = `Basic ${Buffer.from(`${o.user ?? FUNNEL_BASELINE_CLICKHOUSE_READER}:${o.password ?? ''}`, 'utf8').toString('base64')}`;
  }

  async medians(q: { scale: BaselineScale; openDate: string }): Promise<readonly BaselineMedian[]> {
    if (!SCALES.includes(q.scale)) throw new RangeError(`규모가 틀렸다: ${String(q.scale)}`);
    if (!OPEN_DATE.test(q.openDate)) throw new RangeError(`오픈 날 꼴이 틀렸다: ${q.openDate}`);
    const res = await this.#client.request({
      method: 'POST',
      path: '/',
      query: { max_execution_time: String(FUNNEL_BASELINE_MAX_EXECUTION_SECONDS), param_scale: q.scale, param_open_date: q.openDate },
      headers: { 'content-type': 'text/plain; charset=utf-8', authorization: this.#authorization },
      body: FUNNEL_BASELINE_SQL,
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`funnel-baseline clickhouse ${res.status}`);
    }
    const data = ((await res.json()) as { data?: unknown }).data;
    if (!Array.isArray(data)) throw new Error('funnel-baseline 응답 모양이 다르다');
    const out: BaselineMedian[] = [];
    for (const item of data) {
      if (typeof item !== 'object' || item === null) continue;
      const r = item as Record<string, unknown>;
      if (typeof r.dim !== 'string' || !Object.hasOwn(TRANSITION_OF_DIM, r.dim)) continue;
      const median = num(r.median);
      const n = num(r.n);
      if (!Number.isFinite(median) || !Number.isSafeInteger(n)) throw new Error('funnel-baseline 칸 모양이 다르다');
      out.push({ dim: r.dim as BaselineMedian['dim'], median, n });
    }
    return out;
  }
}
