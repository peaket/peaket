// BAT-455 팬 알림 저장·전송 포트: 신청·푸시 구독·발송 원장·받는 사람 조회·이메일·웹 푸시.
import type { NotificationChannel } from './fan-notify.js';
import type { NotificationSubscription, PushSubscriptionRecord, NotificationJob, NotificationDeliveryRecord } from './fan-notify-records.js';

export * from './fan-notify-records.js';

export interface SubscriptionStateView {
  eventId: string;
  open: boolean;
  cancellation: boolean;
  nightPush: boolean;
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
  listDeliveries(accountId: string, limit: number): Promise<NotificationDeliveryRecord[]>;
  purgeDedupBefore(cutoff: Date): Promise<number>;
}

export interface Recipient {
  accountId: string;
  status: 'ACTIVE' | 'WITHDRAWAL_PENDING' | 'MERGED' | 'DELETED' | 'NOT_FOUND';
  verified: boolean;
  locale: string;
  email?: string | null;
  phone?: string | null;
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
  saleReview: string;
  saleApprovedAt: Date | null;
}

export interface NotificationEventDirectory {
  find(eventId: string): Promise<NotifyEvent | undefined>;
}

/** 예매 확정 알림의 notice-view(notify §4.9.1). phoneE164는 내부 응답에만 있고 작업·기록·로그에 쓰지 않는다 */
export interface BookingNoticeView {
  bookingNo: string | null;
  status: string;
  noticeAllowed: boolean;
  phoneE164: string | null;
  eventId: string;
  tierIds: readonly string[];
}

export interface BookingNoticeReader {
  /** 원격 읽기 실패는 던진다(쓰임새가 재시도·보류) */
  get(orderId: string): Promise<BookingNoticeView | undefined>;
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
  seller: SellerNoticeInfo | null;
}

/** 예매 확정 알림의 catalog 읽기(보낼 때 판매자·등급 이름). 없으면 작업을 만들지 않고 재시도한다 */
export interface NoticeCatalogView {
  getBookingNotice(eventId: string, tierIds: readonly string[]): Promise<BookingNoticeCatalog | undefined>;
}

/** 반복 실패 사건을 적는 held_event(ADR-0142). 같은 eventKey는 한 줄이다 */
export interface NotifyHeldEvents {
  /** 있으면 이미 보류한 사건인지 본다(없으면 intake가 이 실행 안에서만 기억한다) */
  find?(eventKey: string): Promise<boolean>;
  hold(e: { eventKey: string; kind: string; payload: Record<string, unknown>; attempts: number; partition?: number; kafkaOffset?: number }, now: Date): Promise<void>;
}

export interface NotifySignals {
  dueBacklog(kind: string, count: number): void;
  deliveryLatency(kind: string, channel: string, seconds: number): void;
  templateMissing(locale: string): void;
  emailSent(): void;
  emailFailed(): void;
  /** DEAD 1건 이상이면 SEV3 */
  dead(kind: string): void;
  /** 5분 [가정] 목표를 넘긴 발송(99% 경보의 원천) */
  latencyOverTarget(kind: string, channel: string, seconds: number): void;
  suppressed(reason: 'not_confirmed' | 'not_allowed' | 'night' | 'quiet_ad' | 'unsubscribed' | 'expired'): void;
  tierNameMissing(): void;
  bookingNoInvalid(): void;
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
}

export interface SmsSendResult {
  providerMessageId?: string;
}

export interface SmsTransport {
  send(input: SmsMessage): Promise<SmsSendResult>;
}

export type SmsFailureKind = 'RETRYABLE' | 'PERMANENT' | 'UNKNOWN';

export class SmsTransportError extends Error {
  constructor(
    readonly kind: SmsFailureKind,
    message: string,
    readonly status?: number,
    /** 대행사 Retry-After(ms). 워커가 max(정본 간격, 이 값)으로 다음 시도를 잡는다 */
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'SmsTransportError';
  }
}

/** 프로세스 안에만 두는 흡수 계정 주소(디스크·DB·로그 없음). 키 = ACCOUNT_MERGED_ABSORBED 중복 키 */
export interface AbsorbedNoticeInbox {
  put(dedupKey: string, email: string): void;
  get(dedupKey: string): string | undefined;
  delete(dedupKey: string): void;
}
