// notify 컨텍스트의 공개 입구. 다른 모듈은 층 폴더를 직접 가져오지 않고 이 파일로만 가져온다(층 규칙).
// 여기서 내보내는 것은 웹훅 발송·팬 알림(예매 확정, 티켓 키, 거래·양도 안내)·알림함·템플릿 제출·
// 제공자 사건 수신·비용 가드다. 아래 묶음 주석은 기능 단위를 구분한다.
// 계약의 정본은 docs/api/asyncapi·openapi와 docs/api/proto다. 값을 여기에 옮겨 적지 않는다.
export { Webhooks } from './application/webhooks.js';
export { WebhookDispatcher, WEBHOOK_EVENT_TYPES, type EnqueueInput } from './application/dispatcher.js';
export { WebhookWorker } from './application/webhook-worker.js';
export { FakeNotificationTransport, NotificationSender, NotificationSenderProblem, type FanNoticeDelivery, type FanNoticeEvent, type FanNoticeType, type NotificationTransport } from './application/notification-sender.js';
export { MemoryWebhookStore } from './adapters/memory-webhook-store.js';
export { DrizzleWebhookStore } from './adapters/db/drizzle-webhook-store.js';
export { HttpsWebhookTransport } from './adapters/https-transport.js';
export { localWebhookReceiverFromEnv } from './adapters/local-webhook-receiver.js';
export { NotifyModule, NOTIFICATION_INBOX_STORE, NOTIFICATION_INTAKE_WRITER, PARTNER_NOTICE_STORE, WALLET_REMINDER_SOURCE, FAN_NOTIFY_OPTOUT_KEY, type FanNotifyWiring } from './notify.module.js';
export {
  checkWebhookUrl,
  endpointView,
  newWebhookSecret,
  retryDelayMs,
  shouldDisableEndpoint,
  webhookSignature,
  RETRY_DELAYS_MS,
  type WebhookDeliveryView,
  type WebhookEndpointView,
  type WebhookEventType,
} from './domain/webhook.js';
export type { WebhookTransport } from './domain/ports.js';

// BAT-455 GAT-250 팬 알림
export {
  FanNotifyProblem,
  isNightKst,
  isSubscriptionNotice,
  messageOf,
  needsDubiousRetry,
  notificationRetryDelayMs,
  optOutTokenFor,
  readOptOutToken,
  smsBodyOf,
  bookingSmsBodyOf,
  orderTemplateVariables,
  bookingAlimtalkDedupKey,
  alimtalkSmsFallbackDedupKey,
  domesticPhoneOf,
  isAlimtalkSmsFallbackJob,
  smsByteLength,
  smsChannelOf,
  smsFallbackDedupKey,
  isSmsFallbackJob,
  isSmsJobAllowed,
  SMS_ALLOWED_KINDS,
  SMS_MAX_CHARS,
  SMS_TARGET_BYTES,
  WEB_PUSH_PRIMARY_KINDS,
  subscriptionKeyOf,
  TICKET_KEY_NOTICE_KINDS,
  ticketKeyNoticeDedupKey,
  webPushTargetOf,
  type TicketKeyNoticeKind,
  checkPushEndpoint,
  checkPushKeys,
  NOTIFY_MAX_ATTEMPTS,
  NOTIFY_ROUND_INTERVAL_MS,
  NOTIFY_LEASE_BATCH,
  NOTIFY_ROUND_BUDGET_MS,
  NOTIFY_SEND_CONCURRENCY,
  CS_CASE_MAX_ATTEMPTS,
  csCaseRetryDelayMs,
  notifyCsCaseEventKey,
  SUBSCRIPTION_LIMIT,
  PUSH_SUBSCRIPTION_LIMIT,
  type DeliveryStatus,
  type FanNoticeKind,
  type JobStatus,
  type NotificationChannel,
  type NotificationDeliveryChannel,
  type ProviderStatus,
  type PushService,
  type SubscriptionEndReason,
  type SubscriptionKind,
  type SubscriptionStatus,
  type Vars,
} from './domain/fan-notify.js';
export type { NotificationSubscription, PushSubscriptionRecord, NotificationProviderEventRecord, NotifyCsCaseJob, NotifyCsCaseJobStatus } from './domain/fan-notify-records.js';
export type {
  BookingNoticeCatalog,
  BookingNoticeReader,
  BookingNoticeView,
  FanNotifyStore,
  NoticeCatalogView,
  NotifyHeldEvents,
  NotifySignals,
  SellerNoticeInfo,
  MailMessage,
  MailSendResult,
  MailTransport,
  NotificationEventDirectory,
  NotificationJob,
  NotificationDeliveryRecord,
  NotifyEvent,
  NotifyCsCaseInput,
  NotifyCsCaseQueueStats,
  NotifyCsCaseReason,
  NotifyCsCaseRequeueResult,
  NotifyCsCaseSink,
  PushLookup,
  PushSendInput,
  PushSendResult,
  PushTransport,
  Recipient,
  RecipientDirectory,
  SmsFailureKind,
  SmsMessage,
  SmsSendResult,
  SmsTransport,
  DirectAddresses,
  SubscriptionPage,
  SubscriptionStateView,
  VapidConfig,
} from './domain/fan-notify-ports.js';
export { MailTransportError, NotifyCsCaseUnavailable, SmsTransportError } from './domain/fan-notify-ports.js';
export { encryptWebPush, vapidAuthorization, pushTopic, pushTtlUrgency } from './domain/push-crypto.js';
export { FanSubscriptions, PushSubscriptions, SubscriptionOptOuts, MemoryRecipientDirectory } from './application/fan-notify.js';
export { FraudAppealNotices } from './application/fraud-appeal-notices.js';
export { AppealNotices, type AppealNoticesDeps } from './application/appeal-notices.js';
export { DrizzleFraudNoticeStore } from './adapters/db/drizzle-fraud-notice-store.js';
export { NotificationIntake, type AccountMergedInput, type BookingConfirmedEvent, type BookingIntakeResult, type InquiryReplyNoticeEvent, type LoginMethodChangedInput, type NoticeInput, type TicketKeyNoticeEvent, type TradeNoticeEvent, type TransferNoticeEvent, type TransferNoticeParty, type TransferNoticeType } from './application/notification-intake.js';
export { PaperExchangeNoticeHandler, type PaperExchangeRecord } from './inbound/paper-exchange-notice.handler.js';
export { NotifyEventHandler, type NotifyKafkaEvent } from './inbound/notify-events.handler.js';
export { mergeNoticeHandlers, mergeNoticeServiceDefinition } from './inbound/merge-notice.grpc.js';
export { InternalNotifyTicketController, TicketKeyNoticeBody, TicketKeyNoticeResponse } from './inbound/internal-notify-ticket.controller.js';
export { InternalNotifyTransferController, TransferNoticeBody, TransferNoticeResponse } from './inbound/internal-notify-transfer.controller.js';
export { FanNotificationWorker, type WorkerResult } from './application/fan-notification-worker.js';
export { WalletOpenReminderProducer, type WalletOpenReminderProducerDeps, type WalletOpenReminderRunResult } from './application/wallet-open-reminder.js';
export { BroadcastPlanner } from './application/broadcast-planner.js';
export { BroadcastJobGuard, BroadcastLoop, BroadcastSender } from './application/broadcast-sender.js';
export type { BroadcastEvents, BroadcastStore } from './domain/broadcast-ports.js';
export { DrizzleBroadcastEvents, DrizzleBroadcastStore } from './adapters/db/drizzle-broadcast-store.js';
export { MemoryBroadcastEvents, MemoryBroadcastStore } from './adapters/memory-broadcast-store.js';
export { WalletReminderGuard } from './application/wallet-reminder-guard.js';
export { GrpcWalletReminderSource, emptyWalletReminderSource } from './adapters/grpc-wallet-reminder-source.js';
export { walletReminderSlotAt, entryStartsAtOf } from './application/wallet-reminder-slots.js';
export type { WalletReminderCandidate, WalletReminderGuardReason, WalletReminderGuardResult, WalletReminderGuard as WalletReminderGuardPort, WalletReminderSlot, WalletReminderSource, WalletReminderStatus } from './domain/wallet-reminder.js';
export { WALLET_REMINDER_EVERY_MS, WALLET_REMINDER_GRACE_MS, WALLET_REMINDER_MAX_PAGES, WALLET_REMINDER_PAGE_LIMIT, WALLET_REMINDER_SLOTS, WALLET_REMINDER_WINDOW_MS } from './domain/wallet-reminder.js';
export { MemoryFanNotifyStore } from './adapters/memory-fan-notify-store.js';
export { DrizzleFanNotifyStore } from './adapters/db/drizzle-fan-notify-store.js';
export { MemoryNotificationEventDirectory } from './adapters/memory-event-directory.js';
export { FakeMailTransport, FakePushTransport, FakeSmsTransport } from './adapters/fake-transports.js';
export { DrizzleNotifyHeldEvents } from './adapters/db/drizzle-held-events.js';
export { HttpBookingNoticeReader } from './adapters/http-booking-notice.js';
export {
  HttpNotifyCsCaseSink,
  LogNotifyCsCaseSink,
  NOTIFY_CS_CASE_TIMEOUT_MS,
  notifyCsCaseSinkFromEnv,
  type NotifyCsCaseSinkOptions,
} from './adapters/http-notify-cs-cases.js';
export { CatalogBookingNoticeView } from './adapters/catalog-booking-notice.js';
export { BOOKING_CONFIRMED_TEMPLATE_VERSION, renderBookingConfirmed, resolveBookingLocale, type BookingLocale, type RenderedBookingEmail } from './templates/booking-confirmed/index.js';
export { FileMailTransport } from './adapters/file-mail-transport.js';
export { FilePushTransport } from './adapters/file-push-transport.js';
export { FileSmsTransport } from './adapters/file-sms-transport.js';
export { MemoryDirectAddresses } from './adapters/memory-direct-addresses.js';
export { GrpcOrderTransfers } from './adapters/grpc-order-transfers.js';
export { DrizzleDirectAddresses } from './adapters/db/drizzle-direct-addresses.js';
export { HttpsPushTransport } from './adapters/https-push-transport.js';
export { GrpcRecipientDirectory } from './adapters/grpc-recipient-directory.js';
export { ProviderEvents, ProviderEventsMetrics, NotifyWorkerMetrics, type ProviderEventsWiring, type ProviderEventSignals } from './application/provider-events.js';
export { ProviderEventsController } from './inbound/provider-events.controller.js';
export { NotifyWebhookController } from './inbound/notify-webhook.controller.js';
export { InternalNotifyResendController, InternalNotifyResendBody, InternalNotifyResendResponse } from './inbound/internal-notify-resend.controller.js';
export { NotificationResends, NotifyResendProblem, RESEND_LIMITS, type NotificationResendsDeps, type ResendInput } from './application/notification-resends.js';
export {
  DELIVERY_LIST_LIMIT_DEFAULT,
  DELIVERY_LIST_LIMIT_MAX,
  DELIVERY_LIST_STATUSES,
  NotificationCsCaseRequeueResponse,
  NotificationDeliveries,
  NotifyDeliveryListProblem,
  UNDELIVERED_STATUSES,
  decodeDeliveryCursor,
  deliveryListQueryOf,
  encodeDeliveryCursor,
  type NotificationCsCaseRequeueView,
  type NotificationDeliveryItemView,
  type NotificationDeliveryListQuery,
  type NotificationDeliveryPageView,
  type NotificationDeliveriesDeps,
} from './application/notification-deliveries.js';
export { InternalNotifyDeliveriesController } from './inbound/internal-notify-deliveries.controller.js';

// F-06-11 알림 템플릿 제공자 제출·상태 확인(SCR-073, ADR-0391 결정 5)
export {
  TEMPLATE_PROVIDER_STATUSES,
  SolapiTemplateTransportError,
  TemplateProviderUnavailableError,
  commentsTextOf,
  templateProviderStatusOf,
  type SolapiTemplateRecord,
  type SolapiTemplateTransport,
  type SubmitTemplateInput,
  type SubmitTemplateResult,
  type TemplateButtonInput,
  type TemplateProviderStatus,
  type TemplateStatusInput,
  type TemplateStatusResult,
} from './domain/template-submission.js';
export { NotificationTemplateSubmissions, TEMPLATE_IDEMPOTENCY_TTL_MS, type NotificationTemplateSubmissionsDeps } from './application/template-submissions.js';
export { SOLAPI_TEMPLATE_DEFAULT_BASE_URL, SolapiTemplateHttpTransport, FakeSolapiTemplateTransport, UnavailableSolapiTemplateTransport, type SolapiTemplateFetch, type SolapiTemplateResult, type SolapiTemplateTransportOptions } from './adapters/solapi-template-transport.js';
export { NOTIFICATION_TEMPLATE_GRPC_SERVICE, notificationTemplateHandlers, notificationTemplateServiceDefinition, type NotificationTemplateGrpcDeps } from './inbound/notification-template.grpc.js';
export { solapiTemplateConfigFromEnv, solapiTemplateTransportFromEnv, type SolapiTemplateConfig } from './adapters/config.js';

// F-06-10 알림함(SCR-072, ADR-0390)
export {
  decodeNotificationInboxCursor,
  encodeNotificationInboxCursor,
  isNotificationInboxCategory,
  isNotificationInboxLimit,
  NOTIFICATION_INBOX_CATEGORIES,
  NOTIFICATION_INBOX_CODE_TEMPLATE_VERSION,
  NOTIFICATION_INBOX_LIMIT_DEFAULT,
  NOTIFICATION_INBOX_LIMIT_MAX,
  notificationInboxCategoryOf,
  notificationInboxItemView,
  notificationInboxLogicalKey,
  notificationInboxLogicalKeyFromDedupKey,
  notificationInboxRecordForJob,
  parseNotificationInboxCategories,
  safeNotificationInboxUrl,
  type NotificationInboxCategory,
  type NotificationInboxCursor,
  type NotificationInboxItemView,
  type NotificationInboxListQuery,
  type NotificationInboxPageView,
  type NotificationInboxQueryProblem,
  type NotificationInboxRecord,
} from './domain/notification-inbox.js';
export type { NotificationInboxReader, NotificationInboxStore, NotificationInboxWriter, NotificationIntakeWriter } from './domain/notification-inbox-ports.js';
export { NotificationInbox, type NotificationInboxQuery } from './application/notification-inbox.js';
export { MemoryNotificationInboxStore } from './adapters/memory-notification-inbox-store.js';
export { DrizzleNotificationInboxStore } from './adapters/db/drizzle-notification-inbox-store.js';
export { MemoryNotificationIntakeWriter } from './adapters/memory-notification-intake-writer.js';
export { DrizzleNotificationIntakeWriter } from './adapters/db/drizzle-notification-intake-writer.js';
export { FanNotificationInboxController } from './inbound/fan-notification-inbox.controller.js';

export {
  PROVIDER_EVENTS_METRIC,
  PROVIDER_EVENTS_LABELS,
  PROVIDER_REJECTED_METRIC,
  PROVIDER_REJECTED_LABELS,
  ProviderWebhookError,
  isPermanentBounce,
  sesProviderEventOf,
  solapiActualChannelOf,
  solapiProviderEventsOf,
  solapiProviderStatusOf,
  type ProviderEventKind,
  type ProviderEvent,
  type ProviderResultEvent,
} from './domain/provider-webhook.js';
export {
  mailProviderConfigFromEnv,
  smsProviderConfigFromEnv,
  mailTransportFromEnv,
  smsTransportFromEnv,
  providerConfigSummary,
  providerAccountConfigFromEnv,
  redactProviderText,
  solapiTemplateRejectCodesFromEnv,
  vapidFromEnv,
} from './adapters/config.js';
export { SesMailTransport } from './adapters/ses-mail-transport.js';
export { SolapiSmsTransport } from './adapters/solapi-sms-transport.js';
export { solapiTemplateIdOf } from './domain/alimtalk-template.js';
export { AlimtalkTemplates } from './application/alimtalk-templates.js';
export { HttpTemplateLedger } from './adapters/http-template-ledger.js';
export { RefillingRateLimiter } from './adapters/rate-limit.js';
export { NOTIFY_DEFAULT_KRW_PER_USD, NOTIFY_SES_USD_PER_MESSAGE, notifyCostKrwOfCounts, notifyKstDayRange, notifyMonthKeyKst, notifyMonthRangeKst, notifyUnitCostKrw, notifyUtcDayRange, type NotifyCostChannel, type NotifyTimeRange } from './domain/notify-cost.js';
export { notifyProviderGaugeValues, notifyUsageWindow, type NotifyProviderAccount, type NotifyProviderGaugeValues, type NotifyUsageLedger, type NotifyUsageSnapshot, type NotifyUsageWindow } from './domain/notify-usage.js';
export { NotifyBudgetGuard, NOTIFY_BUDGET_REFRESH_MS, NOTIFY_BUDGET_SEND_REFRESH_MS, NOTIFY_BUDGET_STALE_MS, type NotifyBudgetGuardDeps } from './application/notify-budget-guard.js';
export { NotifyUsagePoller, NOTIFY_SOLAPI_BALANCE_FRESH_MS, NOTIFY_USAGE_POLL_MS, type NotifyUsagePollerDeps } from './application/notify-usage-poller.js';
export { DrizzleNotifyUsageLedger } from './adapters/db/drizzle-notify-usage.js';
export { PromNotifySignals, webhookDeadCounter, type PromNotifySignalsOptions } from './adapters/prom-notify-signals.js';

// 파트너 콘솔 알림함(notify §4.17, SCR-062, ADR-0509). 다른 컨텍스트는 자기 트랜잭션에서 insertPartnerInbox로 넣고, 커밋된 뒤 PartnerInboxSignals로 센다
export {
  PARTNER_INBOX_RETENTION_DAYS,
  eventOpenDelayedEntry, extraOpenCancelledEntry,
  saleReviewApprovedEntry,
  productionImageModeratedEntry,
  saleReviewRejectedEntry,
  sellerChangeDecidedEntry,
  type PartnerInboxEntry,
  type PartnerInboxKind,
  type PartnerInboxSignals,
} from './domain/partner-inbox.js';
export { insertPartnerInbox } from './adapters/db/partner-inbox-insert.js';
// 다른 서비스에서 정해진 일(정산 사건·회차 취소 판정)의 알림(ADR-0517)
export { type SettlementWebhook, WEBHOOK_MAX_AGE_MS, WebhookSources, type WebhookSourcesDeps } from './application/webhook-sources.js';
export { HttpOrderCancellations } from './adapters/http-order-cancellations.js';
export { PartnerInboxSources, PartnerInboxSubjectMismatch, type EventCancellationDecision, type SettlementNotice } from './application/partner-inbox-sources.js';
export { DrizzlePartnerInboxSubjects, DrizzlePartnerInboxWriter } from './adapters/db/drizzle-partner-inbox-sources.js';
export { SettlementNoticeHandler, SETTLEMENTS_TOPIC, type SettlementNoticeRecord } from './inbound/settlement-notice.handler.js';
export { MemoryPartnerInboxStore } from './adapters/memory-partner-inbox-store.js';
export { PromPartnerInboxSignals } from './adapters/prom-partner-inbox-signals.js';

// F-06-3-notice 파트너 알림: 지급 연기(notify §4.16, ADR-0468)
export {
  PARTNER_NOTICE_KEY_PREFIX,
  isPartnerNoticeIdFor,
  isPartnerPayoutDate,
  partnerNoticeExpiresAt,
  partnerNoticeKeyOf,
  partnerPostponedMessage,
  type PartnerNotice,
  type PartnerNoticeBacklog,
  type PartnerNoticeInput,
  type PartnerNoticeKind,
  type PartnerNoticeResult,
  type PartnerNoticeStatus,
  type PartnerNoticeStore,
} from './domain/partner-notice.js';
export { PartnerNotices, PartnerNoticeProblem, type PartnerNoticeEvent } from './application/partner-notices.js';
export { PartnerNotificationWorker, type PartnerNotificationWorkerDeps } from './application/partner-notification-worker.js';
export { MemoryPartnerNoticeStore } from './adapters/memory-partner-notice-store.js';
export { DrizzlePartnerNoticeStore } from './adapters/db/drizzle-partner-notice-store.js';
export { PromPartnerNoticeSignals } from './adapters/prom-partner-notice-signals.js';
export { InternalNotifyPartnerController, PartnerNoticeEventBody, PartnerNoticeEventResponse } from './inbound/internal-notify-partner.controller.js';
export { withdrawalNoticeHandlers, withdrawalNoticeServiceDefinition } from './inbound/withdrawal-notice.grpc.js';
export { turnAlertHandlers, turnAlertServiceDefinition } from './inbound/turn-alert.grpc.js';
export { isPublicAddress } from './domain/public-address.js';
