// 퍼널 기준선 모듈 공개 면(docs/observability.md §5 483행, OPS-140). 시작 파일·시험은 이 파일로만 가져온다.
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
export { FunnelBaselineRefresher, type FunnelBaselineRefresherDeps } from './application/funnel-baseline-refresher.js';
export { PromBaselineGauge } from './adapters/prom-baseline-gauge.js';
export { ClickHouseBaselineSource, FUNNEL_BASELINE_CLICKHOUSE_READER, FUNNEL_BASELINE_SQL, type ClickHouseBaselineSourceOptions } from './adapters/clickhouse-baseline-source.js';
export { CoreBaselineOnsaleOpens } from './adapters/core-onsale-opens.js';
export { funnelBaselineFromEnv } from './wiring.js';
