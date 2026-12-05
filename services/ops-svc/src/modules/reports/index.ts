// F-04-21 관제 공연 리포트 모듈 공개 면. 도메인·포트·메모리 어댑터를 내보낸다.
// 조립 모듈은 AppModule이 reports.module.ts에서 직접 가져온다(도메인 시험이 무거운 HTTP 의존을 끌지 않게).
export type { ReportsModuleDeps } from './reports.module.js';
export { ListEventReports } from './application/list-event-reports.js';
export { GetEventReport } from './application/get-event-report.js';
export { MemoryReportSource, type MemoryReportSourceSeed } from './adapters/memory-report-source.js';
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
  type ReportRuleCheckView,
  type ReportStage,
  type ReportSummaryView,
  type ReportView,
  type RuleGoldVerdict,
  type StageResult,
  type StageRun,
  type StoredReport,
} from './domain/report.js';
export { ReportProblem, type ReportProblemType, type ReportSource, type ReportStore } from './domain/ports.js';
