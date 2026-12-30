// BAT-455 팬 알림 저장·전송 포트: 신청·푸시 구독·발송 원장·받는 사람 조회·이메일·웹 푸시.
import type { RefundFeeBand } from '@peaket/validation/refund-fee';
import type { DeliveryStatus, NotificationChannel, NotifyCsCaseReason, ProviderStatus, SubscriptionChannel } from './fan-notify.js';
import type { NotificationSubscription, PushSubscriptionRecord, NotificationJob, NotificationDeliveryRecord, NotificationProviderEventRecord, NotifyCsCaseJob, NotifyCsCaseJobStatus } from './fan-notify-records.js';
import type { NotifyProviderGaugeValues } from './notify-usage.js';
import type { BroadcastSignals } from './broadcast-ports.js';

export * from './fan-notify-records.js';
export type { NotifyProviderAccount, NotifyProviderGaugeValues, NotifyUsageLedger, NotifyUsageSnapshot, NotifyUsageWindow } from './notify-usage.js';

export interface SubscriptionStateView {
  eventId: string;
  open: boolean;
  cancellation: boolean;
  nightPush: boolean;
  channels: SubscriptionChannel[];
  cancellationStatus: 'ACTIVE' | 'ENDED' | null;
  endReason: 'SENT_MAX' | 'BOOKED' | 'SALE_ENDED' | null;
  sentCount: number;
}

export interface SubscriptionPage {
  items: SubscriptionStateView[];
  nextCursor: string | null;
}

export interface EnqueueResult {
  created: boolean;
}

/**
 * CS 처리함의 알림 미도달 건 목록(d5 §7.6, notify §4.10.1). 원장은 `sentAt` 내림차순·`deliveryId` 내림차순이다.
 * `after`는 마지막으로 준 행(그 행 다음부터). `deliveryId`가 없는 옛 행은 다시 보낼 수 없어 넣지 않는다.
 */
export interface DeliveryListQuery {
  readonly statuses?: readonly DeliveryStatus[];
  /** 참이면 접수 뒤 잔액 부족으로 나가지 않은 배송(isBalanceRejected)도 함께 준다 */
  readonly includeBalanceRejected?: boolean;
  readonly after?: { readonly sentAtMs: number; readonly deliveryId: string } | undefined;
  readonly limit: number;
}

/** CS 건 다시 열기(대기열 DEAD 행 되돌림)의 결과(F-06-9-queue, notify §4.10.1) */
export type NotifyCsCaseRequeueResult = 'REQUEUED' | 'ALREADY_PENDING' | 'ALREADY_DONE' | 'NOT_FOUND';

/** CS 건 열기 대기열 지표의 원천(notify §11 'CS 건 열기 대기열 지표') */
export interface NotifyCsCaseQueueStats {
  /** PENDING·RETRYING 행 수 */
  readonly open: number;
  /** 그 가운데 가장 오래된 행의 created_at. 처리 중 행이 없으면 null */
  readonly oldestOpenCreatedAt: Date | null;
}

export interface FanNotifyStore {
  // 신청
  findSubscription(accountId: string, eventId: string, kind: 'OPEN' | 'CANCELLATION'): Promise<NotificationSubscription | undefined>;
  findSubscriptionById(id: string): Promise<NotificationSubscription | undefined>;
  listSubscriptions(accountId: string, eventIds: readonly string[] | undefined, cursor: string | null, limit: number): Promise<NotificationSubscription[]>;
  countActiveSubscriptions(accountId: string): Promise<number>;
  insertSubscription(record: NotificationSubscription): Promise<void>;
  saveSubscription(record: NotificationSubscription): Promise<void>;
  deleteSubscription(accountId: string, eventId: string, kind: 'OPEN' | 'CANCELLATION'): Promise<boolean>;
  deleteSubscriptionById(id: string): Promise<boolean>;
  mergeSubscriptions(primaryAccountId: string, absorbedAccountId: string, now: Date): Promise<{ moved: number; deduped: number }>;
  /** 흡수 계정의 알림함을 대표 계정으로 옮긴다. 같은 알림이 있으면 대표 계정 것만 두고, 하나라도 읽었으면 읽음이다(notify §4.11) */
  mergeInbox(primaryAccountId: string, absorbedAccountId: string): Promise<{ moved: number; deduped: number }>;

  // 웹 푸시 구독
  listPushSubscriptions(accountId: string): Promise<PushSubscriptionRecord[]>;
  findPushSubscriptionByEndpoint(endpoint: string): Promise<PushSubscriptionRecord | undefined>;
  insertPushSubscription(record: PushSubscriptionRecord, limit: number): Promise<string[]>;
  savePushSubscription(record: PushSubscriptionRecord): Promise<void>;
  trimPushSubscriptions(accountId: string, limit: number): Promise<string[]>;
  deletePushSubscription(accountId: string, subscriptionKey: string): Promise<boolean>;
  deletePushSubscriptionById(id: string): Promise<void>;
  mergePushSubscriptions(primaryAccountId: string, absorbedAccountId: string, now: Date): Promise<{ moved: number; deduped: number }>;

  // 발송 원장
  enqueue(record: NotificationJob, now: Date): Promise<EnqueueResult>;
  findJob(dedupKey: string): Promise<NotificationJob | undefined>;
  leaseDueJobs(now: Date, limit: number, leaseMs: number): Promise<NotificationJob[]>;
  saveJob(record: NotificationJob): Promise<void>;
  deleteJob(dedupKey: string): Promise<void>;
  insertDelivery(record: NotificationDeliveryRecord): Promise<void>;
  findDelivery(dedupKey: string): Promise<NotificationDeliveryRecord | undefined>;
  /** CS 다시 보내기 대상(delivery_id). 파티션 표라 같은 UUID가 둘일 확률은 무시한다 */
  findDeliveryById(deliveryId: string): Promise<NotificationDeliveryRecord | undefined>;
  /** 제공자 웹훅의 메시지 ID로 마지막 배송을 찾는다 */
  findDeliveryByProviderMessageId(providerMessageId: string): Promise<NotificationDeliveryRecord | undefined>;
  listDeliveries(accountId: string, limit: number): Promise<NotificationDeliveryRecord[]>;
  /** CS 처리함 알림 미도달 건 목록(공개 API가 아니라 ops-svc 내부 호출만). delivery_id가 있는 행만 준다 */
  listDeliveriesForOps(q: DeliveryListQuery): Promise<NotificationDeliveryRecord[]>;
  purgeDedupBefore(cutoff: Date): Promise<number>;

  // 알림 실패 CS 건 열기 대기열(notification_cs_case_job, F-06-9 GAT-252-cs, notify §4.10.1)
  /**
   * 발송 원장 기록·발송 작업 삭제·CS 건 대기열 행 넣기를 한 트랜잭션으로 끝낸다.
   * csCase가 없으면 지금의 insertDelivery+deleteJob과 같다. 대기열 행이 이미 있으면 그 행은 바꾸지 않는다.
   */
  finishJob(record: { job: NotificationJob; delivery: NotificationDeliveryRecord; csCase?: NotifyCsCaseJob }): Promise<void>;
  /** due(PENDING·RETRYING, next_attempt_at <= now, 임대 없음/만료)를 짧은 트랜잭션에서 집어 임대를 건다 */
  leaseDueCsCases(now: Date, limit: number, leaseMs: number): Promise<NotifyCsCaseJob[]>;
  /** 임대를 쥔 PENDING·RETRYING 행만 고친다. DONE·DEAD를 되돌리지 않는다 */
  saveCsCase(record: NotifyCsCaseJob): Promise<void>;
  /**
   * 배송 ID 묶음의 대기열 상태를 한 질의로 읽는다(N+1 없음, notification_cs_case_job_delivery_idx). 행이 있는 배송만 담는다.
   * 알림 미도달 목록 한 쪽(최대 100줄)이 부른다(F-06-9-queue, notify §4.10.1 'CS 건 열기 대기열의 보이기·다시 열기')
   */
  csCaseQueueStates(deliveryIds: readonly string[]): Promise<ReadonlyMap<string, NotifyCsCaseJobStatus>>;
  /**
   * DEAD 행만 PENDING·시도 0·다음 시각 now로 되돌리고 임대·오류·완료 칸을 비운다(조건부 갱신 하나, 동시에 눌러도 한 번).
   * 이미 처리 중이면 바꾸지 않고 ALREADY_PENDING, DONE이면 ALREADY_DONE, 행이 없으면 NOT_FOUND다
   */
  requeueCsCase(deliveryId: string, now: Date): Promise<NotifyCsCaseRequeueResult>;
  /** 처리 중(PENDING·RETRYING) 행 수와 그 가운데 가장 오래된 행의 만든 때. 지표 폴러가 30초마다 읽는다 */
  csCaseQueueStats(now: Date): Promise<NotifyCsCaseQueueStats>;

  // 제공자 사건(notification_provider_event, ADR-0388). 본문·주소·전화번호는 넣지 않는다
  insertProviderEvent(record: NotificationProviderEventRecord): Promise<boolean>;
  markProviderEventApplied(provider: 'ses' | 'solapi', providerEventId: string, appliedAt: Date): Promise<void>;
  /** 더 새로운 사건일 때만 원장의 provider_* 칸을 바꾼다. 바꿨으면 true */
  applyProviderResult(o: { dedupKey: string; sentAt: Date; providerStatus: ProviderStatus; providerResultCode: string | null; providerEventId: string; occurredAt: Date }): Promise<boolean>;
  /**
   * 결과 보고가 알림톡이 문자로 대체됐다고 알리면 그 배송의 channel을 실제 채널(SMS·LMS)로 고친다(notify §4.9.3).
   * requested_channel은 ALIMTALK 그대로다. channel·requested_channel이 둘 다 ALIMTALK인 행만 바꾸고 되돌리지 않는다.
   * 이 호출이 바꿨을 때만 true(대체·차액을 한 번만 센다)
   */
  applySmsFallbackChannel(o: { dedupKey: string; sentAt: Date; channel: 'SMS' | 'LMS' }): Promise<boolean>;

  // CS 다시 보내기 상한(notify §4.10.1)
  countResendsForDelivery(deliveryId: string): Promise<number>;
  countResendsForOrderSince(orderId: string, since: Date): Promise<number>;
  hasPendingResendForDelivery(deliveryId: string): Promise<boolean>;
}

export interface Recipient {
  accountId: string;
  status: 'ACTIVE' | 'WITHDRAWAL_PENDING' | 'MERGED' | 'DELETED' | 'NOT_FOUND';
  verified: boolean;
  locale: string;
  email?: string | null;
  phone?: string | null;
  /** 지금 판의 광고성 정보 수신 동의가 살아 있는가. 값이 없으면 동의가 없는 것으로 본다 */
  adConsent?: boolean;
}

/** 광고 알림의 로그인 없는 수신 거부를 계정의 동의에 반영한다(identity.proto AdConsentService) */
export interface AdConsentDirectory {
  withdraw(accountId: string): Promise<void>;
}

export interface RecipientDirectory {
  getMany(accountIds: readonly string[], includeEmail: boolean, includePhone?: boolean): Promise<Recipient[]>;
}

/** 신청 받는 때를 가르는 회차 정보(공개 판매 승인·오픈 시각·공연 시작). 카탈로그 경계의 작은 포트다 */
export interface NotifyEvent {
  eventId: string;
  productionId: string;
  openAt: Date;
  startsAt: Date;
  /** 입장 시작 시각. 없으면 `startsAt`을 입장 시작으로 본다(ADR-0438 결정 2) */
  entryOpensAt: Date | null;
  /** 회차 상태. 연기·취소는 발송 직전 재확인이 본다 */
  status: 'SCHEDULED' | 'CANCELLED' | 'POSTPONED';
  saleReview: string;
  saleApprovedAt: Date | null;
}

export interface NotificationEventDirectory {
  find(eventId: string): Promise<NotifyEvent | undefined>;
  /** `[from, until)` 안에 시작하는 회차. 월렛 안내 생산자가 28시간 창으로 본다(ADR-0438 결정 1·6) */
  listStartingBetween(from: Date, until: Date): Promise<NotifyEvent[]>;
}

/** 예매 확정 알림의 notice-view(notify §4.9.1). phoneE164는 내부 응답에만 있고 작업·기록·로그에 쓰지 않는다 */
export interface BookingNoticeView {
  bookingNo: string | null;
  status: string;
  noticeAllowed: boolean;
  phoneE164: string | null;
  eventId: string;
  tierIds: readonly string[];
  /** CS 다시 보내기의 vars 재조립용. purchase notice-view가 아직 주지 않으면 알림함 vars로 대신한다 */
  amount?: number;
  items?: readonly { tierId: string; count: number }[];
  /** 이 주문에 적용되는 판매자의 취소 공제율 구간. 앞 판의 구매 서버는 주지 않는다(기본 공제표로 안내한다) */
  refundFees?: readonly RefundFeeBand[];
}

export interface BookingNoticeReader {
  /** 원격 읽기 실패는 던진다(쓰임새가 재시도·보류) */
  get(orderId: string): Promise<BookingNoticeView | undefined>;
  /**
   * 알림톡·문자에만 쓰는 번호 조회(§4.8 E14). 이 조회가 느리거나 실패해도 이메일·웹 푸시는 그대로 간다.
   * 없으면 `get`의 phoneE164를 쓴다.
   */
  getPhone?(orderId: string): Promise<string | null>;
}

export interface SellerNoticeInfo {
  legalName: string;
  representative: string;
  address: string;
  phone: string;
  email: string;
  businessRegNo: string;
  mailOrderReportNo?: string;
  /** 통신판매업 신고 면제 근거(신고번호가 없을 때 법정 고지에 쓴다) */
  exemptionBasis?: string;
}

export interface BookingNoticeCatalog {
  productionName: string;
  venueName: string;
  eventStartsAt: string;
  tierNames: Readonly<Record<string, string>>;
  /** 판매자 상호. seller가 비어도(법정 고지 값이 모자라도) 있다 */
  sellerName?: string;
  seller: SellerNoticeInfo | null;
}

/** 예매 확정 알림의 catalog 읽기(보낼 때 판매자·등급 이름). 없으면 작업을 만들지 않고 재시도한다 */
export interface NoticeCatalogView {
  getBookingNotice(eventId: string, tierIds: readonly string[]): Promise<BookingNoticeCatalog | undefined>;
}

/** 회차 취소·연기에 걸린 주문의 양도 상황(ticket.proto GetOrderTransfers, ADR-0680) */
export interface OrderTransfers {
  /** 표를 양도받아 가진 사람(결제자는 없다) */
  readonly holderAccountIds: readonly string[];
  /** 수락 전에 거둔 양도 요청 수 */
  readonly withdrawnOffers: number;
}

export interface OrderTransferReader {
  /** 읽지 못하면 던진다(사건을 다시 받는다) */
  read(q: { readonly orderId: string; readonly seatIds: readonly string[]; readonly change: 'CANCELLED' | 'POSTPONED' }): Promise<OrderTransfers>;
}

/** 반복 실패 사건을 적는 held_event(ADR-0142). 같은 eventKey는 한 줄이다 */
export interface NotifyHeldEvents {
  /** 있으면 이미 보류한 사건인지 본다(없으면 intake가 이 실행 안에서만 기억한다) */
  find?(eventKey: string): Promise<boolean>;
  hold(e: { eventKey: string; kind: string; payload: Record<string, unknown>; attempts: number; partition?: number; kafkaOffset?: number }, now: Date): Promise<void>;
}

/** 알림톡·문자를 보내지 않고 건너뛴 까닭. no_provider는 문자 대행이 꺼져 있는 것이다 */
export type TextSkipReason = 'no_phone' | 'foreign' | 'budget' | 'not_allowed' | 'no_provider';

export interface NotifySignals extends Partial<BroadcastSignals> {
  dueBacklog(kind: string, count: number): void;
  deliveryLatency(kind: string, channel: string, seconds: number): void;
  templateMissing(locale: string): void;
  emailSent(): void;
  emailFailed(): void;
  /** DEAD 1건 이상이면 SEV3 */
  dead(kind: string): void;
  /** 5분 [가정] 목표를 넘긴 발송(99% 경보의 원천) */
  latencyOverTarget(kind: string, channel: string, seconds: number): void;
  suppressed(
    reason:
      | 'not_confirmed'
      | 'not_allowed'
      | 'night'
      | 'channel'
      // 대량 발송이 만든 낱건을 보내려는데 그 사이 매진·취소·중지·일정 변경(ADR-0557)
      | 'event-changed'
      | 'quiet_ad'
      // 입금 기한 알림을 보내려는데 그사이 입금했거나 취소된 주문(ADR-0680)
      | 'deposit_settled'
      | 'no_ad_consent'
      | 'unsubscribed'
      | 'expired'
      // 월렛 안내 발송 직전 재확인(ADR-0438 결정 9)
      | 'wallet-event-changed'
      | 'wallet-event-cancelled'
      | 'wallet-ticket-changed'
      | 'wallet-key-registered',
  ): void;
  /** 21:00~08:00 KST에 실제로 나간 광고 수. 늘 0이어야 한다(notify §11) */
  adSentQuietHours?(): void;
  tierNameMissing(): void;
  bookingNoInvalid(): void;
  /** 알림톡·문자를 건너뛴 수. 이메일·웹 푸시는 그대로 간다 */
  textSkipped?(reason: TextSkipReason): void;
  /** 알림톡 응답(provider, result). 결과 코드는 라벨에 넣지 않는다 */
  alimtalkResponse?(result: 'accepted' | 'fallback' | 'rejected' | 'retry'): void;
  /** 알림톡이 같은 요청에서 문자로 대체된 수 */
  smsFallback?(): void;
  /** 활성 알림톡 판(템플릿 ID)이 없어 문자·이메일·웹 푸시로 대체한 수(reason: no_active) */
  templateFallback?(reason: 'no_active'): void;
  /** 관제 장부와 서버 설정의 템플릿 번호가 다르다. different는 다른 번호, stopped는 장부에서 멈췄는데 설정에 남은 번호다 */
  templateMappingMismatch?(label: { readonly kind: string; readonly locale: string; readonly reason: 'different' | 'stopped' }): void;
  /** 발송 성공의 비용(원). 라벨에 계정·주문·번호를 넣지 않는다 */
  cost?(provider: 'ses' | 'solapi', channel: 'EMAIL' | 'ALIMTALK' | 'SMS' | 'LMS'): void;
  /** 결과 보고로 알림톡이 문자로 확정된 차액(원)만 센다(예: ALIMTALK→LMS 32원) */
  costFallback?(from: 'ALIMTALK', to: 'SMS' | 'LMS'): void;
  /** 원장 기준 월 예산 비율(1이면 100%). undefined면 시계열을 지운다(0을 만들지 않는다) */
  budgetRatio?(value: number | undefined): void;
  /** 제공자 계정 상태·원장에서 만든 게이지. 값이 없는 지표는 시계열을 지운다 */
  providerUsage?(values: NotifyProviderGaugeValues): void;
  /** Solapi 템플릿 반려·허용 IP 거절. 분류기가 아는 것만 센다 */
  solapiReject?(kind: 'template' | 'ip' | 'balance'): void;
  /** 월 예산이 바닥나 SMS 대체를 멈춰야 하는가. 예매 확인서 이메일은 계속 간다 */
  budgetExhausted?(): boolean;
  /** CS 다시 보내기 결과(created·duplicate·rejected) */
  resend?(result: 'created' | 'duplicate' | 'rejected' | 'rate_limited'): void;
  /** CS 건 열기 대기열 게이지 둘. undefined(읽기 실패)면 두 시계열을 지운다(0을 만들지 않는다, notify §11) */
  csCaseQueue?(stats: { open: number; oldestOpenSeconds: number | null } | undefined): void;
  /** 발송 워커가 대기열 행을 DEAD로 바꾼 수. 8번째 실패는 max_attempts, 4xx·accepted:false는 rejected */
  csCaseDead?(reason: 'max_attempts' | 'rejected'): void;
}

export interface MailMessage {
  to: string;
  subject: string;
  body: string;
  /** HTML 대체 본문(SES text+html multipart, ADR-0388). 없으면 text/plain만 보낸다 */
  html?: string;
  headers: Record<string, string>;
  messageKey: string;
}

export interface MailSendResult {
  providerMessageId?: string;
}

/**
 * T4 시험용 수신 허용 목록. 설정되면 이 목록 밖 주소로는 실제 전송기가 보내지 않는다.
 * 전화번호는 숫자만 남긴 국내 표기, 메일은 소문자로 견준다.
 */
export interface TestRecipientAllowlist {
  readonly phones: ReadonlySet<string>;
  readonly emails: ReadonlySet<string>;
}

export interface MailTransport {
  send(input: MailMessage): Promise<MailSendResult>;
}

export type MailFailureKind = 'RETRYABLE' | 'PERMANENT' | 'UNKNOWN';

export class MailTransportError extends Error {
  constructor(
    readonly kind: MailFailureKind,
    message: string,
    readonly status?: number,
    /** 대행사 Retry-After(ms). 워커가 max(정본 간격, 이 값)으로 다음 시도를 잡는다 */
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'MailTransportError';
  }
}

/**
 * 우리 쪽 대행사 초당 한도(전송기의 토큰 버킷)에 막혀 대행사를 부르지 않은 메일 거절(notify §4.1 '부하를 받는 워커 바퀴').
 * 분류는 지금처럼 RETRYABLE·429라 전송기 계약은 그대로다. 워커는 이 표시로 시도로 세지 않고 잠깐 미룬다(isLocalRateLimited).
 */
export class MailLocalRateLimited extends MailTransportError {
  constructor() {
    super('RETRYABLE', 'rate-limited', 429);
    this.name = 'MailLocalRateLimited';
  }
}

export interface PushSendInput {
  endpoint: string;
  headers: Record<string, string>;
  body: Buffer;
  /** 시험·관측용: 구독 해시와 서비스. 주소는 싣지 않는다 */
  subscriptionKey: string;
  service: string;
}

export interface PushSendResult {
  status: number;
  /** 429의 Retry-After(ms). 워커가 이 시간보다 먼저 다시 보내지 않는다 */
  retryAfterMs?: number;
}

export interface PushTransport {
  send(input: PushSendInput): Promise<PushSendResult>;
}

export interface VapidConfig {
  /** PEM PKCS8 또는 JWK JSON 문자열 */
  privateKey: string;
  /** base64url 65바이트 비압축 P-256 점 */
  publicKey: string;
  subject: string;
}

export type PushLookup = (hostname: string) => Promise<readonly { address: string; family: number }[]>;

// BAT-455 F-06-1 문자 채널(운영 대행 어댑터는 F-06-6). 이메일 포트와 같은 모양이다.
export interface SmsMessage {
  to: string;
  body: string;
  messageKey: string;
  /** 알림톡이면 종류(템플릿 ID를 찾는 데 쓴다). 문자는 없거나 'SMS' */
  kind?: string;
  /** 알림톡 템플릿 변수(호출자가 허용 목록으로 만든 값만) */
  templateVariables?: Record<string, string>;
  /** 문안 판(§4.10.2의 {kind, locale, version} → templateId 매핑) */
  templateVersion?: string;
  /** 이 발송 작업을 만든 때. 그때 사용 중이던 알림톡 템플릿으로 보낸다(ADR-0660) */
  queuedAtMs?: number;
  /** 알림톡 언어. 1차는 ko만 */
  locale?: 'ko' | 'en' | 'ja' | 'zh';
  /** 알림톡 실패 시 같은 요청에서 문자로 대체할지. 예산 100%면 false다 */
  allowSmsFallback?: boolean;
}

export interface SmsSendResult {
  providerMessageId?: string;
  /** 실제로 나간 채널. 알림톡이 문자로 대체되면 SMS/LMS다 */
  channel?: 'ALIMTALK' | 'SMS' | 'LMS';
  /** 관제 장부에서 고른 알림톡 템플릿의 버전(예 v3). 서버 설정의 번호를 썼으면 없다 */
  templateVersion?: string;
}

export type { NotifyCsCaseReason } from './fan-notify.js';

/**
 * 알림 미도달 CS 건을 여는 입력. 대상은 원래 배송(deliveryId)이고 같은 배송은 한 건이다(멱등 키 `notify-undelivered:{deliveryId}`).
 * 원문 이메일·전화번호·주문 ID·본문은 싣지 않는다.
 */
export interface NotifyCsCaseInput {
  readonly deliveryId: string;
  readonly reason: NotifyCsCaseReason;
  readonly provider: 'ses' | 'solapi' | null;
  readonly resultCode: string | null;
  readonly occurredAt: Date;
}

/**
 * 반송·스팸 신고·최종 실패 때 CS 건(NOTIFICATION_UNDELIVERED)을 여는 포트(notify §4.10.1, ADR-0389).
 * 구현은 ops-svc 내부 `POST /internal/v1/cs-cases`다. 설정이 없으면 경보 로그만 남긴다.
 */
export interface NotifyCsCaseSink {
  open(input: NotifyCsCaseInput): Promise<void> | void;
}

/**
 * ops-svc CS 처리함에 닿지 못했다(503·시간 초과·모양 오류). 제공자 웹훅은 503으로 돌려 재전송을 받는다.
 * retryable=false는 토큰·본문·받지 않는 종류처럼 다시 보내도 같은 실패다(발송 워커가 대기열에서 버리고 오류로 남긴다).
 */
export class NotifyCsCaseUnavailable extends Error {
  constructor(
    readonly status?: number,
    readonly retryable = true,
  ) {
    super('알림 미도달 CS 건을 열지 못했습니다');
    this.name = 'NotifyCsCaseUnavailable';
  }
}

export interface SmsTransport {
  /** 대행 설정이 없어 보낼 수 없는 자리 채움이면 참. 워커가 알림톡을 실패로 남기지 않고 건너뛴다 */
  readonly unavailable?: true;
  send(input: SmsMessage): Promise<SmsSendResult>;
}

/** 연결 자체가 되지 않아 대행사가 요청을 받지 못한 것이 확실한 오류 코드 */
const NOT_SENT_CODES: ReadonlySet<string> = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

/**
 * 응답 없이 끝난 대행사 호출을 가른다. 연결 전에 실패했으면 다시 보내도 겹치지 않아 RETRYABLE이고, 시간 초과·끊김처럼
 * 대행사가 받았는지 모르면 UNKNOWN이다(notify §10 '시간 초과·결과 모름'). fetch는 원인을 cause에 싣는다
 */
export function noResponseKindOf(e: unknown): 'RETRYABLE' | 'UNKNOWN' {
  for (let x: unknown = e, depth = 0; x !== null && typeof x === 'object' && depth < 5; x = (x as { cause?: unknown }).cause, depth += 1) {
    const code = (x as { code?: unknown }).code;
    if (typeof code === 'string' && NOT_SENT_CODES.has(code)) return 'RETRYABLE';
  }
  return 'UNKNOWN';
}

export type SmsFailureKind = 'RETRYABLE' | 'PERMANENT' | 'UNKNOWN';

export class SmsTransportError extends Error {
  constructor(
    readonly kind: SmsFailureKind,
    message: string,
    readonly status?: number,
    /** 대행사 Retry-After(ms). 워커가 max(정본 간격, 이 값)으로 다음 시도를 잡는다 */
    readonly retryAfterMs?: number,
    /** 알림톡 판이 없어 보내지 못한 경우. 워커가 no_active 대체 지표를 센다 */
    readonly reason?: 'template-missing',
    /** 제공자가 거절한 갈래(notify §4.10.3). 분류기가 아는 코드·403만 싣고 추측하지 않는다 */
    readonly providerReject?: 'template' | 'ip' | 'balance',
  ) {
    super(message);
    this.name = 'SmsTransportError';
  }
}

/** 우리 쪽 문자 대행 초당 한도에 막혀 대행사를 부르지 않은 거절. MailLocalRateLimited와 같은 뜻이다 */
export class SmsLocalRateLimited extends SmsTransportError {
  constructor() {
    super('RETRYABLE', 'rate-limited', 429);
    this.name = 'SmsLocalRateLimited';
  }
}

/** 대행사를 부르기 전에 우리 쪽 초당 한도가 막은 거절인가. 대행사가 실제로 준 429는 false다(notify §10대로 시도를 센다) */
export const isLocalRateLimited = (e: unknown): boolean => e instanceof MailLocalRateLimited || e instanceof SmsLocalRateLimited;

/**
 * 로그인할 수 없게 된 사람(병합으로 사라진 계정, 탈퇴한 계정)에게 한 번 보낼 주소(ADR-0681). 열쇠는 그 알림 작업의 중복 키다.
 * identity에서 주소를 다시 읽을 수 없어 보낼 때까지만 둔다. 로그에는 싣지 않는다
 */
export interface DirectAddresses {
  /** 이미 있으면 그대로 둔다 */
  put(dedupKey: string, email: string, expiresAt: Date): Promise<void>;
  /** 기한이 지난 주소는 주지 않는다 */
  get(dedupKey: string, now: Date): Promise<string | undefined>;
  delete(dedupKey: string): Promise<void>;
}
