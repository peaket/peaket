// CS 처리함 모듈의 공개 면(다른 컨텍스트·시작 파일·Kafka 소비자는 이 파일로만 가져온다).
export {
  detailFor,
  ACCEPTED_KINDS,
  WALKUP_COMPENSATION_CATEGORY,
  CS_CASE_KINDS,
  CS_CASE_STATUSES,
  COMMANDER_APPROVAL_FAILURE_CATEGORIES,
  INQUIRY_LINKED_KINDS,
  OPS_APPROVAL_FAILURE_CATEGORIES,
  SETTLEMENT_OPS_KINDS,
  isCommanderOnlyCase,
  isOpsSideCase,
  nextDueOf,
  type ApprovalFailureCases,
  type CaseRequested,
  type CsActor,
  type CsAssigneeDirectory,
  type CsCase,
  type CsCaseDetailReader,
  type CsCaseKind,
  type CsCaseSignals,
  type CsCaseStatus,
  type CsCaseStore,
} from './domain/cs-case.js';
export {
  WeekendHolidayCalendar,
  addBusinessDays,
  kstDateOf,
  loadBusinessCalendar,
  parseHolidayCalendar,
  subtractBusinessDays,
  weekendOnlyCalendar,
  type BusinessCalendar,
} from './domain/business-calendar.js';
export { isMerchReturnCase, MERCH_RETURN_CATEGORY, type MerchReturnFact, type MerchReturnsPort } from './domain/merch-return.js';
export { MerchReturnDecision } from './application/merch-return-decision.js';
export { GrpcMerchReturns } from './adapters/grpc-merch-returns.js';
export { deadlinesOf, dueSoonAtOf, dueStateOf, type CsDueState } from './domain/case-deadlines.js';
export { TICKET_ISSUE_REQUEUE, type TicketIssueRequeue, type TicketIssueRequeueResult } from './domain/ticket-reissue.js';
export { ReceiveCaseRequested, type CaseReceivedHook, type CaseRequestResult } from './application/receive-case-requested.js';
export { CsCases, type CsCaseView, type CsCaseUpdateBody } from './application/cs-cases.js';
export { CASE_REPLY_MAX, CaseReplies, graphemeLength, isInquiryCase, normalizeReplyBody, type CaseReplyAuditPayload } from './application/case-replies.js';
export { CS_CASE_DEADLINE_TICK_MS, CS_CASE_DUE_SOON_ALERT, CS_CASE_OVERDUE_ALERT, CsCaseDeadlineTick, csCaseAlertKey } from './application/cs-case-deadline-tick.js';
export { CsApprovalFailureCases } from './application/approval-failure-cases.js';
export {
  APPEAL_CONTENT_MISSING,
  CS_CASE_DISPATCH_FAILED_ALERT,
  CS_CASE_DISPATCH_TICK_MS,
  CsDispatchCallError,
  NOT_CONFIGURED,
  type AccountHolds,
  type AppealContent,
  type AppealLabels,
  type AppealOutcome,
  type CsAppealPorts,
  type CsAppealStore,
  type CsDispatchSignals,
  type DispatchCall,
  type DispatchState,
  type VerdictEvidence,
  type VerificationAppeals,
} from './domain/verification-appeal.js';
export { CsCaseDispatch, csCaseDispatchAlertKey } from './application/cs-case-dispatch.js';
export { DECIDE_VERIFICATION_APPEAL, VerificationAppealDecision } from './application/verification-appeal-decision.js';
export { VerificationAppealDetail } from './application/verification-appeal-detail.js';
export { GrpcAccountHolds, GrpcAppealLabels, GrpcVerdictEvidence, GrpcVerificationAppeals } from './adapters/grpc-appeal-ports.js';
export { HttpAppealResultNotices } from './adapters/http-appeal-result-notices.js';
export { GrpcSupportCases, type GrpcSupportCasesOptions } from './adapters/grpc-support-cases.js';
export {
  SupportCaseCallError,
  type InquiryRecordRowProblem,
  type InquiryReplyKind,
  type SupportCaseMessage,
  type SupportCaseReplyAnswer,
  type SupportCaseReplyPort,
  type SupportInquiryRecord,
  type SupportInquiryLifecyclePort,
  type SupportInquiryRecordPort,
} from './domain/support-case.js';
export { findAccountNumbers, maskAccountNumbers, type AccountMatch } from './domain/inquiry-masking.js';
export { InquiryHold, type InquiryHoldDeps } from './application/inquiry-hold.js';
export { InquiryRecordDetail, type InquiryRecordDetailDeps } from './application/inquiry-record-detail.js';
export { HttpTicketIssueRequeue } from './adapters/http-ticket-issue-requeue.js';
export type { StatementDispute, StatementDisputes } from './domain/statement-dispute.js';
export { HttpStatementDisputes } from './adapters/http-statement-disputes.js';
export { supportCaseWiringFromEnv } from './wiring.js';
export { PromCsDispatchSignals } from './adapters/prom-cs-dispatch-signals.js';
export type { AbuseConfirmations, AbuseHandoverStore, GateFlagReview, GateFlagReviews } from './domain/abuse-handover.js';
export type { OverrideReviewResult, OverrideReviews } from './domain/override-review.js';
export { AbuseHandover } from './application/abuse-handover.js';
export { GrpcGateFlagReviews } from './adapters/grpc-gate-flag-reviews.js';
export { MemoryCsCaseStore } from './adapters/memory-cs-case-store.js';
export { DrizzleCsCaseStore } from './adapters/db/drizzle-cs-case-store.js';
export { IdentityCsAssigneeDirectory } from './adapters/cs-assignee-directory.js';
export { PromCsCaseSignals } from './adapters/prom-cs-case-signals.js';
export { CasesModule, CsCaseDeadlineJob, CsCaseDispatchJob, csCaseKit, type CasesModuleOptions, type CsCaseKit, type CsCaseKitOptions } from './cases.module.js';
export { InquiryGroupsController } from './inbound/inquiry-groups.controller.js';
export { CaseRequestedBody, CasesController } from './inbound/cases.controller.js';
export { OpsCasesController } from './inbound/ops-cases.controller.js';
export type { AppealResultCode, AppealResultStore, AppealSource, AppealVerdict, UnreportedAppeal } from './domain/appeal-result.js';
