export { appealResponse, fraudAppealViewResponse, newAppeal, normalizeAppealBody, normalizeFraudAppealView, validateAppealBody } from './domain/appeal.js';
export type { AppealKind, AppealRecord, AppealResult, AppealStatus, FraudAppealActionResult, FraudAppealState, FraudAppealViewRecord, FraudParty, FraudPriorityPurchase } from './domain/appeal.js';
export { retentionHoldHandlers, retentionHoldServiceDefinition } from './inbound/retention-hold.grpc.js';
export type { RetentionHoldReason, RetentionHolds, RetentionTarget, RetentionTargetKind, RetentionTargetState } from './domain/retention-hold.js';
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
export type { AgentReplyInput, AgentReplyResult, AppealTargetResult, AppealTargets, BookingRestrictionViews, CaseRequestInput, CaseRequests, CloseInquiryInput, FraudAppealViews, FraudCaseAppealResult, FraudCaseAppeals, IdempotentLookup, IdempotentWrite, InquiryAppendInput, InquiryCreateInput, InquiryOrders, InquiryReplyNotice, InquiryReplyNotifier, InquiryStore, MerchInquiryOrders, SupportAppealStore } from './domain/ports.js';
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
