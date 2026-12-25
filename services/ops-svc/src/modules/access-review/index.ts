// 접속기록 점검 바운디드 컨텍스트의 공개 면(다른 컨텍스트·시작 파일·작업은 이 파일로만 가져온다, architecture §3.1).
export { AccessReviewModule, type AccessReviewModuleDeps } from './access-review.module.js';
export { AccessFindingEvidenceQuery, AccessReviewProblem } from './application/access-finding-evidence.js';
export {
  ACCESS_FINDING_RULE_NAMES,
  BULK_DOWNLOAD_THRESHOLD,
  EVIDENCE_ACCESS_IDS_MAX,
  REPEAT_DOWNLOAD_COUNT,
  REPEAT_DOWNLOAD_WINDOW_MS,
  detectDownloadFindings,
  detectInvestigationFindings,
  detectPolicyFindings,
  evidenceOf,
  pickReviewer,
  stableFilterKey,
  type AccessFindingRuleName,
  type DetectedFinding,
  type DetectedRule,
  type EvidenceSummary,
  type PolicyRule,
} from './domain/detect.js';
export { isWithinSchedule, maskedNetwork, normalizeIp, parseAllowedNetworks, parseWorkSchedule, scheduleFor, type AllowedNetworks, type ScheduleWindow, type WorkSchedule } from './domain/policy.js';
export type {
  AccessFindingEvidence,
  AccessFindingEvidenceStore,
  AccessReviewRun,
  AccessReviewRunReason,
  AccessReviewRunResult,
  AccessReviewRunStore,
  AccessReviewRunner,
  AccessReviewSignalSnapshot,
  AccessReviewSignalSource,
  AccessReviewerDirectory,
} from './domain/ports.js';
export { accessReviewPolicyFromEnv, accessReviewRunnerFromEnv, unconfiguredRules, type AccessReviewPolicy } from './config.js';
export { DrizzleAccessReviewStore } from './adapters/drizzle-access-review-store.js';
export { IdentityAccessReviewers } from './adapters/identity-access-reviewers.js';
export { MemoryAccessReviewStore } from './adapters/memory-access-review-store.js';
export { PromAccessReviewSignals } from './adapters/prom-access-review-signals.js';
