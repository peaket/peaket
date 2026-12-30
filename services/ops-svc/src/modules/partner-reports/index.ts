// 파트너 리포트 모듈 공개 면(SCR-027, FR-068·FR-074). AppModule·시험은 이 파일로만 가져온다.
export { PartnerReportsModule, closedCasesOf, type PartnerReportsModuleDeps } from './partner-reports.module.js';
export { partnerReportsSourceFromEnv, type PartnerReportsSourceWiring } from './wiring.js';
export { GetPartnerSalesReport } from './application/get-partner-sales-report.js';
export { AnswerRecommendation } from './application/answer-recommendation.js';
export { GetPartnerFraudReport } from './application/get-partner-fraud-report.js';
export { assertPartnerEvent } from './application/assert-partner-event.js';
export { ClickHousePartnerGold, PARTNER_GOLD_CLICKHOUSE_READER, PARTNER_GOLD_HTTP_TIMEOUT_MS, PARTNER_GOLD_MAX_EXECUTION_SECONDS, UnavailablePartnerSalesGold } from './adapters/clickhouse-partner-gold.js';
export { CLOSED_FRAUD_STATUSES, InvestigationClosedCases } from './adapters/investigation-closed-cases.js';
export {
  FRAUD_REPORT_DAY_BOUNDARY_KST_MS,
  ONSALE_WINDOW_MS,
  PARTNER_REPORT_MIN_CELL,
  lastFraudReportAsOfMs,
  promoterFraudReportOf,
  salesReportOf,
  type FraudCountCell,
  type FraudReportCategory,
  type PartnerSalesCurveCell,
  type PartnerSalesGoldRow,
  type PartnerSalesReport,
  type PartnerSalesReportCurveCell,
  type PartnerSalesReportTier,
  type PartnerSalesTier,
  type PartnerRecommendation,
  type PartnerSalesPace,
  type PartnerStage,
  type PartnerTierPace,
  type PromoterFraudReport,
} from './domain/partner-reports.js';
export {
  PartnerGoldFailure,
  PartnerReportProblem,
  type ClosedFraudCases,
  type PartnerEventOwner,
  type PartnerEventOwners,
  type PartnerRecommendationBook,
  type PartnerSalesGoldSource,
} from './domain/ports.js';
