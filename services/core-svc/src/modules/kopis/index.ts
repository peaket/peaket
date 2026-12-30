// kopis 모듈 공개 면: 공연예술통합전산망 1일 전송(F-07-16, ADR-0433, docs/features/transfer-refund.md §2.4).
export {
  buildDailyReport,
  KOPIS_NAME_MAX,
  KOPIS_NOTICE_MAX,
  KOPIS_TICKET_SELLER,
  KOPIS_TITLE_MAX,
  KopisReportRejected,
  ledgerHash,
  type KopisDailyReport,
  type KopisEventFacts,
  type LedgerDayTotals,
  type LedgerNumbers,
} from './domain/daily-report.js';
export {
  KOPIS_DEFERRAL_MAX_MS,
  KOPIS_ONSALE_AFTER_MS,
  KOPIS_ONSALE_BEFORE_MS,
  kopisDeferralOf,
  kopisOnsaleWindowAt,
  type KopisDeferral,
  type KopisDeferralDecision,
  type KopisOnsaleOpen,
  type KopisOnsaleWindow,
} from './domain/onsale-deferral.js';
export { KOPIS_PAUSE_FLAG_KEY, kopisPausedBy, kopisPauseVerdictOf } from './domain/pause.js';
export type {
  KopisAttempt,
  KopisCatalogFacts,
  KopisFailureCode,
  KopisGateway,
  KopisGatewayFailure,
  KopisOnsaleSchedule,
  KopisOverdueCases,
  KopisPause,
  KopisPauseVerdict,
  KopisReportRow,
  KopisReportStatus,
  KopisReportStore,
  KopisSendResult,
  ReconciledLedger,
} from './domain/ports.js';
export { KopisSignals, type KopisLogger } from './application/kopis-signals.js';
export { KOPIS_LOOKBACK_DAYS, KOPIS_PAUSE_ALERT_AFTER_MS, KOPIS_REPORT_TASK, KopisDailyReporter, kopisReportTasks, type KopisReporterDeps, type KopisRunResult } from './application/kopis-daily-reporter.js';
export { LoggingKopisOverdueCases, MemoryKopisReportStore, MemoryReconciledLedger } from './adapters/memory-kopis.js';
export { kopisReportCaseEventKey, kopisReportCaseRequest, OutboxKopisOverdueCases } from './adapters/outbox-kopis-overdue-cases.js';
export { KOPIS_PAUSE_FIRST_READ_TIMEOUT_MS, SettingsKopisPause, type KopisPauseSource } from './adapters/settings-kopis-pause.js';
export { HttpKopisGateway, KOPIS_TIMEOUT_MS, type HttpKopisGatewayOptions } from './adapters/http-kopis-gateway.js';
export { DrizzleKopisReportStore } from './adapters/db/drizzle-kopis-report-store.js';
export { DrizzleKopisCatalogFacts } from './adapters/db/drizzle-kopis-catalog-facts.js';
export {
  assembleKopisWiring,
  GrpcReconciledLedger,
  type AssembleKopisOptions,
  type GrpcReconciledLedgerOptions,
  type ReconciledLedgerClients,
} from './adapters/grpc-reconciled-ledger.js';
export { KopisModule } from './kopis.module.js';
export { DrizzleKopisReportRecords } from './adapters/db/drizzle-kopis-report-records.js';
export type { KopisReportRecord, KopisReportRecords } from './domain/report-records.js';
