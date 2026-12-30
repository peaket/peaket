// F-04-21 관제 공연 리포트 모듈 공개 면. 도메인·포트·어댑터·환경 조립·생성 한 바퀴를 내보낸다.
// 조립 모듈은 AppModule이 reports.module.ts에서 직접 가져온다(도메인 시험이 무거운 HTTP 의존을 끌지 않게).
export type { ReportsModuleDeps } from './reports.module.js';
export { ListEventReports } from './application/list-event-reports.js';
export { GetEventReport } from './application/get-event-report.js';
export { GenerateEventReports, NO_DECISIONS, REPORT_LOOKBACK_MS, TIMELINE_LIMIT, generatingSourceOf, type GenerateEventReportsDeps, type GenerateRound } from './application/generate-event-reports.js';
export { reportsFromEnv, type ReportsWiring } from './wiring.js';
export { ClickHouseReportSource, ReportSourceFailure, type ClickHouseReportSourceOptions } from './adapters/clickhouse-report-source.js';
export { S3ReportStore, type S3ReportStoreOptions } from './adapters/s3-report-store.js';
export { ReportNotConfiguredError, UnavailableReportSource, UnavailableReportStore } from './adapters/unavailable-report.js';
export { DECISION_CHECK_LIMIT, decisionChecksOf, suggestedResultOf, withRuleDecisions, type DecisionCheckSeed, type SuggestedResult } from './domain/decision-checks.js';
export { MemoryReportSource, type MemoryReportSourceSeed } from './adapters/memory-report-source.js';
export { cell, kstText, table } from './domain/markdown.js';
export { commandLabel, timelineTable } from './domain/report-section-markdown.js';
export { sectionsOf, type MissedBots, type ReportExtras, type ReportSections, type SectionSource, type TimelineLine } from './domain/report-sections.js';
export { MemoryReportStore } from './adapters/memory-report-store.js';
export {
  REPORT_STAGES,
  eventReportOf,
  latestDoneRunOf,
  latestRunOf,
  markdownOf,
  storedReportOf,
  summaryOf,
  type DeferReason,
  type ReportMetric,
  type ReportPayload,
  type ReportQuality,
  type ReportMetricView,
  type ReportQualityView,
  type ReportRuleCheck,
  type ReportDecisionCheckView,
  type ReportRuleCheckView,
  type ReportStage,
  type ReportSummaryView,
  type ReportView,
  type RuleGoldVerdict,
  type StageResult,
  type StageRun,
  type StoredReport,
} from './domain/report.js';
export {
  ReportProblem,
  type DecisionLookup,
  type GeneratingReportSource,
  type RecentStageRun,
  type ReportLog,
  type ReportProblemType,
  type ReportSource,
  type ReportStore,
  type MissedBotLookup,
  type StageRunFeed,
  type TimelineLookup,
  type TimelineQuery,
} from './domain/ports.js';
