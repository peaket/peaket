// F-06-9 CS 다시 보내기·알림 미도달 목록 모듈의 공개 면.
export {
  CS_CASE_RETRY_ROLES,
  DELIVERY_LIST_LIMIT_DEFAULT,
  DELIVERY_LIST_LIMIT_MAX,
  NOTIFICATION_CS_CASE_REQUEUED,
  NOTIFICATION_RESEND_REQUESTED,
  NotificationDeliveries,
  RESEND_REASON_MAX,
  normalizeResendReason,
  resendProblemOf,
  resendReasonOf,
  type NotificationActor,
  type NotificationCsCaseRequeueAuditPayload,
  type NotificationDeliveriesDeps,
  type NotificationResendAuditPayload,
} from './application/notification-deliveries.js';
export {
  NotificationCoreProblem,
  NOTIFICATION_CS_CASE_QUEUE_STATUSES,
  NOTIFICATION_DELIVERIES_CORE,
  NOTIFICATION_DELIVERY_STATUSES,
  RESENDABLE_STATUSES,
  type NotificationCoreCode,
  type NotificationCsCaseQueueStatus,
  type NotificationCsCaseRequeueResult,
  type NotificationDeliveryCore,
  type NotificationDeliveryItem,
  type NotificationDeliveryListInput,
  type NotificationDeliveryPage,
  type NotificationDeliveryStatus,
  type NotificationUndeliveredCases,
} from './domain/ports.js';
export { CsUndeliveredCases, NOTIFICATION_UNDELIVERED_DETAIL } from './adapters/cs-undelivered-cases.js';
export { HttpNotificationDeliveryCore, NOTIFICATION_CORE_TIMEOUT_MS } from './adapters/http-core-notification-deliveries.js';
export { NOTIFICATION_DELIVERIES_REAUTH, NotificationDeliveriesController } from './inbound/notification-deliveries.controller.js';
export { NotificationDeliveriesModule, notificationCoreFromEnv, type NotificationDeliveriesModuleOptions } from './notification-deliveries.module.js';
