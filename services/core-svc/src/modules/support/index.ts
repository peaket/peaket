export { appealResponse, fraudAppealViewResponse, newAppeal, normalizeAppealBody, normalizeFraudAppealView, validateAppealBody } from './domain/appeal.js';
export type { AppealKind, AppealRecord, AppealResult, AppealStatus, FraudAppealActionResult, FraudAppealState, FraudAppealViewRecord, FraudParty, FraudPriorityPurchase } from './domain/appeal.js';
export { retentionHoldServiceDefinition } from './inbound/retention-hold.grpc.js';
export { bookingRestrictionStatus, normalizeBookingRestrictionView } from './domain/booking-restriction.js';
export type { BookingRestrictionViewRecord, BookingRestrictionViewState } from './domain/booking-restriction.js';
export {
  addBusinessDays,
  caseRequestFor,
  INQUIRY_CATEGORIES,
  INQUIRY_STATUSES,
  closeInquiry,
  firstInquiryMessage,
  graphemeLength,
  hasNewAnswer,
  inquiryCaseKind,
  inquiryCreatedResponse,
  inquiryMessage,
  inquiryMessageResponse,
  inquiryNumber,
  inquiryNumberPrefix,
  inquiryProgressDueAtMs,
  inquiryPurgeable,
  inquiryPurgeAtMs,
  inquiryRetentionYears,
  inquiryResponse,
  inquiryResultDueAtMs,
  newInquiry,
  normalizeInquiryText,
  normalizeInquiryTitle,
  validateInquiryMessageBody,
  validateInquiryText,
} from './domain/inquiry.js';
export type { InquiryCaseKind, InquiryCaseRequest, InquiryCategory, InquiryListPage, InquiryListQuery, InquiryMessageAuthor, InquiryMessageKind, InquiryMessageRecord, InquiryRecord, InquiryRetentionHold, InquiryStatus, NewInquiry } from './domain/inquiry.js';
export { InquiryClosedError, InquiryRequestConflictError } from './domain/ports.js';
export type { AgentReplyInput, AgentReplyResult, AppealDecision, RestrictionNoticePort, AppealTargetResult, AppealTargets, BookingRestrictionViews, CaseRequestInput, CaseRequests, CloseInquiryInput, FraudAppealViews, FraudCaseAppealResult, FraudCaseAppeals, IdempotentLookup, IdempotentWrite, InquiryAppendInput, InquiryCreateInput, InquiryOrders, InquiryReplyNotice, InquiryReplyNotifier, InquiryStore, MerchInquiryOrders, ReclaimAppealViews, ReclaimNoticePort, SupportAppealStore } from './domain/ports.js';
export { CompositeInquiryOrders } from './application/composite-inquiry-orders.js';
export { DrizzleMerchInquiryOrders } from './adapters/db/drizzle-merch-inquiry-orders.js';
export { UnavailableMerchInquiryOrders } from './adapters/unavailable-ports.js';
export { applyBookingRestrictionView, SupportBookingRestrictions } from './application/booking-restrictions.js';
export { applyFraudAppealView, SupportAppeals } from './application/support-appeals.js';
export {
  InquiryAutoClose,
  INQUIRY_AUTO_CLOSE_AFTER_MS,
  INQUIRY_AUTO_CLOSE_BATCH,
  INQUIRY_AUTO_CLOSE_INTERVAL_MS,
  NoopInquiryAutoCloseSignals,
  type InquiryAutoCloseReport,
  type InquiryAutoCloseSignals,
} from './application/inquiry-auto-close.js';
export { INQUIRY_RETENTION_TASK, inquiryRetentionTask } from './application/inquiry-retention.js';
export { DrizzleInquiryRetentionStore, type RecordInquiryErasure } from './adapters/db/drizzle-inquiry-retention-store.js';
export { SupportCases, SupportCaseInvalidRequest, SupportCaseNotFound, type InquiryReplyKind, type SupportCaseInquiry, type SupportCaseReplyResult } from './application/support-cases.js';
export { AppealRecords, type AppealRecordsDeps } from './application/appeal-records.js';
export { appealRecordService, type AppealRecordGrpcOptions } from './inbound/appeal-records.grpc.js';
export { SupportReclaims, type SupportReclaimsDeps } from './application/reclaim-appeals.js';
export { reclaimAppealId, reclaimAppealRequestResponse, type ReclaimAppealViewRecord, type ReclaimOutcome } from './domain/reclaim-appeal.js';
export { MemoryReclaimAppealViews } from './adapters/memory-reclaim-appeal-views.js';
export { RedisReclaimAppealViews } from './adapters/redis-reclaim-appeal-views.js';
export { reclaimAppealService, type ReclaimAppealGrpcOptions } from './inbound/reclaim-appeals.grpc.js';
export { SupportInquiries } from './application/support-inquiries.js';
export { MemorySupportAppealStore } from './adapters/memory-support-appeal-store.js';
export { MemoryInquiryStore } from './adapters/memory-inquiry-store.js';
export { MemoryFraudAppealViews } from './adapters/memory-fraud-appeal-views.js';
export { MemoryBookingRestrictionViews } from './adapters/memory-booking-restriction-views.js';
export { bookingRestrictionViewKeyOf, RedisBookingRestrictionViews } from './adapters/redis-booking-restriction-views.js';
export { RedisFraudAppealViews } from './adapters/redis-fraud-appeal-views.js';
export { DrizzleSupportAppealStore } from './adapters/db/drizzle-support-appeal-store.js';
export { DrizzleInquiryStore } from './adapters/db/drizzle-inquiry-store.js';
export { CASES_REQUESTED_TOPIC, caseRequestOutbox } from './adapters/case-request-outbox.js';
export { bookingRestrictionViewHandlers } from './inbound/booking-restriction-views.grpc.js';
export { startSupportGrpc, supportViewServices } from './inbound/fraud-appeal-views.grpc.js';
export { supportCaseServiceDefinition, supportCaseServiceHandlers, type SupportCaseGrpcOptions } from './inbound/support-case.grpc.js';
export { HttpFraudCaseAppeals } from './adapters/http-fraud-case-appeals.js';
export { HttpAppealTargets } from './adapters/http-appeal-targets.js';
export { HttpCaseRequests } from './adapters/http-case-requests.js';
export { HttpInquiryOrders } from './adapters/http-inquiry-orders.js';
export { IntakeInquiryReplyNotifier } from './adapters/notify-inquiry-replies.js';
export { PromSupportInquirySignals } from './adapters/prom-support-inquiry-signals.js';
export { UnavailableAppealTargets, UnavailableCaseRequests, UnavailableFraudCaseAppeals, UnavailableInquiryOrders, UnavailableInquiryReplyNotifier } from './adapters/unavailable-ports.js';
export { SupportModule, type SupportWiring } from './support.module.js';
export { failure, type OpsOnlyOptions, opsOnlyHandler, stampOf, UUID } from './inbound/ops-only.grpc.js';
