// 수요 예측 모듈 공개 면(ADR-0078 결정 1, ADR-0416). AppModule·작업·시험은 이 파일로만 가져온다.
export { DemandForecastModule, type DemandForecastWiring } from './demand-forecast.module.js';
export { demandForecastWiringFromEnv } from './wiring.js';
export { DemandForecasts, type DemandForecastsDeps, type SweepResult } from './application/demand-forecasts.js';
export { MemoryDemandForecastStore } from './adapters/memory-demand-forecast-store.js';
export { DrizzleDemandForecastStore } from './adapters/db/drizzle-demand-forecast-store.js';
export { HttpCoreDemandInputs, UnavailableDemandInputs, demandInputsOf, CORE_DEMAND_INPUTS_TIMEOUT_MS } from './adapters/http-core-demand-inputs.js';
export { ClickHouseDemandRatio, EmptyDemandRatio, DEMAND_RATIO_CLICKHOUSE_READER, DEMAND_RATIO_MAX_ROWS, DEMAND_RATIO_SQL } from './adapters/clickhouse-demand-ratio.js';
export { FileForecastIntake, MemoryForecastIntake, FORECAST_INTAKE_DIR } from './adapters/file-forecast-intake.js';
export { CoreOnsaleOpens } from './adapters/core-onsale-opens.js';
export {
  DAILY_HORIZON_MS,
  DEFAULT_RATIO_MEDIAN,
  DEFAULT_RATIO_UPPER,
  MIN_FORECAST_SAMPLE,
  SALE_REVIEW_RECORD_GAP_MS,
  T_MINUS_30_MS,
  dailyBoundaryMs,
  forecastRecord,
  forecastView,
  intakeRowOf,
  medianAndUpper,
  similarRange,
  suggestedScaleOf,
  type DemandForecast,
  type ForecastHistoryRow,
  type ForecastRecord,
  type ForecastTrigger,
  type ShowScale,
} from './domain/demand-forecast.js';
export {
  DemandSourceUnavailable,
  TooManyOnsaleOpens,
  type DemandForecastStore,
  type DemandInputs,
  type DemandInputsSource,
  type DemandRatioHistory,
  type ForecastIntake,
  type OnsaleOpensSource,
  type RecordGuard,
} from './domain/ports.js';
