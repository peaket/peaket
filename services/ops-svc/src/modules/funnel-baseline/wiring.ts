// 퍼널 기준선 게이지의 환경 조립(OPS-140, 계획 docs/review/plans/F-01-11-s4.md §3.3 '조립').
// core 목록은 PEAKET_CORE_HTTP_URL(내부 토큰 PEAKET_INTERNAL_TOKEN), 골드는 PEAKET_ANALYTICS_CLICKHOUSE_URL(an_ops_reader)이다.
// 둘 다 있을 때만 갱신 작업을 만들고, 하나라도 없으면 돌지 않고 빠진 이름을 적은 경고 한 줄을 돌려준다(규칙이 기본값 0.8로 메운다).
// 여러 복제가 같은 게이지를 내도 된다(규칙이 max by (event_id)로 하나로 본다).
import { HttpOnsaleScheduleSource } from '../commands/index.js';
import { ClickHouseBaselineSource, FUNNEL_BASELINE_CLICKHOUSE_READER } from './adapters/clickhouse-baseline-source.js';
import { CoreBaselineOnsaleOpens } from './adapters/core-onsale-opens.js';
import { FunnelBaselineRefresher } from './application/funnel-baseline-refresher.js';
import { OnsaleWindowRefresher } from './application/onsale-window-refresher.js';
import type { BaselineGauge } from './domain/funnel-baseline.js';
import type { OnsaleWindowGauge } from './domain/onsale-window.js';

/** core 목록 읽기 한도(ms) */
const CORE_TIMEOUT_MS = 5_000;

const has = (v: string | undefined): v is string => typeof v === 'string' && v.trim() !== '';

export function funnelBaselineFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  deps: { readonly gauge: BaselineGauge; readonly now?: () => number },
): { refresher: FunnelBaselineRefresher | null; warnings: readonly string[] } {
  const core = env.PEAKET_CORE_HTTP_URL;
  const ch = env.PEAKET_ANALYTICS_CLICKHOUSE_URL;
  if (!has(core) || !has(ch)) {
    const missing = [...(has(core) ? [] : ['PEAKET_CORE_HTTP_URL']), ...(has(ch) ? [] : ['PEAKET_ANALYTICS_CLICKHOUSE_URL'])];
    return { refresher: null, warnings: [`${missing.join('·')}이 없어 퍼널 기준선 게이지(funnel_baseline_ratio)를 내지 않는다(처리량 급감 경보는 기본값 0.8로 잰다)`] };
  }
  const token = has(env.PEAKET_INTERNAL_TOKEN) ? env.PEAKET_INTERNAL_TOKEN : undefined;
  const refresher = new FunnelBaselineRefresher({
    opens: new CoreBaselineOnsaleOpens(new HttpOnsaleScheduleSource({ baseUrl: core, ...(token ? { token } : {}), timeoutMs: CORE_TIMEOUT_MS })),
    baselines: new ClickHouseBaselineSource({
      baseUrl: ch,
      user: has(env.PEAKET_ANALYTICS_CLICKHOUSE_USER) ? env.PEAKET_ANALYTICS_CLICKHOUSE_USER : FUNNEL_BASELINE_CLICKHOUSE_READER,
      ...(has(env.PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD) ? { password: env.PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD } : {}),
    }),
    gauge: deps.gauge,
    ...(deps.now ? { now: deps.now } : {}),
  });
  return { refresher, warnings: [] };
}

/**
 * 대형·중형 온세일 윈도우 게이지의 환경 조립(F-01-11-close §3.3). core 목록만 있으면 되고 ClickHouse는 보지 않는다.
 * 없으면 돌지 않고 빠진 이름을 적은 경고 한 줄을 돌려준다(게이지가 없으면 누수 SEV3만 운다: 규칙의 or vector(0)).
 */
export function onsaleWindowFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  deps: { readonly gauge: OnsaleWindowGauge; readonly now?: () => number },
): { refresher: OnsaleWindowRefresher | null; warnings: readonly string[] } {
  const core = env.PEAKET_CORE_HTTP_URL;
  if (!has(core)) {
    return { refresher: null, warnings: ['PEAKET_CORE_HTTP_URL이 없어 온세일 윈도우 게이지(onsale_window_active·onsale_window_upcoming)를 내지 않는다(자원 누수 SEV2 규칙은 게이지가 없으면 SEV3만 분다)'] };
  }
  const token = has(env.PEAKET_INTERNAL_TOKEN) ? env.PEAKET_INTERNAL_TOKEN : undefined;
  const refresher = new OnsaleWindowRefresher({
    opens: new CoreBaselineOnsaleOpens(new HttpOnsaleScheduleSource({ baseUrl: core, ...(token ? { token } : {}), timeoutMs: CORE_TIMEOUT_MS })),
    gauge: deps.gauge,
    ...(deps.now ? { now: deps.now } : {}),
  });
  return { refresher, warnings: [] };
}
