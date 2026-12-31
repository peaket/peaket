// F-04-12 조사 모듈 공개 면. 다른 컨텍스트·시험은 이 파일로만 가져온다.
export { InvestigationsModule, type InvestigationsModuleDeps } from './investigations.module.js';
export { Investigations, etag, type FraudActor, type InvestigationsDeps } from './application/investigations.js';
export { FraudClusterRunService } from './application/run-cluster.js';
export { VerifyDailySnapshots } from './application/verify-daily.js';
export { SNAPSHOT_VERIFY_SWEEP_MS, startSnapshotVerificationSweep, type SnapshotVerificationSweep } from './application/investigation-maintenance.js';
export {
  FRAUD_CLUSTER_TICK_MS,
  FRAUD_FIRST_SNAPSHOT_AFTER_MS,
  FraudClusterScheduler,
  dueSnapshotAtMs,
  startFraudClusterCandidateSweep,
  type FraudClusterSweep,
  type FraudClusterTickResult,
} from './application/fraud-cluster-scheduler.js';
export {
  INV_FORENSICS_CLI_TIMEOUT_MS,
  InvForensicsCli,
  InvForensicsCliError,
  InvForensicsClusterRunner,
  InvForensicsSnapshotFreezer,
  InvForensicsSnapshotVerifier,
  InvForensicsTimeoutError,
  clusterArgs,
  invForensicsEnv,
  invForensicsWiringFromEnv,
  parseInvForensicsJson,
  snapshotArgs,
  spawnInvForensics,
  type InvForensicsCliConfig,
  type InvForensicsClusterInput,
  type InvForensicsSnapshotInput,
  type InvForensicsSpawn,
  type InvForensicsSpawnResult,
  type InvForensicsWiring,
} from './adapters/inv-forensics-cli.js';
export { CoreFraudEventWindows, FraudEventWindowsUnavailable, onsaleOpensOf } from './adapters/core-fraud-event-windows.js';
export { assembleInvForensics, type InvForensicsAssembly } from './adapters/inv-forensics-wiring.js';
export { MemoryInvestigationStore } from './adapters/memory-investigation-store.js';
export {
  GRAPH_EDGE_LIMIT,
  GRAPH_IP_REVEAL_DAILY_LIMIT,
  GRAPH_NODE_LIMIT,
  FraudGraphExpiredError,
  FraudGraphUnavailableError,
  graphPseudonym,
  graphViewOf,
  maskGraphIp,
  planFraudGraph,
  type FraudGraphPlan,
  type FraudGraphScope,
  type GraphLinkRow,
  type GraphNodeRecord,
  type GraphRequestRow,
  type PlannedGraphEdge,
  type PlannedGraphNode,
} from './domain/fraud-graph.js';
export { ClickHouseGraphReader, type ClickHouseGraphReaderConfig } from './adapters/clickhouse-graph-reader.js';
export { ClickHouseFraudGraph, type ClickHouseFraudGraphDeps, type ClickHouseGraphRows } from './adapters/clickhouse-fraud-graph.js';
export { MemoryFraudGraphNodeStore, MemoryFraudGraphSource } from './adapters/memory-fraud-graph.js';
export { MemoryIpRevealLimiter, RedisIpRevealLimiter, ipRevealExpiresAtMs, ipRevealLimitKey } from './adapters/ip-reveal-limiters.js';
export { UnavailableFraudGraphSource, UnavailableIpRevealLimiter } from './adapters/unavailable-graph.js';
export {
  DEFAULT_INV_GRAPH_TIMEOUT_MS,
  MAX_INV_GRAPH_TIMEOUT_MS,
  MIN_INV_GRAPH_TIMEOUT_MS,
  assembleFraudGraph,
  fraudGraphWiringFromEnv,
  ipRevealLimiterWiringFromEnv,
  type FraudGraphAssembly,
  type FraudGraphAssemblyOptions,
  type FraudGraphSourceWiring,
  type IpRevealLimiterWiring,
} from './adapters/graph-wiring.js';
export { DrizzleFraudGraphNodeStore } from './adapters/db/drizzle-fraud-graph-nodes.js';
export { DrizzleInvestigationStore } from './adapters/db/drizzle-investigation-store.js';
export { GrpcTransferLocks, UnavailableTransferLocks } from './adapters/grpc-transfer-locks.js';
export { GrpcFraudTickets } from './adapters/grpc-fraud-tickets.js';
export { GrpcFraudCancellations } from './adapters/grpc-fraud-cancellations.js';
export { GrpcFraudLabels } from './adapters/grpc-fraud-labels.js';
export { GrpcFraudRestrictions } from './adapters/grpc-fraud-restrictions.js';
export { appealCopiesOf, FraudAppealCopySync, lockActiveFor } from './application/fraud-appeal-copy-sync.js';
export type { FraudAppealCopy, FraudAppealCopySender } from './domain/ports.js';
export { appealNoticeOf, recordAppealNotices, undeliveredAppealNotices, undeliveredTargets, type AppealNoticeReceipt } from './domain/appeal-notice.js';
export { GrpcFraudAppealCopies } from './adapters/grpc-fraud-appeal-copies.js';
export { AuditFraudApproverIdentity, AdminFraudApproverDirectory } from './adapters/fraud-approvers.js';
export {
  LoggingFraudAlerts,
  LoggingFraudLabels,
  LoggingFraudNotifier,
  LoggingFraudOpsEvent,
  LoggingInvestigationAccess,
  UnavailableFraudForensicsRunner,
  UnavailableSnapshotVerifier,
} from './adapters/logging-ports.js';
export { LedgerInvestigationAccess } from './adapters/ledger-investigation-access.js';
export { rememberRequestSource, requestSource } from './application/request-source.js';
export { OpsFraudAlerts } from './adapters/ops-fraud-alerts.js';
export { snapshotFromForensics, clustersFromForensics } from './domain/investigation.js';
export {
  FRAUD_SUMMARY_MIN_CELL,
  FRAUD_SUMMARY_OTHER,
  fraudAppealAcceptance,
  fraudSummaryJsonLines,
  fraudSummaryRows,
  type FraudSummaryCase,
  type FraudSummaryReason,
  type FraudSummaryRow,
} from './domain/fraud-summary.js';
export { FRAUD_SUMMARY_LOOKBACK_MS, exportFraudSummaries, type FraudSummaryExportResult } from './application/export-fraud-summaries.js';
export { DrizzleFraudSummarySource } from './adapters/db/drizzle-fraud-summary-source.js';
export { FRAUD_SUMMARY_INTAKE_DIR, FileFraudSummaryIntake, S3FraudSummaryIntake, fraudSummaryIntakeFromEnv } from './adapters/fraud-summary-intake.js';
export {
  capacityEstimates,
  extrapolateCapacity,
  type CapacityEstimate,
  type CapacityId,
  type CapacityMeasurement,
} from './domain/capacity.js';
export {
  APPEAL_CANCEL_MARGIN_MS,
  APPEAL_DEFAULT_LEAD_MS,
  APPEAL_MIN_LEAD_MS,
  AUTO_RETRY_LIMIT,
  CANCEL_DEADLINE_BEFORE_SHOW_MS,
  LOCK_MAX_MS,
  addMembers,
  assertAppealDue,
  assertInvestigator,
  autoRetriesLeftOf,
  cancelDeadlineAtMs,
  classifyRunFailure,
  decideAppeals,
  defaultAppealDueAt,
  lockExpiryOf,
  removeMembers,
  rerunDecision,
  verifySnapshotDecision,
  problem,
  type FraudAppealResult,
  type FraudCaseEventRecord,
  type FraudCaseRecord,
  type FraudCaseStatus,
  type FraudClusterMemberRecord,
  type FraudClusterRecord,
  type FraudObjectionResult,
  type FraudReasonCategory,
  type FraudRunFailure,
  type FraudRunRecord,
  type FraudRunStatus,
  type FraudRunTrigger,
  type FraudScoreBand,
  type FraudSignal,
  type FraudSnapshotRecord,
} from './domain/investigation.js';
export type {
  FraudAlerts,
  FraudEventWindow,
  FraudEventWindows,
  FraudForensicsRunner,
  FraudSnapshotFreezer,
  FraudLabels,
  FraudNotifier,
  FraudOpsEventSink,
  InvestigationAccessLog,
  InvestigationStore,
  SnapshotVerifier,
  TransferLocks,
  FraudTicketDirectory,
  FraudCancellations,
  FraudIdentityHold,
  FraudRestrictionCopies,
  FraudRestrictionRows,
  FraudRestrictionState,
  FraudRestrictionOutbox,
  FraudAppealAccounts,
  RestrictionCopyTarget,
  RestrictionDispatchRow,
  RestrictionDispatchState,
  RestrictionDispatchSignals,
  RestrictionDispatchAlertSink,
  RestrictionExecutionSignals,
  RestrictionRowOfApproval,
  FraudBookingRestrictionView,
  FraudCaseNotifier,
  FraudApproverIdentity,
  FraudApproverDirectory,
  FraudAppealCopies,
  FraudApprovalRecord,
  FraudApprovalStore,
  FraudGraphNodeStore,
  IpRevealDecision,
  IpRevealLimiter,
  StoredGraphNodeRecord,
} from './domain/ports.js';
export { FraudActions, type FraudActionsDeps, type FraudActionActor } from './application/fraud-actions.js';
export { AbuseRestrictions, type AbuseRestrictionsDeps } from './application/abuse-restrictions.js';
export { BookingRestrictionsModule } from './booking-restrictions.module.js';
export type { ActiveRestrictionReader, ActiveRestrictionRow } from './domain/abuse-restriction.js';
export {
  ABUSE_APPEAL_DAYS,
  ABUSE_APPROVAL_BUSINESS_DAYS,
  ABUSE_RESTRICTION_DAYS,
  ABUSE_RESTRICTION_REASON_CODE,
  ALREADY_RESTRICTED_NOTE,
  bookingRestrictionApprovalId,
  type AbuseCasePort,
  type AbuseRestrictionRows,
  type BookingRestrictionApproval,
  type BookingRestrictionApprovalStore,
  type BookingRestrictionReason,
} from './domain/abuse-restriction.js';
export { MemoryBookingRestrictionApprovals } from './adapters/memory-booking-restriction-approvals.js';
export { DrizzleBookingRestrictionApprovals } from './adapters/db/drizzle-booking-restriction-approvals.js';
export { BareProblemError, bareProblem } from './application/bare-problem.js';
export {
  ACTION_APPROVAL_BUSINESS_DAYS,
  CANCEL_NOTICE_LEADS_MS,
  cancelDeadlineAlertsOf,
  OBJECTION_WINDOW_MS,
  RESTRICTION_MAX_MS,
  actionRequestDecision,
  approvalDecisionCheck,
  approvalExecutionGuard,
  approvalSummaryAllowed,
  clearanceCase,
  closeActionedCaseIfDue,
  decideObjections,
  objectionWindowEndMs,
  receiveObjection,
  type FraudAction,
  type FraudApprovalStatus,
  type FraudCancelTarget,
  type FraudTicketRef,
} from './domain/fraud-action.js';
export { MemoryFraudApprovalStore } from './adapters/memory-fraud-approval-store.js';
export { DrizzleFraudApprovalStore } from './adapters/db/drizzle-fraud-approval-store.js';
export { DrizzleFraudRestrictions } from './adapters/db/drizzle-fraud-restrictions.js';
export { eventRecordKeepMs, keepReducedFromEnv } from './application/case-schedule.js';
export { ruleTrialEnabledFromEnv } from './application/rule-trials.js';
export { RuleTrialWorker, startRuleTrialSweep } from './application/rule-trial-worker.js';
export { SourceExpiryNotice, startSourceExpiryNotice } from './application/source-expiry-notice.js';
export { DrizzleRuleTrialStore } from './adapters/db/drizzle-rule-trial-store.js';
export { MemoryRuleTrialStore } from './adapters/memory-rule-trial-store.js';
export { ClickHouseStepTimes } from './adapters/clickhouse-step-times.js';
export type { RuleTrialRunner, RuleTrialStore } from './domain/rule-trial-ports.js';
export type { RuleThresholds, RuleTrialRecord, TrialCandidate } from './domain/rule-trial.js';
export type { JourneyEvent, StepTimeSource } from './domain/step-times.js';
export { FraudRetention, fraudRetentionTasks } from './adapters/db/fraud-retention.js';
export { MemoryFraudRestrictions } from './adapters/memory-fraud-restrictions.js';
export { InvalidListCursorError, RESTRICTION_COPY_TARGETS } from './domain/ports.js';
// 겹친 제한의 계정 잠금 열쇠·효력 제한 고르기(ADR-0422 결정 7)
export { BOOKING_RESTRICTION_LOCK_NAMESPACE, bookingRestrictionLockKey, effectiveRestriction, type AccountRestrictionCopy } from './domain/ports.js';
export {
  BOOKING_RESTRICTION_DISPATCH_FAILED_ALERT,
  RESTRICTION_DISPATCH_BATCH,
  RESTRICTION_DISPATCH_CLAIM_MS,
  RESTRICTION_DISPATCH_FAIL_AFTER,
  RESTRICTION_DISPATCH_TICK_MS,
  RestrictionDispatch,
  grpcCodeOf,
  restrictionDispatchAlertKey,
  restrictionRetryWaitMs,
  type RestrictionDispatchDeps,
  type RestrictionDispatchTally,
} from './application/restriction-dispatch.js';
export { PromRestrictionDispatchSignals } from './adapters/prom-restriction-dispatch-signals.js';
export { startFraudActionSweep } from './application/fraud-action-sweep.js';
export { EvidenceBundles, ExternalPosts, startEvidenceSweep, type EvidenceBundlesDeps, type ExternalPostForm } from './application/fraud-evidence.js';
export {
  BULK_EXPORT_ROWS,
  COMPLAINT_STATEMENT,
  EVIDENCE_FORMAT,
  EVIDENCE_OBJECTION_MAX_MS,
  EVIDENCE_RETENTION_AFTER_HOLD_MS,
  EXPORT_DAILY_LIMIT,
  EXPORT_VOLUME_CHECK,
  authoritySelection,
  canonicalJson,
  complaintPacket,
  custodyRowHash,
  disposeAfterMs,
  holdChangeGuard,
  holdEndConfirmGuard,
  holdEndRequestGuard,
  manifestOf,
  maskCapture,
  maskRegionsValid,
  objectionCompensationOf,
  promoterCsv,
  sha256Hex,
  validateExternalPost,
  verifyCustodyChain,
  type CustodyRecord,
  type CustodyAction,
  type DataRequestScope,
  type EvidenceBundleRecord,
  type EvidenceBundleStatus,
  type EvidenceExportKind,
  type EvidenceExportRecord,
  type EvidenceFileRecord,
  type EvidenceHoldReason,
  type EvidenceRow,
  type ExternalPostRecord,
  type ExternalPostScanStatus,
  type ExternalPostSource,
  type MaskRegion,
} from './domain/fraud-evidence.js';
export { DrizzleFraudEvidenceStore } from './adapters/db/drizzle-fraud-evidence-store.js';
export { S3EvidenceObjectStore, S3EvidenceDisposer, S3ExternalPostCaptures } from './adapters/s3-evidence-store.js';
export {
  PendingMalwareScanner,
  UnavailableEvidenceDataRequests,
  UnavailableEvidenceInventory,
  UnavailableEvidenceSubmissionBuilder,
  UnavailableFraudCompensation,
  UnavailableFraudEventInfo,
  UnavailableFraudInquiries,
  UnavailableFraudSeats,
} from './adapters/unavailable-evidence.js';
export { CoreFraudEventInfo } from './adapters/core-fraud-event-info.js';
export { CsFraudCompensationCases, CsFraudInquiryReports } from './adapters/cs-fraud-cases.js';
export { ComplianceEvidenceRequests } from './adapters/compliance-evidence-requests.js';
export { EvidenceSubmissionCsv } from './adapters/evidence-submission-csv.js';
export { TicketFraudSeats } from './adapters/ticket-fraud-seats.js';
export { ClickHouseEvidenceInventory, EVIDENCE_ROW_LIMIT } from './adapters/clickhouse-evidence-inventory.js';
export { evidenceReaderFromEnv } from './adapters/graph-wiring.js';
export { claimedSeatLabels, MAX_CLAIMED_SEATS } from './domain/claimed-seats.js';
export type {
  EvidenceDataRequests,
  EvidenceInventory,
  EvidenceObjectStore,
  EvidenceSubmissionBuilder,
  ExternalPostCaptures,
  FraudCompensationCases,
  FraudEventInfo,
  FraudEvidenceStore,
  FraudInquiryReports,
  FraudSeatDirectory,
  MalwareScanner,
} from './domain/ports.js';
export { AppealResults, type AppealResultsDeps } from './application/appeal-results.js';
export { caseAppealsOf, type CaseAppeal } from './domain/case-appeals.js';
export { GrpcAppealRecords } from './adapters/grpc-appeal-records.js';
export type { AppealRecordsPort } from './domain/ports.js';
