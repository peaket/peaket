// 퍼널 기준선·온세일 윈도우 모듈 공개 면(docs/observability.md §5 483행·'자원 누수 의심', OPS-140). 시작 파일·시험은 이 파일로만 가져온다.
export {
  BASELINE_WINDOW_AFTER_MS,
  BASELINE_WINDOW_BEFORE_MS,
  DEFAULT_BASELINE_RATIO,
  FUNNEL_BASELINE_TICK_MS,
  FUNNEL_TRANSITIONS,
  MIN_BASELINE_EVENTS,
  chooseBaseline,
  type BaselineDim,
  type BaselineGauge,
  type BaselineMedian,
  type BaselineOnsaleOpen,
  type BaselineRatios,
  type BaselineScale,
  type BaselineSource,
  type FunnelTransition,
  type OnsaleOpensSource,
} from './domain/funnel-baseline.js';
export {
  ONSALE_WINDOW_AFTER_MS,
  ONSALE_WINDOW_BEFORE_MS,
  ONSALE_WINDOW_TICK_MS,
  ONSALE_WINDOW_UPCOMING_MS,
  isOnsaleWindowActive,
  isOnsaleWindowUpcoming,
  onsaleWindowStartMs,
  onsaleWindowState,
  type OnsaleWindowGauge,
  type OnsaleWindowState,
} from './domain/onsale-window.js';
export { FunnelBaselineRefresher, type FunnelBaselineRefresherDeps } from './application/funnel-baseline-refresher.js';
export { OnsaleWindowRefresher, type OnsaleWindowRefresherDeps } from './application/onsale-window-refresher.js';
export { PromBaselineGauge } from './adapters/prom-baseline-gauge.js';
export { PromOnsaleWindowGauge } from './adapters/prom-onsale-window-gauge.js';
export { ClickHouseBaselineSource, FUNNEL_BASELINE_CLICKHOUSE_READER, FUNNEL_BASELINE_SQL, type ClickHouseBaselineSourceOptions } from './adapters/clickhouse-baseline-source.js';
export { CoreBaselineOnsaleOpens } from './adapters/core-onsale-opens.js';
export { funnelBaselineFromEnv, onsaleWindowFromEnv } from './wiring.js';
