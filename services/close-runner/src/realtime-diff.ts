// 실시간 대비 대조(docs/features/analytics.md §4.4, A-T8, F-04-5 OPS-230). 마감마다 같은 지표를 실시간 표(rt.v_cumulative)와 골드로 세어 견주고,
// 기준을 넘게 어긋난 지표의 결정 규칙을 판정 보류로 보낸다(그 코드를 dbt의 quality_failed로 넘긴다).
// 판매 좌석·판매 금액은 차이 0, 퍼널 집계(진입·입장·홀드·주문)는 0.1% 이내다. 값은 정본 §4.4·NFR-026이 정하고 여기서 새로 정하지 않는다.
// R2 뒤의 판은 퍼널을 R2에서 얼려 옮긴 것이라(analytics §4.3) 계속 쌓이는 실시간 표와 견줄 수 없다. 그때는 R2가 견준 결과를 잇는다.
// 읽기만 한다(an_rt_reader 권한 범위). 실시간 표를 못 읽거나 비어 있으면 '차이 없음'으로 통과시키지 않고 대상 지표 전부를 보류로 보낸다(fail-closed).
import type { ClickHouse } from './clickhouse.js';
import type { CloseDiffs } from './dbt.js';

/** 퍼널 집계의 허용 오차: analytics §4.4·NFR-026의 0.1% [가정]. 정본 값이 바뀌면 여기만 고친다 */
export const FUNNEL_TOLERANCE = 0.001;

export interface RealtimeComparison {
  /** 판정을 보류할 지표 코드(판매 좌석·판매 금액은 그 이름, 퍼널은 metrics.yml의 지표 코드) */
  failed: string[];
  /** 로그·품질 표에 남길 요약(숫자만, 개인정보 없음) */
  detail: string;
  /** 리포트에 싣는 차이(analytics §8.2 10). 견주지 못한 칸은 없다 */
  diffs: Pick<CloseDiffs, 'seats' | 'sales_won' | 'funnel_ratio'>;
}

/** 차이 0만 통과하는 칸(rt.v_cumulative의 지표 이름 = 지표 코드) */
const EXACT = ['sold_seats', 'sales_amount'] as const;
/** 허용 오차 안이면 통과하는 퍼널 칸 → 지표 코드(metrics.yml: 3번은 F3 입장·승인, 4번은 단계별 전환) */
const FUNNEL: ReadonlyMap<string, string> = new Map([
  ['funnel_admitted', 'admission_to_purchase_rate'],
  ['funnel_approved', 'admission_to_purchase_rate'],
  ['funnel_first_hold', 'stage_conversion'],
  ['funnel_payment_accepted', 'stage_conversion'],
  ['funnel_issued', 'stage_conversion'],
]);
/** 대조 대상 지표 코드 전부(읽기 실패·0줄일 때 모두 보류) */
const ALL_CODES: readonly string[] = [...new Set([...EXACT, ...FUNNEL.values()])];

/** 순수 계산: 실시간 표와 골드의 같은 칸을 견준다. 없는 칸은 0으로 본다 */
export function compareRealtime(rt: ReadonlyMap<string, number>, gold: ReadonlyMap<string, number>, tolerance: number = FUNNEL_TOLERANCE): RealtimeComparison {
  const failed = new Set<string>();
  const parts: string[] = [];
  const diff = (key: string, code: string, ok: (r: number, g: number) => boolean) => {
    const r = rt.get(key) ?? 0;
    const g = gold.get(key) ?? 0;
    if (ok(r, g)) return;
    failed.add(code);
    parts.push(`${key} 실시간 ${r} ≠ 골드 ${g}`);
  };
  const ratioOf = (r: number, g: number) => Math.abs(r - g) / Math.max(r, 1);
  for (const key of EXACT) diff(key, key, (r, g) => r === g);
  for (const [key, code] of FUNNEL) diff(key, code, (r, g) => ratioOf(r, g) <= tolerance);
  const signed = (key: string) => (rt.get(key) ?? 0) - (gold.get(key) ?? 0);
  return {
    failed: [...failed],
    detail: parts.length ? parts.join('; ') : '실시간 표와 골드가 같다',
    diffs: { seats: signed('sold_seats'), sales_won: signed('sales_amount'), funnel_ratio: Math.max(...[...FUNNEL.keys()].map((key) => ratioOf(rt.get(key) ?? 0, gold.get(key) ?? 0))) },
  };
}

const FUNNEL_CODES: ReadonlySet<string> = new Set(FUNNEL.values());

/** 얼린 판(R2)이 남긴 퍼널 판정 보류 코드. 기록이 없으면 견준 적이 없는 것이라 모두 보류한다 */
async function frozenFunnelFailures(ch: ClickHouse, eventId: string, frozenRunId: string): Promise<string[]> {
  const [log] = await ch.query<{ quality_failed: string[] }>("SELECT quality_failed FROM gold.close_run_log WHERE event_id = {e:String} AND run_id = {r:String} AND result = 'DONE' LIMIT 1", { e: eventId, r: frozenRunId });
  return log ? log.quality_failed.filter((code) => FUNNEL_CODES.has(code)) : [...FUNNEL_CODES];
}

const failClosed = (why: string): RealtimeComparison => ({ failed: [...ALL_CODES], detail: `실시간 대조 ${why}: 대상 지표 전부 판정 보류`, diffs: {} });

/** 실시간 표와 이번 판 골드(F11·F3)를 읽어 견준다. 읽기 실패·0줄은 대상 지표 전부 보류(fail-closed). frozenRunId는 이번 판이 온세일 사실을 옮겨 온 R2 판이다 */
export async function realtimeRun(ch: ClickHouse, eventId: string, runId: string, frozenRunId: string | null = null): Promise<RealtimeComparison> {
  let rows: { metric: string; dim: string; value: string }[];
  try {
    rows = await ch.query('SELECT metric, dim, toString(value) AS value FROM rt.v_cumulative(event_id = {e:String})', { e: eventId });
  } catch {
    return failClosed('읽기 실패');
  }
  if (rows.length === 0) return failClosed('0줄');
  const rt = new Map(rows.filter((r) => !r.dim).map((r) => [r.metric, Number(r.value)]));
  const gold = new Map<string, number>();
  try {
    const summary = await ch.query<Record<string, string>>('SELECT toString(sold_seats) AS sold_seats, toString(sales_amount) AS sales_amount FROM gold.fct_event_summary WHERE event_id = {e:String} AND run_id = {r:String}', { e: eventId, r: runId });
    gold.set('sold_seats', Number(summary[0]?.sold_seats ?? 0));
    gold.set('sales_amount', Number(summary[0]?.sales_amount ?? 0));
    if (frozenRunId !== null) {
      for (const key of FUNNEL.keys()) gold.set(key, rt.get(key) ?? 0);
      const sales = compareRealtime(rt, gold);
      const funnelFailed = await frozenFunnelFailures(ch, eventId, frozenRunId);
      return { failed: [...sales.failed, ...funnelFailed], detail: `${sales.detail}; 구매 단계는 R2에서 견준 결과(${funnelFailed.length === 0 ? '같음' : '보류'})를 잇는다`, diffs: { seats: sales.diffs.seats, sales_won: sales.diffs.sales_won } };
    }
    const funnel = await ch.query<Record<string, string>>(
      'SELECT toString(sum(admitted)) AS admitted, toString(sum(first_hold)) AS first_hold, toString(sum(payment_accepted)) AS payment_accepted, toString(sum(approved)) AS approved, toString(sum(issued)) AS issued FROM gold.fct_funnel_cohort WHERE event_id = {e:String} AND run_id = {r:String}',
      { e: eventId, r: runId },
    );
    for (const k of ['admitted', 'first_hold', 'payment_accepted', 'approved', 'issued']) gold.set(`funnel_${k}`, Number(funnel[0]?.[k] ?? 0));
  } catch {
    return failClosed('읽기 실패(골드)');
  }
  return compareRealtime(rt, gold);
}
