// notify Drizzle 스키마(docs/data.md webhook_endpoint·webhook_delivery, BUILD_ORDER BAT-610 서버 잔여).
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, customType, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import type { FraudNoticeState } from '../../domain/fraud-notices.js';
import type { PartnerNoticeInput } from '../../domain/partner-notice.js';

const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

export const webhookEndpoint = pgTable(
  'webhook_endpoint',
  {
    id: uuid('id').primaryKey(),
    promoterId: uuid('promoter_id').notNull(),
    url: text('url').notNull(),
    eventTypes: text('event_types').array().notNull(),
    status: text('status').notNull().default('ACTIVE'),
    disabledReason: text('disabled_reason'),
    /** 실제 서명 비밀. 목록·응답에는 원문을 싣지 않는다. 운영은 Secrets Manager 참조로 바꾼다 */
    secret: text('secret').notNull(),
    previousSecret: text('previous_secret'),
    secretIssuedAt: at('secret_issued_at').notNull(),
    previousSecretValidUntil: at('previous_secret_valid_until'),
    version: integer('version').notNull().default(1),
  },
  (t) => [
    check('webhook_endpoint_status_check', sql`${t.status} in ('ACTIVE', 'DISABLED')`),
    check('webhook_endpoint_disabled_reason_check', sql`${t.disabledReason} is null or ${t.disabledReason} in ('PARTNER', 'FAILING')`),
    index('webhook_endpoint_promoter_idx').on(t.promoterId, t.secretIssuedAt),
  ],
);

export const webhookDelivery = pgTable(
  'webhook_delivery',
  {
    id: uuid('id').primaryKey(),
    endpointId: uuid('endpoint_id').notNull().references(() => webhookEndpoint.id, { onDelete: 'cascade' }),
    webhookId: text('webhook_id').notNull(),
    eventType: text('event_type').notNull(),
    status: text('status').notNull().default('PENDING'),
    attemptCount: integer('attempt_count').notNull().default(0),
    lastHttpStatus: integer('last_http_status'),
    lastError: text('last_error'),
    nextAttemptAt: at('next_attempt_at'),
    /** 발송 워커 임대 만료(다른 복제가 이 시각 전에는 집지 않는다). docs/data.md §5 webhook_delivery */
    leaseUntil: at('lease_until'),
    createdAt: at('created_at').notNull(),
    finishedAt: at('finished_at'),
    /** thin 본문. 응답 본문은 저장하지 않는다 */
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    check('webhook_delivery_status_check', sql`${t.status} in ('PENDING', 'RETRYING', 'SUCCEEDED', 'DEAD')`),
    unique('webhook_delivery_endpoint_event_uq').on(t.endpointId, t.webhookId),
    index('webhook_delivery_endpoint_created_idx').on(t.endpointId, t.createdAt),
    index('webhook_delivery_finished_idx').on(t.finishedAt).where(sql`${t.finishedAt} is not null`),
    index('webhook_delivery_due_idx').on(t.nextAttemptAt).where(sql`${t.status} in ('PENDING', 'RETRYING')`),
  ],
);

// BAT-455 GAT-250 팬 알림 표(0045, docs/data.md §2 ⑥, notify §2.2).
export const notificationSubscription = pgTable(
  'notification_subscription',
  {
    id: uuid('id').primaryKey(),
    accountId: uuid('account_id').notNull(),
    eventId: uuid('event_id').notNull(),
    kind: text('kind').notNull(),
    nightPush: boolean('night_push').notNull().default(false),
    channels: text('channels').array().notNull(),
    sentCount: integer('sent_count').notNull().default(0),
    status: text('status').notNull().default('ACTIVE'),
    endReason: text('end_reason'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [
    check('notification_subscription_kind_check', sql`${t.kind} in ('OPEN', 'CANCELLATION')`),
    check('notification_subscription_status_check', sql`${t.status} in ('ACTIVE', 'ENDED')`),
    check('notification_subscription_end_reason_check', sql`${t.endReason} is null or ${t.endReason} in ('SENT_MAX', 'BOOKED', 'SALE_ENDED')`),
    check('notification_subscription_sent_count_check', sql`${t.sentCount} >= 0`),
    unique('notification_subscription_account_event_kind_uq').on(t.accountId, t.eventId, t.kind),
    index('notification_subscription_event_kind_id_idx').on(t.eventId, t.kind, t.id),
    index('notification_subscription_account_created_idx').on(t.accountId, t.createdAt),
  ],
);

export const pushSubscription = pgTable(
  'push_subscription',
  {
    id: uuid('id').primaryKey(),
    accountId: uuid('account_id').notNull(),
    endpoint: text('endpoint').notNull(),
    endpointHash: text('endpoint_hash').notNull(),
    service: text('service').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }),
    boundAt: timestamp('bound_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [
    check('push_subscription_service_check', sql`${t.service} in ('FCM', 'MOZILLA', 'APPLE', 'WNS')`),
    unique('push_subscription_endpoint_uq').on(t.endpoint),
    unique('push_subscription_endpoint_hash_uq').on(t.endpointHash),
    index('push_subscription_account_bound_idx').on(t.accountId, t.boundAt),
  ],
);

export const notificationDedup = pgTable('notification_dedup', {
  dedupKey: text('dedup_key').primaryKey(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
});

export const notificationJob = pgTable(
  'notification_job',
  {
    dedupKey: text('dedup_key')
      .primaryKey()
      .references(() => notificationDedup.dedupKey, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    targetId: text('target_id').notNull(),
    accountId: uuid('account_id').notNull(),
    channel: text('channel').notNull(),
    vars: jsonb('vars').$type<Record<string, string | number | boolean | null>>().notNull().default({}),
    templateVersion: text('template_version'),
    /** 다시 보내기 작업이면 원래 delivery_id(ADR-0389) */
    resendOf: uuid('resend_of'),
    resendNo: integer('resend_no').notNull().default(0),
    status: text('status').notNull().default('PENDING'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true, mode: 'date' }).notNull(),
    leaseUntil: timestamp('lease_until', { withTimezone: true, mode: 'date' }),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [
    check('notification_job_status_check', sql`${t.status} in ('PENDING', 'RETRYING', 'DEAD')`),
    check('notification_job_channel_check', sql`${t.channel} in ('EMAIL', 'WEB_PUSH', 'ALIMTALK', 'SMS')`),
    check('notification_job_attempts_check', sql`${t.attempts} >= 0`),
    check('notification_job_resend_no_check', sql`${t.resendNo} >= 0`),
    index('notification_job_due_idx').on(t.nextAttemptAt).where(sql`${t.status} in ('PENDING', 'RETRYING')`),
    index('notification_job_resend_of_idx').on(t.resendOf).where(sql`${t.resendOf} is not null`),
  ],
);

// F-06-10 알림함(0062, docs/data.md notification_inbox, ADR-0390). 논리 알림 하나에 행 하나이고,
// 주소·전화번호·본문·판매자 정보는 두지 않는다. 제목·본문은 읽을 때 만든다.
export const notificationInbox = pgTable(
  'notification_inbox',
  {
    id: uuid('id').primaryKey(),
    accountId: uuid('account_id').notNull(),
    logicalKey: text('logical_key').notNull(),
    kind: text('kind').notNull(),
    category: text('category').notNull(),
    targetRef: text('target_ref'),
    vars: jsonb('vars').$type<Record<string, string | number | boolean | null>>().notNull().default({}),
    templateVersion: text('template_version').notNull(),
    createdAt: at('created_at').notNull(),
    readAt: at('read_at'),
  },
  (t) => [
    check(
      'notification_inbox_category_check',
      sql`${t.category} in ('BOOKING', 'PAYMENT', 'CANCEL_REFUND', 'TRANSFER', 'ENTRY', 'SUPPORT', 'SECURITY', 'EVENT_ALERT', 'AD')`,
    ),
    unique('notification_inbox_account_logical_key_uq').on(t.accountId, t.logicalKey),
    index('notification_inbox_account_created_idx').on(t.accountId, t.createdAt.desc(), t.id),
    index('notification_inbox_account_unread_idx').on(t.accountId).where(sql`${t.readAt} is null`),
  ],
);

export const notificationDelivery = pgTable(
  'notification_delivery',
  {
    dedupKey: text('dedup_key').notNull(),
    /** CS 다시 보내기 API의 대상 ID(UUIDv7). 파티션 표라 유일 인덱스는 (delivery_id, sent_at)이다 */
    deliveryId: uuid('delivery_id'),
    sentAt: timestamp('sent_at', { withTimezone: true, mode: 'date' }).notNull(),
    kind: text('kind').notNull(),
    targetId: text('target_id').notNull(),
    accountId: uuid('account_id').notNull(),
    channel: text('channel').notNull(),
    /** 요청한 채널. 알림톡이 문자로 대체되면 channel=SMS, requested_channel=ALIMTALK */
    requestedChannel: text('requested_channel'),
    /** 다시 보내기로 만든 배송이면 원래 delivery_id */
    resendOf: uuid('resend_of'),
    resendNo: integer('resend_no').notNull().default(0),
    status: text('status').notNull(),
    providerMessageId: text('provider_message_id'),
    providerStatus: text('provider_status'),
    providerResultCode: text('provider_result_code'),
    providerEventId: text('provider_event_id'),
    providerUpdatedAt: timestamp('provider_updated_at', { withTimezone: true, mode: 'date' }),
    templateVersion: text('template_version'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.dedupKey, t.sentAt] }),
    check('notification_delivery_status_check', sql`${t.status} in ('PENDING', 'SENT', 'FAILED', 'DEAD', 'EXPIRED')`),
    check(
      'notification_delivery_provider_status_check',
      sql`${t.providerStatus} is null or ${t.providerStatus} in ('ACCEPTED', 'DELIVERED', 'BOUNCED', 'COMPLAINED', 'REJECTED', 'DELAYED', 'FAILED', 'UNKNOWN')`,
    ),
    check('notification_delivery_resend_no_check', sql`${t.resendNo} >= 0`),
    unique('notification_delivery_delivery_id_uq').on(t.deliveryId, t.sentAt),
    index('notification_delivery_provider_message_idx').on(t.providerMessageId).where(sql`${t.providerMessageId} is not null`),
    index('notification_delivery_resend_idx').on(t.resendOf, t.createdAt).where(sql`${t.resendOf} is not null`),
  ],
);

// F-06-9 제공자 결과 사건(ADR-0388). (provider, provider_event_id)가 유일이고 본문·주소·전화번호·본문 해시는 없다.
export const notificationProviderEvent = pgTable(
  'notification_provider_event',
  {
    provider: text('provider').notNull(),
    providerEventId: text('provider_event_id').notNull(),
    providerMessageId: text('provider_message_id'),
    eventType: text('event_type').notNull(),
    resultCode: text('result_code'),
    occurredAt: timestamp('occurred_at', { withTimezone: true, mode: 'date' }).notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true, mode: 'date' }).notNull(),
    appliedAt: timestamp('applied_at', { withTimezone: true, mode: 'date' }),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.providerEventId] }),
    check('notification_provider_event_provider_check', sql`${t.provider} in ('ses', 'solapi')`),
    index('notification_provider_event_message_idx').on(t.providerMessageId).where(sql`${t.providerMessageId} is not null`),
    index('notification_provider_event_received_idx').on(t.receivedAt),
  ],
);

// F-06-9 GAT-252-cs 알림 실패 CS 건 열기 대기열(0078, notify §4.10.1, ADR-0109의 임대 꼴).
// 배송 ID·까닭·제공자 결과 코드·시각·시도/임대/오류 분류만 있고 주소·전화번호·본문·주문 ID는 없다.
export const notificationCsCaseJob = pgTable(
  'notification_cs_case_job',
  {
    /** `notify-undelivered:{deliveryId}`. ops cs_case_request.event_key와 같은 값이라 표 전체에서 한 행이다 */
    eventKey: text('event_key').primaryKey(),
    /** 원래 배송 ID. 다시 보내기 배송이면 resend_of */
    deliveryId: uuid('delivery_id').notNull(),
    reason: text('reason').notNull(),
    provider: text('provider'),
    resultCode: text('result_code'),
    occurredAt: at('occurred_at').notNull(),
    status: text('status').notNull().default('PENDING'),
    /** 결과를 적은 횟수. 임대만 하고 죽으면 늘지 않는다 */
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: at('next_attempt_at').notNull(),
    leaseUntil: at('lease_until'),
    /** 분류만(응답 본문·주소·전화번호·주문 ID 없음), 64자 이하 */
    lastError: text('last_error'),
    createdAt: at('created_at').notNull(),
    updatedAt: at('updated_at').notNull(),
    completedAt: at('completed_at'),
  },
  (t) => [
    check('notification_cs_case_job_status_check', sql`${t.status} in ('PENDING', 'RETRYING', 'DONE', 'DEAD')`),
    check('notification_cs_case_job_reason_check', sql`${t.reason} in ('BOUNCED', 'COMPLAINED', 'DEAD', 'EXPIRED')`),
    check('notification_cs_case_job_provider_check', sql`${t.provider} is null or ${t.provider} in ('ses', 'solapi')`),
    check('notification_cs_case_job_attempts_check', sql`${t.attempts} >= 0`),
    check('notification_cs_case_job_event_key_check', sql`char_length(${t.eventKey}) between 1 and 200`),
    check('notification_cs_case_job_error_check', sql`${t.lastError} is null or char_length(${t.lastError}) <= 64`),
    index('notification_cs_case_job_due_idx').on(t.nextAttemptAt).where(sql`${t.status} in ('PENDING', 'RETRYING')`),
    index('notification_cs_case_job_delivery_idx').on(t.deliveryId),
  ],
);

// 부정 예매 소명 알림을 마지막으로 보낸 상태(0099, docs/data.md fraud_appeal_notice, ADR-0558). 이름·연락처·사유·조사관 글은 두지 않는다.
export const fraudAppealNotice = pgTable(
  'fraud_appeal_notice',
  {
    accountId: uuid('account_id').notNull(),
    caseId: uuid('case_id').notNull(),
    version: bigint('version', { mode: 'number' }).notNull(),
    party: text('party').$type<FraudNoticeState['party']>().notNull(),
    appealState: text('appeal_state').$type<FraudNoticeState['appealState']>().notNull(),
    objectionState: text('objection_state').$type<FraudNoticeState['objectionState']>().notNull(),
    notifiedCancelledCount: integer('notified_cancelled_count').notNull().default(0),
    notifiedExcludedCount: integer('notified_excluded_count').notNull().default(0),
    notifiedRestrictedUntil: at('notified_restricted_until'),
    notifiedGrantIds: jsonb('notified_grant_ids').$type<string[]>().notNull().default([]),
    notifiedLockActive: boolean('notified_lock_active').notNull().default(false),
    /** 소명 요청 알림을 적은 판. 전달 상태를 이 판의 이메일로 본다 */
    requestVersion: bigint('request_version', { mode: 'number' }),
    /** 본인이 소명 화면을 처음 연 때 */
    firstViewedAt: at('first_viewed_at'),
    purgeAfter: at('purge_after').notNull(),
    caseEnded: boolean('case_ended').notNull().default(false),
    updatedAt: at('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.caseId] }),
    check('fraud_appeal_notice_party_check', sql`${t.party} in ('PAYER', 'HOLDER')`),
    check('fraud_appeal_notice_appeal_state_check', sql`${t.appealState} in ('OPEN', 'SUBMITTED', 'ACCEPTED', 'REJECTED', 'EXPIRED')`),
    check('fraud_appeal_notice_objection_state_check', sql`${t.objectionState} in ('NONE', 'SUBMITTED', 'ACCEPTED', 'REJECTED')`),
    check('fraud_appeal_notice_count_check', sql`${t.notifiedCancelledCount} >= 0 and ${t.notifiedExcludedCount} >= 0`),
  ],
);

/** 로그인할 수 없게 된 사람에게 한 번 보낼 주소(0167, ADR-0681). 암호문만 두고 보낸 뒤 바로 지운다 */
export const notificationDirectAddress = pgTable(
  'notification_direct_address',
  {
    dedupKey: text('dedup_key').primaryKey(),
    sealedAddress: bytea('sealed_address').notNull(),
    expiresAt: at('expires_at').notNull(),
  },
  (t) => [check('notification_direct_address_dedup_key_check', sql`char_length(${t.dedupKey}) between 1 and 200`), index('notification_direct_address_expires_idx').on(t.expiresAt)],
);

// F-06-3-notice 파트너 알림 원장(0084, docs/data.md partner_notification, ADR-0468).
// 받는 주소·상호·금액·본문은 두지 않는다. 주소는 보내는 순간 promoter.email에서 읽는다.
export const partnerNotification = pgTable(
  'partner_notification',
  {
    dedupKey: text('dedup_key').primaryKey(),
    kind: text('kind').notNull(),
    promoterId: uuid('promoter_id').notNull(),
    vars: jsonb('vars').$type<PartnerNoticeInput['vars']>().notNull().default({ payoutDate: '' }),
    status: text('status').notNull().default('PENDING'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: at('next_attempt_at').notNull(),
    leaseUntil: at('lease_until'),
    expiresAt: at('expires_at').notNull(),
    lastError: text('last_error'),
    providerMessageId: text('provider_message_id'),
    createdAt: at('created_at').notNull(),
    finishedAt: at('finished_at'),
  },
  (t) => [
    check('partner_notification_status_check', sql`${t.status} in ('PENDING', 'RETRYING', 'SENT', 'DEAD', 'EXPIRED')`),
    check('partner_notification_kind_check', sql`${t.kind} in ('PAYOUT_POSTPONED', 'URGENT_NOTICE', 'PAYOUT_ACCOUNT_CHANGED', 'PAYOUT_FAILED', 'PAYOUT_HELD', 'MERCH_RETURN_REQUESTED', 'BOX_OFFICE_UNSETTLED')`),
    check('partner_notification_attempts_check', sql`${t.attempts} >= 0`),
    check('partner_notification_dedup_key_check', sql`char_length(${t.dedupKey}) between 1 and 200`),
    check('partner_notification_error_check', sql`${t.lastError} is null or char_length(${t.lastError}) <= 64`),
    check(
      'partner_notification_finished_check',
      sql`(${t.status} in ('PENDING', 'RETRYING') and ${t.finishedAt} is null) or (${t.status} in ('SENT', 'DEAD', 'EXPIRED') and ${t.finishedAt} is not null)`,
    ),
    index('partner_notification_due_idx').on(t.nextAttemptAt).where(sql`${t.status} in ('PENDING', 'RETRYING')`),
  ],
);

// 파트너 콘솔 알림함(0087, docs/data.md partner_inbox·partner_inbox_read, ADR-0509). 판매자마다 알림 한 줄이고 읽음은 사람마다 한 줄이다.
// 이메일·전화·계좌·금액·웹훅 주소·비밀은 두지 않는다.
export const partnerInbox = pgTable(
  'partner_inbox',
  {
    id: uuid('id').primaryKey(),
    promoterId: uuid('promoter_id').notNull(),
    /** 같은 일은 한 줄만 남기는 열쇠. 판매자 안에서 유일하다 */
    logicalKey: text('logical_key').notNull(),
    kind: text('kind').notNull(),
    vars: jsonb('vars').$type<Record<string, string | boolean>>().notNull().default({}),
    targetId: uuid('target_id'),
    createdAt: at('created_at').notNull(),
  },
  (t) => [
    unique('partner_inbox_promoter_logical_key_uq').on(t.promoterId, t.logicalKey),
    /** 읽음의 외래 키가 판매자까지 함께 가리키게 한다(남의 알림에 제 판매자로 읽음을 넣지 못한다) */
    unique('partner_inbox_id_promoter_uq').on(t.id, t.promoterId),
    check('partner_inbox_kind_check', sql`${t.kind} in ('SALE_REVIEW_APPROVED', 'SALE_REVIEW_REJECTED', 'SELLER_CHANGE_DECIDED', 'WEBHOOK_DELIVERY_FAILED', 'WEBHOOK_DISABLED', 'PAYOUT_POSTPONED', 'SETTLEMENT_NOTIFIED', 'PAYOUT_COMPLETED', 'EVENT_CANCELLATION_DECIDED', 'URGENT_NOTICE', 'PRODUCTION_IMAGE_TAKEN_DOWN', 'PRODUCTION_IMAGE_RESTORED', 'PAYOUT_ACCOUNT_CHANGED', 'PAYOUT_FAILED', 'PAYOUT_HELD', 'MERCH_RETURN_REQUESTED', 'BOX_OFFICE_UNSETTLED', 'EVENT_OPEN_DELAYED', 'EXTRA_OPEN_CANCELLED')`),
    check('partner_inbox_logical_key_check', sql`char_length(${t.logicalKey}) between 1 and 200`),
    index('partner_inbox_promoter_created_idx').on(t.promoterId, t.createdAt, t.id),
    index('partner_inbox_created_idx').on(t.createdAt),
  ],
);

export const partnerInboxRead = pgTable(
  'partner_inbox_read',
  {
    notificationId: uuid('notification_id').notNull(),
    accountId: uuid('account_id').notNull(),
    promoterId: uuid('promoter_id').notNull(),
    /** 처음 읽은 시각. 다시 읽어도 바뀌지 않는다 */
    readAt: at('read_at').notNull(),
  },
  (t) => [
    primaryKey({ name: 'partner_inbox_read_pk', columns: [t.notificationId, t.accountId] }),
    foreignKey({ name: 'partner_inbox_read_notification_fk', columns: [t.notificationId, t.promoterId], foreignColumns: [partnerInbox.id, partnerInbox.promoterId] }).onDelete('cascade'),
  ],
);
