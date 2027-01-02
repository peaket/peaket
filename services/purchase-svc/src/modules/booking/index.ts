// booking 컨텍스트의 공개 면(다른 모듈·시작 파일은 이 파일로만 들어온다, BUILD_ORDER PRF-160·PRF-161·PRF-162·PRF-165·PRF-163·PRF-166·PRF-170·PRF-171·PRF-172).
import type { MaintenanceTask } from '@peaket/platform';
import { checkOrderHistory } from './adapters/db/drizzle-orders.js';
import { orderHistoryCheckTask as historyTaskOf, type OrderHistoryTaskDeps } from './application/order-history-check.js';

export { DrizzleOrderStore, checkOrderHistory, type DrizzleOrderStoreOptions } from './adapters/db/drizzle-orders.js';
export { DrizzleOrderHistory, type DrizzleOrderHistoryOptions } from './adapters/db/drizzle-order-history.js';
export { accountWithAbsorbed, DrizzleMergedAccounts, type DrizzleMergedAccountsOptions } from './adapters/db/drizzle-merged-accounts.js';
export { AccountMergedHandler, ACCOUNTS_MERGED_TOPIC, type AccountMergedEvent, type AccountMergedRecord } from './inbound/account-merged.handler.js';
export { LayoutOrderSeatLabels, type OrderSeatMapSource } from './adapters/layout-order-seat-labels.js';
export { GetOrder, type GetOrderCommand, type GetOrderDeps, type GetOrderResult } from './application/get-order.js';
export { ListOrders, type ListOrdersCommand, type ListOrdersDeps, type ListOrdersResult } from './application/list-orders.js';
export {
  ORDER_ID_PATTERN,
  decodeOrderHistoryCursor,
  encodeOrderHistoryCursor,
  HISTORY_ISSUE_DELAYED_MS,
  HISTORY_LIMIT_DEFAULT,
  HISTORY_LIMIT_MAX,
  historyIssueDelayed,
  historyVisible,
  orderHistoryDetailOf,
  orderHistoryPageOf,
  orderHistorySummaryOf,
  tiersOf,
  type OrderHistoryCancellationRow,
  type OrderHistoryCompensation,
  type OrderHistoryContext,
  type OrderHistoryDetail,
  type OrderHistoryItemRow,
  type OrderHistoryOrder,
  type OrderHistoryOrderDetail,
  type OrderHistoryPage,
  type OrderHistorySummary,
  type OrderHistorySummaryOptions,
} from './domain/order-history.js';
export { DrizzleOrderAccepts, type DrizzleOrderAcceptsOptions } from './adapters/db/drizzle-order-accepts.js';
export { DrizzleOrderExpiry, orderExpiryDatabaseOptions, type DrizzleOrderExpiryOptions } from './adapters/db/drizzle-order-expiry.js';
export { DrizzleSalePaying, type DrizzleSalePayingOptions } from './adapters/db/drizzle-sale-paying.js';
export { PromOrderExpirySignals } from './adapters/prom-order-expiry-signals.js';
export { OrderExpiry, type OrderExpiryDeps } from './application/order-expiry.js';
export { OrderExpirySweep, type OrderExpirySweepDeps, type OrderExpirySweepReport } from './application/order-expiry-sweep.js';
export { ORDER_EXPIRY_STALE_TASK, orderExpiryStaleTask, type OrderExpiryStaleReport, type OrderExpiryStaleTaskDeps } from './application/order-expiry-stale.js';
export {
  expiryDecision,
  ORDER_EXPIRY_ACTOR,
  ORDER_EXPIRY_ATTEMPT_TTL_MS,
  ORDER_EXPIRY_BATCH,
  ORDER_EXPIRY_CONCURRENCY,
  ORDER_EXPIRY_LOOKBACK_MS,
  ORDER_EXPIRY_QUEUE_LIMIT,
  ORDER_EXPIRY_STAGES,
  ORDER_EXPIRY_SWEEP_AGE_MS,
  ORDER_EXPIRY_SWEEP_INTERVAL_MS,
  ORDER_EXPIRY_TRIGGERS,
  type OrderExpiryDecision,
  type OrderExpiryNotYetReason,
  type OrderExpiryStage,
  type OrderExpiryTransition,
  type OrderExpiryTrigger,
  type OrderExpiryView,
} from './domain/order-expiry.js';
export { DrizzleOrderWrites, ORDER_HOLD_KEY, type DrizzleOrderWritesOptions } from './adapters/db/drizzle-order-writes.js';
export { DrizzleBookingNumbers } from './adapters/db/drizzle-booking-numbers.js';
export { DrizzleBookingNoticeReader } from './adapters/db/drizzle-booking-notice.js';
export { DrizzleBookedOrders } from './adapters/db/drizzle-booked-orders.js';
export { DrizzleOrderLookup } from './adapters/db/drizzle-order-lookup.js';
export { BOOKING_NOTICE_READER, NoticeViewController, NoticeViewTokenGuard } from './inbound/notice-view.controller.js';
export { ORDER_LOOKUP_CONFIGS, ORDER_LOOKUP_READER, OrderLookupController, OrderLookupTokenGuard } from './inbound/order-lookup.controller.js';
export { orderCancellation, orderCompensation, orderEvent, orderIdempotency, orderItem, orderSagaJob, paymentAttempt, purchaseOrder, ticketIssueJob, ticketVoidJob } from './adapters/db/schema.js';
export {
  DrizzlePaymentResults,
  PaymentResultRollback,
  type DrizzlePaymentResultsOptions,
  type PaymentResultSeatSales,
} from './adapters/db/drizzle-payment-results.js';
export {
  accountPhoneAnswerOf,
  GrpcAccountContacts,
  GrpcContactRefs,
  GrpcIdentityRecheck,
  IDENTITY_GRPC_ADDR_ENV,
  identityClientsFromEnv,
  missingContactRefs,
  RECHECK_RETRY_CODES,
  recheckFailureOf,
  unavailableIdentityRecheck,
  type GrpcIdentityOptions,
} from './adapters/grpc-identity.js';
export {
  InventoryOrderExpiry,
  InventoryOrderSeatPins,
  InventoryOrderSessions,
  InventoryPaymentResultSessions,
  InventorySeatSlots,
  SeatMapSagaConfigs,
  SeatMapSaleConfigs,
  InventoryOrderHoldExpiries,
  type OrderHoldExpirySource,
  type OrderExpirySource,
  type PaymentSessionSource,
  type PinResultShape,
  type PurchaseSessionSource,
  type SagaConfigSource,
  type SaleConfigSource,
  type SeatPinSource,
  type SeatRefShape,
  type SeatSlotSource,
} from './adapters/inventory-bridges.js';
export { DrizzleSaga, SagaRollback, sagaDatabaseOptions, type DrizzleSagaOptions, type SagaSeatSales } from './adapters/db/drizzle-saga.js';
export { DrizzleRebuildOrders } from './adapters/db/drizzle-rebuild-orders.js';
export { DrizzlePaymentStatus, paymentStatusWaitTableDatabaseOptions, type DrizzlePaymentStatusOptions } from './adapters/db/drizzle-payment-status.js';
export { GetPaymentStatus, type GetPaymentStatusCommand, type GetPaymentStatusDeps, type GetPaymentStatusResult } from './application/get-payment-status.js';
export { DrizzleOrderStarts, type DrizzleOrderStartsOptions } from './adapters/db/drizzle-order-starts.js';
export {
  checkoutAnswerOf,
  checkoutFailureOf,
  GrpcPaymentCheckouts,
  type GrpcPaymentCheckoutsOptions,
  PAYMENT_CHECKOUT_BREAKER,
  PAYMENT_CHECKOUT_BREAKER_OPTIONS,
  paymentCheckoutsFromEnv,
  prepareCheckoutRequestOf,
  PREPARE_CHECKOUT_CAP_MS,
  PREPARE_CHECKOUT_MAX_CONCURRENT,
  simulatorPaymentCheckouts,
} from './adapters/grpc-payment-checkout.js';
export {
  GrpcNewPaymentPauses,
  type GrpcNewPaymentPausesOptions,
  NEW_PAYMENT_PAUSE_CAP_MS,
  NEW_PAYMENT_PAUSE_MAX_EVENTS,
  newPaymentPausesFromEnv,
  newPaymentPausesOf,
  noNewPaymentPauses,
  PAYMENT_PAUSE_BREAKER,
  PAYMENT_PAUSE_BREAKER_MIN_CALLS,
  PAYMENT_PAUSE_BREAKER_OPTIONS,
} from './adapters/grpc-new-payment-pause.js';
export { BEHAVIOR_SIGNAL_RECORD, type BehaviorSignalProducer, discardBehaviorSignals, KafkaBehaviorSignals, TELEMETRY_BEHAVIOR_TOPIC } from './adapters/behavior-signals.js';
export {
  START_PAYMENT_OPERATION,
  StartPayment,
  type StartedPayment,
  type StartPaymentCommand,
  type StartPaymentDeps,
  type StartPaymentRejection,
  type StartPaymentResult,
} from './application/start-payment.js';
export {
  behaviorSignalKey,
  buildBehaviorSignal,
  DEFAULT_ORDER_NAME,
  PAYMENT_ATTEMPTS_MAX,
  pgOrderRefOf,
  PREPARE_CHECKOUT_DEADLINE_MS,
  PREPARE_CHECKOUT_MIN_REMAINING_MS,
  START_PAY_METHODS,
  type StartPayMethod,
} from './domain/payment-attempt.js';
export { PaymentAttemptBody, type PaymentAttemptResponse, paymentAttemptResponseOf, START_PAYMENT_PROBLEMS, StartPaymentParams, StartPaymentRequest, throwStartPaymentProblem } from './inbound/orders.controller.js';
export { PaymentStatusWaitTable, type PaymentStatusWaitTableDeps, type WaitTableTimer } from './application/payment-status-waiters.js';
export { depositInfoOf, GrpcPaymentDepositReader, type GrpcPaymentDepositReaderOptions, noPaymentDepositReader, PAYMENT_DEPOSIT_BREAKER, PAYMENT_DEPOSIT_CAP_MS, paymentDepositReaderFromEnv } from './adapters/grpc-payment-deposit.js';
export {
  decidePaymentStatus,
  ISSUE_DELAYED_AFTER_MS,
  isIssueDelayed,
  PAYMENT_STATUS_ANSWER_MARGIN_MS,
  PAYMENT_STATUS_BATCH_MAX,
  PAYMENT_STATUS_IMMEDIATE,
  PAYMENT_STATUS_MAX_DEADLINE_MS,
  PAYMENT_STATUS_POLL_INTERVAL_MS,
  PAYMENT_STATUS_SLOW_AFTER_MS,
  PAYMENT_STATUS_SLOW_POLL_INTERVAL_MS,
  PAYMENT_STATUS_VALUES,
  PAYMENT_STATUS_WAIT_MAX_MS,
  PAYMENT_STATUS_WAITERS_MAX,
  PAYMENT_STATUS_WAITING,
  paymentStatusWaitMs,
  paymentStatusWakes,
  type IssueJobView,
  PAYMENT_DEPOSIT_READ_TRANSIENT,
  type PaymentDepositRead,
  type PaymentStatusBody,
  type PaymentStatusDecision,
  type PaymentStatusProblem,
  type PaymentStatusValue,
  type PaymentStatusView,
  type PaymentStatusVirtualAccount,
} from './domain/payment-status.js';
export {
  acceptingPaymentConfirms,
  CONFIRM_CAP_MS,
  confirmOutcomeOf,
  GrpcPaymentConfirms,
  PAYMENT_GRPC_ADDR_ENV,
  paymentConfirmsFromEnv,
  type GrpcPaymentConfirmOptions,
} from './adapters/grpc-payment-confirm.js';
export { ORDER_SAGA_ACTOR, OrderSagaRunner, type OrderSagaDeps, type SagaRunResult, type SagaTimer } from './application/order-saga.js';
export { DrizzleTicketIssue, ticketIssueDatabaseOptions, type DrizzleTicketIssueOptions } from './adapters/db/drizzle-ticket-issue.js';
export { DrizzleTicketIssueRequeue } from './adapters/db/drizzle-ticket-issue-requeue.js';
export { DrizzleCompensation, type DrizzleCompensationOptions } from './adapters/db/drizzle-compensation.js';
export {
  CancelCompensation,
  CompensationLoop,
  COMPENSATION_LOOP_TICK_MS,
  CompensationRunner,
  EventCompensationQueue,
  FenceCompensation,
  StartCompensation,
  type CancelCompensationDeps,
  type CompensationLoopDeps,
  type CompensationRunnerDeps,
  type CompensationTickResult,
  type CompensationTimer,
  type FenceCompensationAnswer,
  type FenceCompensationDeps,
  type StartCompensationDeps,
  type StartCompensationInput,
} from './application/compensation.js';
export {
  COMPENSATION_CANCEL_DEADLINE_MS,
  COMPENSATION_CANDIDATE_BATCH,
  COMPENSATION_CLAIM_LIMIT,
  COMPENSATION_FAILED_CODES,
  COMPENSATION_FENCE_DEADLINE_MS,
  COMPENSATION_GAUGE_INTERVAL_MS,
  COMPENSATION_JITTER_RATIO,
  COMPENSATION_LEASE_MS,
  COMPENSATION_MAX_ATTEMPTS,
  COMPENSATION_OPEN_STATUSES,
  COMPENSATION_POLL_INTERVAL_MS,
  COMPENSATION_REASON,
  COMPENSATION_RETRY_BASE_MS,
  COMPENSATION_RETRY_CODES,
  COMPENSATION_RETRY_FACTOR,
  COMPENSATION_RETRY_MAX_MS,
  COMPENSATION_STATUSES,
  COMPENSATION_FAILURE_CASE_BATCH,
  COMPENSATION_FAILURE_CATEGORY,
  COMPENSATION_FAILURE_CS_CASE,
  compensationBackoffMs,
  compensationCancellationId,
  compensationFailureEventKey,
  compensationFailureKind,
  compensationGrpcCodeOf,
  compensationRetryDelayMs,
  noopCompensationLog,
  noopCompensationSignals,
  type CompensatedSeatReturns,
  type CompensatedSeats,
  type CompensationCompleteWriteResult,
  type CompensationFailureCase,
  type CompensationFailureNotice,
  type CompensationFailureSignals,
  type CompensationJobs,
  type CompensationLog,
  type CompensationPaymentAnswer,
  type CompensationSignals,
  type CompensationStatus,
  type OrderCompensation,
  type PaymentCancelAnswerName,
  type PaymentCompensator,
  type StartCompensationWriteResult,
  type TicketFencer,
  TicketFenceCallError,
} from './domain/compensation.js';
export { GrpcTicketFence, stubTicketFence, ticketFenceFromEnv, type GrpcTicketFenceOptions } from './adapters/grpc-ticket-fence.js';
export { GrpcPaymentCompensator, PAYMENT_COMPENSATION_DEPENDENCY, PAYMENT_COMPENSATION_GRPC_ADDR_ENV, paymentCompensatorFromEnv, stubPaymentCompensator, type GrpcPaymentCompensatorOptions } from './adapters/grpc-payment-cancel.js';
export { PromCompensationSignals } from './adapters/prom-compensation-signals.js';
export { LoggerCompensationLog } from './adapters/compensation-log.js';
export { DrizzleTicketVoid, type DrizzleTicketVoidOptions } from './adapters/db/drizzle-ticket-void.js';
export { PromTicketVoidSignals } from './adapters/prom-ticket-void-signals.js';
export { TicketVoidRunner, type TicketVoidDeps } from './application/ticket-void.js';
export { voidingTicketVoider } from './adapters/grpc-ticket-issue.js';
export type { PaymentReverseInput, TicketVoidCommand, TicketVoider, TicketVoidJob, TicketVoidJobs, TicketVoidLog, TicketVoidResult, TicketVoidSignals } from './domain/ports.js';
export {
  GrpcTicketIssuer,
  issuedTicketsOf,
  issuingTicketIssuer,
  TICKET_DEPENDENCY,
  TICKET_GRPC_ADDR_ENV,
  TICKET_ISSUE_CAP_MS,
  TICKET_STUB_ENVS,
  ticketIssueCodeOf,
  ticketIssuerFromEnv,
  type GrpcTicketIssuerOptions,
} from './adapters/grpc-ticket-issue.js';
export { PromTicketIssueSignals } from './adapters/prom-ticket-issue-signals.js';
export { HttpTicketNotIssuedNotice, TicketNotIssuedCaseRejected } from './adapters/http-ticket-not-issued-notice.js';
export { TicketIssueRunner, type TicketIssueDeps, type TicketIssueTickResult, type TicketIssueTimer } from './application/ticket-issue.js';
// 닫힌 주문 과금 CS 건(PRF-175, ADR-0400)
export { ChargedClosedOrderCases, type ChargedClosedOrderCasesDeps } from './application/charged-closed-order-cases.js';
export { ChargedClosedCaseRejected, HttpChargedClosedOrderNotice } from './adapters/http-charged-closed-order-notice.js';
export { caseEventField, eventOfOrder, type EventOfOrder } from './adapters/cs-case-event.js';
export { CompensationFailureCaseRejected, HttpCompensationFailureNotice } from './adapters/http-compensation-failure-notice.js';
export { DrizzleChargedClosedCases } from './adapters/db/drizzle-charged-closed-cases.js';
export {
  CHARGED_CLOSED_CASE_BATCH,
  CHARGED_CLOSED_CS_CASE,
  CHARGED_CLOSED_EVENT_TYPES,
  chargedClosedOrderEventKey,
  isChargedClosedEventType,
  type ChargedClosedCaseTarget,
  type ChargedClosedEventType,
} from './domain/charged-closed-order-case.js';
export { DrizzlePaymentPull, paymentPullDatabaseOptions, type DrizzlePaymentPullOptions } from './adapters/db/drizzle-payment-pull.js';
export {
  emptyPaymentResultReader,
  GrpcPaymentResultReader,
  orderPaymentStatesOf,
  PAYMENT_PULL_BREAKER,
  PAYMENT_PULL_CAP_MS,
  PAYMENT_PULL_STUB_ENVS,
  paymentPullCodeOf,
  paymentResultReaderFromEnv,
  type GrpcPaymentResultReaderOptions,
} from './adapters/grpc-payment-results.js';
export { PromPaymentPullSignals } from './adapters/prom-payment-pull-signals.js';
export { PromPaymentEventSkipSignals } from './adapters/prom-payment-result-skip-signals.js';
export { PaymentResultPuller, type PaymentPullTickResult, type PaymentPullTimer, type PaymentResultPullDeps } from './application/payment-result-pull.js';
export {
  isPaymentResultMissingLong,
  PAYMENT_LEDGER_STATUSES,
  PAYMENT_PULL_AFTER_DEPOSIT_MS,
  PAYMENT_PULL_AFTER_SENT_MS,
  PAYMENT_PULL_AFTER_UNKNOWN_MS,
  PAYMENT_PULL_BATCH,
  PAYMENT_PULL_CONCURRENCY,
  PAYMENT_PULL_DB_MAX,
  PAYMENT_PULL_DEADLINE_MS,
  PAYMENT_PULL_HELD_TOPIC,
  PAYMENT_PULL_INTERVAL_MS,
  PAYMENT_PULL_LONG_REPEAT_MS,
  PAYMENT_PULL_MISSING_AFTER_MS,
  PAYMENT_PULL_MISSING_LOG_WINDOW_MS,
  PAYMENT_PULL_OUTAGE_CODES,
  PAYMENT_PULL_OUTAGE_REPEAT_MS,
  PAYMENT_PULL_REPEAT_MS,
  PAYMENT_PULL_SLOW_REPEAT_MS,
  PAYMENT_PULL_TYPES,
  paymentStateToResultEvent,
  type OrderPaymentState,
  type PaymentLedgerStatus,
  type PaymentPullContext,
  type PaymentPullDecision,
  type PaymentPullFailureCode,
  type PaymentPullIgnoreReason,
  type PaymentPullRunStage,
} from './domain/payment-pull.js';
export {
  buildIssueDelayedEvent,
  GRPC_STATUS_NAMES,
  isFinalTicketIssueWriteError,
  ISSUED_TICKET_STATUSES,
  issueDelayedEventKey,
  issuedTicketsMatch,
  TICKET_ISSUE_ACTOR,
  TICKET_ISSUE_ATTEMPT_RESULTS,
  TICKET_ISSUE_CALL_DEADLINE_MS,
  TICKET_ISSUE_CASE_BATCH,
  TICKET_ISSUE_CLAIM_LIMIT,
  TICKET_ISSUE_CONCURRENCY,
  TICKET_ISSUE_CS_CASE,
  TICKET_ISSUE_DELAYED_AFTER_MS,
  TICKET_ISSUE_GAUGE_INTERVAL_MS,
  TICKET_ISSUE_JITTER_RATIO,
  TICKET_ISSUE_JOB_STATES,
  TICKET_ISSUE_LEASE_MIN_REMAINING_MS,
  TICKET_ISSUE_LEASE_MS,
  TICKET_ISSUE_OK_STATUSES,
  TICKET_ISSUE_POLL_INTERVAL_MS,
  TICKET_ISSUE_RETRY_BASE_MS,
  TICKET_ISSUE_RETRY_CODES,
  TICKET_ISSUE_RETRY_FACTOR,
  TICKET_ISSUE_RETRY_MAX_MS,
  TICKET_ISSUE_SIGNAL_BATCH,
  TICKET_ISSUE_STOP_CODES,
  ticketIssueBackoffMs,
  ticketIssueFailureKind,
  ticketIssueRetryDelayMs,
  ticketNotIssuedEventKey,
  TICKET_NOT_ISSUED_REASONS,
  type BuildIssueDelayedEventInput,
  type GrpcStatusName,
  type IssuedTicketRef,
  type IssuedTicketStatus,
  type TicketIssueAttemptResult,
  type TicketIssueFailureCode,
  type TicketIssueFailureKind,
  type TicketIssueJobState,
  type TicketIssueOutcome,
  type TicketIssueRunStage,
  type TicketNotIssuedReason,
} from './domain/ticket-issue.js';
export {
  ApplyPaymentResult,
  PAYMENT_RESULT_HELD_LOG_WINDOW_MS,
  PAYMENT_RESULT_STALE_RETRIES,
  PaymentResultConflict,
  PaymentResultHeld,
  type ApplyPaymentResultDeps,
  type ApplyPaymentResultOutcome,
} from './application/apply-payment-result.js';
export { paymentEventsReaderFromEnv } from './adapters/payment-events-reader.js';
export { PaymentResultHandler, TRADE_PAYMENTS_TOPIC, type PaymentResultRecord } from './inbound/payment-result.handler.js';
export {
  decidePaymentResult,
  PAYMENT_EVENT_TYPES,
  PAYMENT_FAILURE_CATEGORIES,
  PAYMENT_FAILURE_FALLBACK,
  PAYMENT_RESULT_ACTOR,
  PAYMENT_RESULT_ARRIVAL,
  PAYMENT_RESULT_CHARGE_TYPES,
  PAYMENT_RESULT_CLOSED_STATUSES,
  PAYMENT_RESULT_HOLD_LOG,
  PAYMENT_RESULT_NAMES,
  PAYMENT_RESULT_SESSION_DONE_STATUSES,
  PAYMENT_RESULT_TABLE,
  PAYMENT_RESULT_WRITES,
  TICKET_ISSUE_WINDOW_MS,
  approvalIssueDueAtMs,
  DEPOSIT_PENDING_GRACE_MS,
  depositPendingUntilMs,
  ticketIssueDueAtMs,
  type AppliedPaymentEventType,
  type PayMethodCategory,
  type PaymentEventType,
  type PaymentFailureCategory,
  type PaymentResultDecision,
  type PaymentResultEvent,
  type PaymentResultHoldKind,
  type PaymentResultHoldReason,
  type PaymentResultHoldSeverity,
  type PaymentResultName,
  type PaymentResultOrderView,
  type PaymentResultSkipReason,
  PAYMENT_EVENT_SKIP_REASONS,
  type PaymentEventSkipReason,
  type PaymentEventSkipSignals,
  type PaymentResultTransition,
  type PaymentResultWrite,
} from './domain/payment-result.js';
export {
  CONFIRM_CALL_DEADLINE_MS,
  CONFIRM_WINDOW_MS,
  confirmDeadlineAtMs,
  isPastConfirmDeadline,
  isSeatStoreGone,
  SAGA_CLAIM_LIMIT,
  SAGA_CONFIRM_PARK_MS,
  SAGA_FAILURE_REASONS,
  SAGA_GEN_RESTART_MAX,
  SAGA_LEASE_MIN_REMAINING_MS,
  SAGA_LEASE_MS,
  SAGA_POLL_INTERVAL_MS,
  SAGA_RETRY_BASE_MS,
  SAGA_RETRY_MAX_MS,
  SAGA_STATEMENT_TIMEOUT_MS,
  SAGA_STEPS,
  SEAT_KEYS_KEEP_AFTER_SALE_END_MS,
  sagaRetryDelayMs,
  sagaStepPassed,
  type SagaFailTransition,
  type SagaFailureReason,
  type SagaRetryReason,
  type SagaStep,
  type SagaStepOutcome,
} from './domain/saga.js';
export { avroOrderEventCodec, type AvroOrderEventCodec, jsonOrderEventCodec, ORDER_EVENT_RECORD, TRADE_ORDERS_TOPIC } from './adapters/order-events.js';
export { LoggerOrderLog, LoggerPaymentPullLog, LoggerPaymentResultLog, LoggerSagaLog, LoggerTicketIssueLog, LoggerTicketVoidLog } from './adapters/order-log.js';
export { PromOrderSignals } from './adapters/prom-order-signals.js';
export { bookingRestrictionKey, MemoryBookingRestrictions, RedisBookingRestrictions } from './adapters/redis-booking-restrictions.js';
export { bookingRestrictionHandlers, bookingRestrictionPackage, type BookingRestrictionPackage } from './inbound/booking-restriction.grpc.js';
// 탈퇴 참여자(payment §4.1 '탈퇴 참여자의 첫 구현'·'미사용 티켓', ADR-0284, BUILD_ORDER PRF-169·PRF-174)
export {
  ProcessAccountWithdrawal,
  WITHDRAWAL_CANCEL_DEADLINE_MS,
  WITHDRAWAL_CANCEL_LIMIT,
  WITHDRAWAL_CANCEL_MARGIN_MS,
  WITHDRAWAL_CANCEL_MIN_REMAINING_MS,
  WITHDRAWAL_PAYMENT_PENDING_STATUSES,
  WITHDRAWAL_STATEMENT_TIMEOUT_MS,
  WITHDRAWAL_TICKET_CANCEL_DEADLINE_MS,
  WITHDRAWAL_TICKET_CANCEL_LIMIT,
  WITHDRAWAL_TICKET_CANCEL_MARGIN_MS,
  WITHDRAWAL_TICKET_CANCEL_MIN_REMAINING_MS,
  withdrawalCancellationId,
  type ProcessAccountWithdrawalDeps,
  type ProcessAccountWithdrawalResult,
  type WithdrawalPendingReasonName,
} from './application/process-account-withdrawal.js';
export { QuoteAccountWithdrawal, type QuoteAccountWithdrawalDeps } from './application/quote-account-withdrawal.js';
export { DrizzleWithdrawalOrders } from './adapters/db/drizzle-withdrawal-orders.js';
export { DrizzleOrderBuyerRetention, orderBuyerRetentionTasks } from './adapters/db/drizzle-order-buyer-retention.js';
export {
  type AccountMergeReads,
  MERGE_BLOCKS_PER_REASON_MAX,
  MERGE_LEDGER_WINDOW_MS,
  MERGE_PAYMENT_PENDING_STATUSES,
  type MergeBlock,
  type MergeBlockReason,
  mergeBlocksOf,
  type MergeHeldHold,
  type MergePendingOrder,
  type MergeSessionCandidate,
  mergeSessionAlive,
  type MergeSessionReads,
  type MergeSessionState,
} from './domain/account-merge.js';
export { AccountMergeCheck, type AccountMergeCheckDeps, type AccountMergeCheckResult } from './application/account-merge-check.js';
export { accountMergeCheckHandlers, accountMergeCheckPackage, type AccountMergeCheckPackage, type AccountMergeCheckUseCases } from './inbound/account-merge-check.grpc.js';
export { GetDailyTicketCounts } from './application/ticket-stats.js';
export { DrizzleTicketStats } from './adapters/db/drizzle-ticket-stats.js';
export { DrizzleOrderTrail } from './adapters/db/drizzle-order-trail.js';
export { orderTrailHandlers, orderTrailPackage } from './inbound/order-trail.grpc.js';
export { DrizzleRetentionHolds, RETENTION_TARGET_KINDS } from './adapters/db/drizzle-retention-holds.js';
export { retentionHoldServiceDefinition } from './inbound/retention-hold.grpc.js';
export { ticketStatsHandlers, ticketStatsPackage, type TicketStatsPackage, type TicketStatsUseCases } from './inbound/ticket-stats.grpc.js';
export { isKstDate as isKstTicketStatsDate, kstDayRange, type DailyTicketCount, type TicketStatsReader } from './domain/ticket-stats.js';
export { MemoryAccountMergeReads } from './adapters/memory-account-merge-reads.js';
export { DrizzleAccountMergeReads, type DrizzleAccountMergeReadsOptions } from './adapters/db/drizzle-account-merge-reads.js';
export { PromWithdrawalParticipantSignals } from './adapters/prom-withdrawal-participant-signals.js';
export { WITHDRAWAL_PARTICIPANT_CALLER, withdrawalParticipantHandlers, withdrawalParticipantPackage, type WithdrawalParticipantHandlerOptions, type WithdrawalParticipantPackage } from './inbound/withdrawal-participant.grpc.js';
export {
  WithdrawalOrdersUnavailable,
  type UnusedTicketsQuote,
  type WithdrawalDepositCancellations,
  type WithdrawalDepositCancelOutcome,
  type WithdrawalOrder,
  type WithdrawalOrders,
  type WithdrawalParticipantLogger,
  type WithdrawalParticipantSignals,
  type WithdrawalTickets,
  type WithdrawalTicketsCancelResult,
} from './domain/ports.js';
export {
  ACCEPT_PAYMENT_OPERATION,
  AcceptPayment,
  ATTEMPT_ACCEPT_WINDOW_MS,
  SAGA_FIRST_STEP,
  type AcceptFunnel,
  type AcceptPaymentCommand,
  type AcceptPaymentDeps,
  type AcceptPaymentRejection,
  type AcceptPaymentResult,
} from './application/accept-payment.js';
export {
  CONTACT_REF_DEADLINE_MS,
  CREATE_ORDER_OPERATION,
  CreateOrder,
  IDENTITY_RECHECK_DEADLINE_MS,
  type CreateOrderBody,
  type CreateOrderCommand,
  type CreateOrderDeps,
  type CreateOrderRejection,
  type CreateOrderResult,
} from './application/create-order.js';
export { ORDER_HISTORY_TASK, type OrderHistoryTaskDeps } from './application/order-history-check.js';
export { BookingModule, CONSENT_VERSION_ENV, type BookingModuleDeps } from './booking.module.js';
export {
  BUYER_TEXT_MAX,
  ORDER_AMOUNT_MAX,
  buyerOf,
  consentVerdict,
  priceSeats,
  type OrderBuyer,
  type OrderBuyerInput,
  type OrderConsents,
  type OrderPricing,
} from './domain/order-request.js';
export { toE164 } from './domain/phone.js';
export {
  FALLBACK_REASONS,
  judgeRecheck,
  TICKET_BUY_SCOPE,
  type FallbackReason,
  type MisconfiguredReason,
  type RecheckAnswer,
  type RecheckFailure,
  type RecheckToken,
  type RecheckVerdict,
} from './domain/recheck.js';
export {
  ACCEPT_PROBLEMS,
  AcceptParams,
  CONSENT_VERSION_PATTERN,
  CreateOrderRequest,
  ORDER_PROBLEMS,
  OrderHeaders,
  OrderResponseBody,
  OrdersController,
  orderResponseOf,
  PaymentAcceptRequest,
  throwAcceptProblem,
  throwOrderProblem,
  type OrderProblemSpec,
  type OrderResponse,
} from './inbound/orders.controller.js';

/**
 * 매일 주문 상태·이력 검사 정비 일(application/order-history-check.ts). check를 주지 않으면 checkOrderHistory(purchase DB)로 검사한다.
 * 유스케이스 층은 어댑터를 가져오지 않으므로(architecture §3.1) 기본값은 모듈 공개 면인 여기서 채운다
 */
export function orderHistoryCheckTask(deps: OrderHistoryTaskDeps): MaintenanceTask {
  return historyTaskOf({ ...deps, check: deps.check ?? checkOrderHistory });
}
export { BOOKING_NO_MAX, BOOKING_NO_PATTERN, formatBookingNo, isBookingNo, kstDayOf } from './domain/booking-number.js';
export {
  ACTOR_PATTERN,
  buildOrderEvent,
  buildOrderNoticeEvent,
  type OrderNotice,
  FIRST_IN_STAGE_STATUSES,
  ORDER_HISTORY_BATCH,
  ORDER_STATUSES,
  ORDER_TRANSITIONS,
  noticeAllowedOf,
  orderEventKey,
  orderEventType,
  PAYMENT_RESULT_TRANSITIONS,
  transitionById,
  type BuildOrderEventInput,
  type CreatedExtras,
  type OrderEventMessage,
  type OrderEventType,
  type OrderItem,
  type OrderRow,
  type OrderStatus,
  type OrderTransition,
  type SeatAssignment,
  type TransitionId,
} from './domain/order.js';
export { OrderSeatStoreUnavailable, PaymentPullCallError, TicketIssueCallError } from './domain/ports.js';
export type {
  AcceptInput,
  AcceptLog,
  AcceptOrderView,
  AcceptOutcome,
  ActiveAttemptView,
  AttemptMismatchReason,
  BookingNoticeReader,
  BookingNoticeView,
  BookingNumberAllocation,
  BookingNumbers,
  BookingRestriction,
  BookingRestrictions,
  CommittedAcceptLookup,
  CommittedOrderLookup,
  ConfirmCallOptions,
  ConfirmCommand,
  ConfirmOutcome,
  ConfirmRefs,
  ConfirmRejectReason,
  ConfirmResultName,
  ConfirmRetryReason,
  ConfirmSent,
  AccountContacts,
  ContactRefs,
  HeldSeat,
  IdentityRecheck,
  IdentityRecheckQuery,
  LeaseGuard,
  NewOrder,
  OrderAcceptReads,
  OrderAcceptWrites,
  OrderCreateOutcome,
  OrderEventCodec,
  OrderExpiredAttempt,
  OrderExpiryHoldsExpired,
  OrderExpiryInput,
  OrderExpiryInventory,
  OrderExpiryLogger,
  OrderExpiryOrder,
  OrderExpiryOutcome,
  OrderExpiryRange,
  OrderExpirySessionEnded,
  OrderExpirySignals,
  MergedAccounts,
  MergedAccountWriter,
  OrderExpiryStore,
  OrderHistoryMismatch,
  OrderHistoryReads,
  OrderHistoryReport,
  OrderHoldCheck,
  OrderHoldQuery,
  OrderHolds,
  OrderLog,
  OrderLookupReader,
  OrderLookupView,
  OrderPinInput,
  OrderPinResult,
  OrderReleaseInput,
  OrderReleaseResult,
  OrderRequestOnce,
  OrderSeatLabels,
  OrderSeatPins,
  OrderSessions,
  OrderSessionView,
  OrderSignals,
  OrderView,
  OrderWrites,
  PaymentAcceptBody,
  PaymentApproveInput,
  PaymentConfirms,
  PaymentFailInput,
  PaymentMarkInput,
  PaymentPg,
  PaymentPullLog,
  PaymentPullSignals,
  PaymentPullTarget,
  PaymentPullTargets,
  PaymentRefs,
  PaymentResultLog,
  PaymentResultOrder,
  PaymentResultReader,
  PaymentResultReads,
  PaymentResultSessions,
  PaymentResultWriteBase,
  PaymentResultWriteOutcome,
  PaymentResultWrites,
  PaymentDepositReader,
  PriorityGrants,
  PriorityGrantView,
  PaymentStatusReads,
  PaymentStatusSignals,
  PaymentStatusWaiters,
  PaymentStatusWaitOptions,
  PaymentStatusWake,
  PaymentStatusWakeUp,
  RebuildOrderHold,
  RebuildOrderReads,
  RebuildPinnedOrderView,
  ReserveTx,
  ReserveTxInput,
  ReserveTxOutcome,
  SagaAttemptView,
  SagaEventConfig,
  SagaEventConfigs,
  SagaFailInput,
  SagaFailOutcome,
  SagaFailures,
  SagaJob,
  SagaJobs,
  SagaLog,
  SagaOrders,
  SagaOrderView,
  SagaSaleRelease,
  SagaSeat,
  SagaWake,
  SaleConfig,
  SaleConfigs,
  SeatSlotRead,
  SeatSlotReads,
  TicketIssueCommand,
  TicketIssueCompleteInput,
  TicketIssueCompleteOutcome,
  TicketIssueCsCaseOutbox,
  TicketIssueCsCaseSignals,
  ChargedClosedCaseNotice,
  ChargedClosedCaseOutbox,
  ChargedClosedCaseSignals,
  TicketIssueCsCases,
  TicketIssueGauges,
  TicketIssueJob,
  TicketIssueJobs,
  TicketIssueJobView,
  TicketIssueLog,
  TicketIssuer,
  TicketIssueRetryInput,
  TicketIssueSignals,
  TicketIssueStopInput,
  TicketNotIssuedCaseTarget,
  TransactionCallOptions,
  TransitionInput,
  TransitionResult,
  BehaviorSignalMessage,
  BehaviorSignalPublisher,
  BehaviorSummary,
  CheckoutOutcome,
  CheckoutValues,
  CommittedStartLookup,
  NewPaymentPause,
  NewPaymentPauseOutcome,
  NewPaymentPauses,
  OrderHoldExpiries,
  PaymentCheckouts,
  PgUnavailableReason,
  PrepareCheckoutQuery,
  PreparedCheckout,
  StartedAttemptView,
  StartInput,
  StartOrderView,
  StartOutcome,
  StartPaymentLog,
  StartPaymentMetricOutcome,
  StartPaymentReads,
  StartPaymentSignals,
  StartPaymentWrites,
} from './domain/ports.js';
