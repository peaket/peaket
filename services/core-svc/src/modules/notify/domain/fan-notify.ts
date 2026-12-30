// BAT-455 GAT-250 팬 알림의 순수 규칙: 신청 상태·문구 변수·재시도·밤 판정·수신 거부 토큰·웹 푸시 주소·키.
// 정본: docs/features/notify.md §3·§4·§7·§10, docs/security/asvs/notify.md, ADR-0109·0155.
import { createHash, createHmac, ECDH, randomUUID, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { withoutLinks } from './notice-links.js';
import { smsText } from './sms-text.js';

export type SubscriptionKind = 'OPEN' | 'CANCELLATION';
export type SubscriptionChannel = 'WEB_PUSH' | 'INBOX' | 'PHONE';
export const SUBSCRIPTION_CHANNELS: readonly SubscriptionChannel[] = ['WEB_PUSH', 'INBOX', 'PHONE'];
export const DEFAULT_SUBSCRIPTION_CHANNELS: readonly SubscriptionChannel[] = ['WEB_PUSH', 'INBOX'];
/** 신청에 고른 채널. 비었으면 기본 채널이다 */
export const subscriptionChannelsOf = (s: { readonly channels?: readonly SubscriptionChannel[] | null | undefined }): readonly SubscriptionChannel[] => (s.channels && s.channels.length > 0 ? s.channels : DEFAULT_SUBSCRIPTION_CHANNELS);
export type SubscriptionStatus = 'ACTIVE' | 'ENDED';
export type SubscriptionEndReason = 'SENT_MAX' | 'BOOKED' | 'SALE_ENDED';
export type NotificationChannel = 'EMAIL' | 'WEB_PUSH' | 'ALIMTALK' | 'SMS';
/**
 * 발송 원장에 적는 실제 채널(F-06-9 GAT-252 T1, notify §4.9.3). 작업은 SMS 하나지만 90바이트를 넘겨
 * 나간 문자는 LMS이고, 원장은 예산을 45원으로 세도록 실제 채널을 그대로 적는다. API 응답에서는 SMS로 접는다
 */
export type NotificationDeliveryChannel = NotificationChannel | 'LMS';
export type JobStatus = 'PENDING' | 'RETRYING' | 'DEAD';
export type DeliveryStatus = 'PENDING' | 'SENT' | 'FAILED' | 'DEAD' | 'EXPIRED';
/** 제공자 결과(notify §4.9.3). FAILED는 Solapi 3xxx처럼 제공자가 끝난 실패를 알린 경우다 */
export type ProviderStatus = 'ACCEPTED' | 'DELIVERED' | 'BOUNCED' | 'COMPLAINED' | 'REJECTED' | 'DELAYED' | 'FAILED' | 'UNKNOWN';
/**
 * 알림이 끝내 닿지 못한 까닭(notify §4.10.1). BOUNCED는 영구 반송, COMPLAINED는 스팸 신고다.
 * DEAD·EXPIRED는 우리 발송기가 다시 보내기를 끝냈을 때다. FAILED는 건을 열지 않는다(다시 보내기 대상도 아니다).
 */
export type NotifyCsCaseReason = 'BOUNCED' | 'COMPLAINED' | 'DEAD' | 'EXPIRED';
export type PushService = 'FCM' | 'MOZILLA' | 'APPLE' | 'WNS';
export type FanNoticeKind =
  | 'BOOKING_CONFIRMED'
  | 'EVENT_CANCELLATION_CONFIRMED'
  | 'EVENT_POSTPONED'
  | 'REFUNDED'
  | 'REFUND_FAILED'
  | 'LOGIN_METHOD_LINKED'
  | 'LOGIN_METHOD_UNLINKED'
  | 'NEW_DEVICE_LOGIN'
  | 'AD_CONSENT_RESULT'
  | 'AD_CONSENT_RECONFIRM'
  | 'IDENTITY_VERIFICATION_EXPIRING'
  | 'ACCOUNT_MERGED'
  | 'DEVICE_KEY_REISSUED'
  | 'DEVICE_KEY_LATE_ISSUE'
  | 'TRANSFER_OFFERED'
  | 'TRANSFER_ACCEPTED'
  | 'TRANSFER_REJECTED'
  | 'TRANSFER_WITHDRAWN'
  | 'TRANSFER_EXPIRED'
  | 'TICKET_RETURNED'
  | 'TRANSFER_WEAK_REAUTH'
  | 'INQUIRY_REPLIED'
  | 'REVIEW_MODERATED'
  | 'OPEN_LOBBY'
  | 'OPEN_VERIFY'
  | 'CANCELLATION_ALERT'
  | 'WALLET_OPEN_REMINDER'
  | 'ACCOUNT_MERGED_ABSORBED'
  | 'QUEUE_TURN_SOON'
  // 부정 예매 소명·조치(notify §4.5, ADR-0171·0173·0558)
  | 'FRAUD_APPEAL_REQUESTED'
  | 'FRAUD_APPEAL_DECIDED'
  | 'FRAUD_ACTION_NOTICE'
  | 'FRAUD_OBJECTION_DECIDED'
  | 'FRAUD_RESTRICTION_LIFTED'
  | 'FRAUD_PRIORITY_PURCHASE'
  | 'FRAUD_TRANSFER_LOCK_RELEASED'
  | 'FRAUD_HOLDER_NOTICE'
  | 'FRAUD_HOLDER_RESULT'
  // 양도 회수의 예고와 결과(ADR-0623)
  | 'TRANSFER_RECLAIM_NOTICE'
  | 'TRANSFER_RECLAIM_RESULT'
  // 남용으로 걸린 예매 제한과 그 소명의 결과(ADR-0625)
  | 'BOOKING_RESTRICTED'
  | 'RESTRICTION_APPEAL_DECIDED'
  // 굿즈 반품의 거절·환급·계좌 요청(ADR-0628)
  | 'MERCH_RETURN_UPDATED'
  | 'AD';

/** 한 계정이 둘 수 있는 알림 신청 수 상한(남용 방지) */
export const SUBSCRIPTION_LIMIT = 200;
/** 한 계정이 둘 수 있는 웹 푸시 구독(브라우저·기기) 수 상한 */
export const PUSH_SUBSCRIPTION_LIMIT = 10;
/** 워커가 행을 집은 뒤 다른 워커가 건드리지 못하게 잡아 두는 시간(임대). 이 안에 끝내야 한다 */
export const NOTIFY_LEASE_MS = 120_000;
// 부하를 받는 워커 바퀴(notify §4.1, 값은 그 줄의 [가정]). 이 값으로 파드 하나가 예매 확정 부하(§4.10.4)를 받는지는 N-T32 부하 측정이 본다
/** 워커 바퀴 간격 */
export const NOTIFY_ROUND_INTERVAL_MS = 5_000;
/** 한 번에 집는 보낼 때가 된 행 수. 이보다 적게 집히면 그 바퀴를 멈춘다 */
export const NOTIFY_LEASE_BATCH = 50;
/** 한 바퀴에 쓰는 시간. 다 쓰면 새로 집지 않고 손대지 않은 행은 임대만 푼다 */
export const NOTIFY_ROUND_BUDGET_MS = 4_000;
/** 한 묶음에서 함께 보내는 수 */
export const NOTIFY_SEND_CONCURRENCY = 8;
/** 우리 쪽 초당 한도에 막힌 작업을 미루는 시간(시도로 세지 않는다) */
export const NOTIFY_LOCAL_LIMIT_DEFER_MS = 1_000;
export const NOTIFY_MAX_ATTEMPTS = 6;
/** 21:00~08:00 KST에 광고를 보내지 못하게 막은 수(notify §11) */
export const NOTIFY_SUPPRESSED_METRIC = 'notify_suppressed_total';
/** 이메일·푸시 재시도 간격(1분·5분·30분·2시간·6시간·12시간 [가정], notify §10) */
const RETRY_DELAYS_MS = [60_000, 300_000, 1_800_000, 7_200_000, 21_600_000, 43_200_000] as const;
export const notificationRetryDelayMs = (attempt: number): number => RETRY_DELAYS_MS[Math.max(0, Math.min(RETRY_DELAYS_MS.length - 1, attempt - 1))]!;
/** 웹 푸시 5xx·시간 초과의 재시도 간격(1초·4초·15초 [가정], 세 번까지, notify §10). 남은 TTL이 짧아 메일 간격을 쓰지 않는다 */
const PUSH_RETRY_DELAYS_MS = [1_000, 4_000, 15_000] as const;
/** 처음 한 번과 재시도 세 번 */
export const PUSH_MAX_ATTEMPTS = PUSH_RETRY_DELAYS_MS.length + 1;
export const pushRetryDelayMs = (attempt: number): number => PUSH_RETRY_DELAYS_MS[Math.max(0, Math.min(PUSH_RETRY_DELAYS_MS.length - 1, attempt - 1))]!;
/** CS 건 열기의 최대 시도. 8번째 실패는 DEAD로 끝낸다(notify §4.10.1, F-06-9 GAT-252-cs) */
export const CS_CASE_MAX_ATTEMPTS = 8;
/** CS 건 열기 재시도 간격(30초·1분·5분·30분·2시간·6시간·12시간 [가정]) */
const CS_CASE_RETRY_DELAYS_MS = [30_000, 60_000, 300_000, 1_800_000, 7_200_000, 21_600_000, 43_200_000] as const;
export const csCaseRetryDelayMs = (attempt: number): number => CS_CASE_RETRY_DELAYS_MS[Math.max(0, Math.min(CS_CASE_RETRY_DELAYS_MS.length - 1, attempt - 1))]!;
/** ops `cs_case_request.event_key`와 같은 값. 같은 배송은 한 건이다 */
export const notifyCsCaseEventKey = (deliveryId: string): string => `notify-undelivered:${deliveryId}`;
/** 결과를 모르는 실패를 한 번 더 보내도 되는 돈·보안·법정 통지(notify §10, d5 §9.1.1). 월렛·입장 키 미등록도 입장에 꼭 필요하다 */
const DUBIOUS_RETRY_KINDS: ReadonlySet<FanNoticeKind> = new Set([
  'BOOKING_CONFIRMED',
  'EVENT_CANCELLATION_CONFIRMED',
  'EVENT_POSTPONED',
  'REFUNDED',
  'REFUND_FAILED',
  'DEVICE_KEY_REISSUED',
  'DEVICE_KEY_LATE_ISSUE',
  'WALLET_OPEN_REMINDER',
  // 본인이 하지 않았으면 알아채야 하는 계정 보안 통지
  'NEW_DEVICE_LOGIN',
  // 기한 안에 닿아야 하는 법정 통지(정보통신망법 §50⑦·⑧)
  'AD_CONSENT_RESULT',
  'AD_CONSENT_RECONFIRM',
  // 놓치면 오픈 때 대기열에 들어가지 못한다(ADR-0631)
  'IDENTITY_VERIFICATION_EXPIRING',
  'LOGIN_METHOD_LINKED',
  'LOGIN_METHOD_UNLINKED',
  'ACCOUNT_MERGED',
  'ACCOUNT_MERGED_ABSORBED',
  'TRANSFER_WEAK_REAUTH',
  // 소명 기회와 조치 결과의 통지다. 빠지면 권리를 잃는다
  'FRAUD_APPEAL_REQUESTED',
  'FRAUD_APPEAL_DECIDED',
  'FRAUD_ACTION_NOTICE',
  'FRAUD_OBJECTION_DECIDED',
  'FRAUD_RESTRICTION_LIFTED',
  'FRAUD_PRIORITY_PURCHASE',
  'FRAUD_TRANSFER_LOCK_RELEASED',
  'FRAUD_HOLDER_NOTICE',
  'FRAUD_HOLDER_RESULT',
  'TRANSFER_RECLAIM_NOTICE',
  'TRANSFER_RECLAIM_RESULT',
  'BOOKING_RESTRICTED',
  'RESTRICTION_APPEAL_DECIDED',
  'MERCH_RETURN_UPDATED',
]);
export const needsDubiousRetry = (kind: FanNoticeKind): boolean => DUBIOUS_RETRY_KINDS.has(kind);
/** 신청 알림(신청 하나에 묶인 알림) */
const SUBSCRIPTION_KINDS: ReadonlySet<FanNoticeKind> = new Set(['OPEN_LOBBY', 'OPEN_VERIFY', 'CANCELLATION_ALERT']);
/** 그 알림이 어느 신청에서 나왔는지. 신청 알림이 아니면 null */
export const subscriptionKindOf = (kind: string): SubscriptionKind | null => {
  if (kind === 'OPEN_LOBBY' || kind === 'OPEN_VERIFY') return 'OPEN';
  if (kind === 'CANCELLATION_ALERT') return 'CANCELLATION';
  return null;
};
export const isSubscriptionNotice = (kind: FanNoticeKind): boolean => SUBSCRIPTION_KINDS.has(kind);
/** 밤에도 웹 푸시를 보내지 않는 채널 규칙: 이메일은 늘 보내고 웹 푸시만 nightPush를 본다 */
export const nightSkipsWebPush = (kind: FanNoticeKind): boolean => kind !== 'AD';

/**
 * 차례 임박 알림을 보내 보는 시간 [가정](ADR-0533). 넘으면 버린다. 재시도 간격(1분부터)이 이보다 길어 다시 보내지 않는다:
 * 늦게 다시 보내면 이미 입장한 사람에게 갈 수 있다. 화면의 탭 안 알림이 대신한다
 */
export const TURN_ALERT_SEND_WITHIN_MS = 60_000;
/** 한 번에 받는 차례 임박 알림 수 [가정](core.proto SendTurnAlertsRequest) */
export const TURN_ALERT_BATCH_MAX = 100;

/** 문자로 바로 보내는 종류(d5 §9.1 4144: 공연 전날·당일 아침 월렛, 입장 24시간 전 키 미등록) */
export const SMS_ALLOWED_KINDS: ReadonlySet<FanNoticeKind> = new Set(['WALLET_OPEN_REMINDER', 'BOOKING_CONFIRMED']);
/** 알림톡으로 보낼 수 있는 종류(d5 §9.1). 광고는 넣지 않는다. 예매 확정은 §4.8·§4.10.2 */
export const ALIMTALK_ALLOWED_KINDS: ReadonlySet<FanNoticeKind> = new Set([
  'BOOKING_CONFIRMED',
  'WALLET_OPEN_REMINDER',
  'EVENT_CANCELLATION_CONFIRMED',
  'EVENT_POSTPONED',
  'REFUNDED',
  'REFUND_FAILED',
]);
/**
 * 웹 푸시가 주 채널인 거래·안전 알림(notify §8 '양도 상태 등', d5 §9.1 알림 표의 '웹 푸시·이메일'). 웹 푸시를 쓸 수 없거나
 * 실패로 끝나면 워커가 같은 사건의 문자 대체 작업을 만든다(F-06-1 RECLASS 남은 몫, 계획 §12.13 RV-K1-01 감독 결정).
 * 로그인 수단 연결·해제와 병합 통지, 양도 도착·수락·거절·철회·만료·돌려주기다. d5 표에 행이 없는 간편 재인증 양도(TRANSFER_WEAK_REAUTH)는 넣지 않는다
 */
export const WEB_PUSH_PRIMARY_KINDS: ReadonlySet<FanNoticeKind> = new Set([
  'LOGIN_METHOD_LINKED',
  'LOGIN_METHOD_UNLINKED',
  'ACCOUNT_MERGED',
  'TRANSFER_OFFERED',
  'TRANSFER_ACCEPTED',
  'TRANSFER_REJECTED',
  'TRANSFER_WITHDRAWN',
  'TRANSFER_EXPIRED',
  'TICKET_RETURNED',
]);
export const SMS_MAX_CHARS = 2_000;
/** 국내 SMS 한 건의 목표 바이트. 넘으면 LMS다(notify §4.8·§4.10.2) */
export const SMS_TARGET_BYTES = 90;
const SMS_FALLBACK_SUFFIX = ':SMS:fallback';
export const smsFallbackDedupKey = (o: { kind: string; targetId: string; accountId: string }): string => `${o.kind}:${o.targetId}:${o.accountId}${SMS_FALLBACK_SUFFIX}`;
export const isSmsFallbackJob = (dedupKey: string): boolean => dedupKey.endsWith(SMS_FALLBACK_SUFFIX);
/** 예매 확정 알림톡 작업의 중복 키(§4.8). 문자 대체여도 채널 자리는 ALIMTALK 그대로다 */
export const bookingAlimtalkDedupKey = (o: { orderId: string; accountId: string }): string => `BOOKING_CONFIRMED:${o.orderId}:CONFIRMED:${o.accountId}:ALIMTALK`;
/** 주문의 예매자 번호로 알림톡을 보내고, 보낼 수 없으면 문자로 대신하는 종류(§4.8 예매 확정, §4.19 회차 취소 확정) */
export const ORDER_ALIMTALK_KINDS: ReadonlySet<string> = new Set<FanNoticeKind>(['BOOKING_CONFIRMED', 'EVENT_CANCELLATION_CONFIRMED']);
/** 대행사가 한 요청에서 대체하지 못했을 때 만드는 문자 작업(§4.8). 알림톡·문자가 둘 다 가지 않게 한다 */
export const alimtalkSmsFallbackDedupKey = (alimtalkDedupKey: string): string => `${alimtalkDedupKey}:SMS`;
/** 주문 알림의 문자는 알림톡을 대신하는 것뿐이라, 그 종류의 `:SMS`로 끝나는 작업은 모두 대체다 */
export const isAlimtalkSmsFallbackJob = (dedupKey: string): boolean => ORDER_ALIMTALK_KINDS.has(dedupKey.split(':', 1)[0]!) && dedupKey.endsWith(':SMS');
/** 소명 요청 이메일이 닿지 않았을 때의 두 번째 길(ADR-0558 '문자'). 켜야만 만들어진다(fraudSmsFromEnv) */
const FRAUD_SMS_KINDS: ReadonlySet<string> = new Set<FanNoticeKind>(['FRAUD_APPEAL_REQUESTED', 'FRAUD_HOLDER_NOTICE']);
export const isFraudSmsJob = (kind: string, dedupKey: string): boolean => FRAUD_SMS_KINDS.has(kind) && dedupKey.endsWith(':SMS');
/** 문자 작업을 보내도 되는가: 직접 허용 종류, 웹 푸시 주 채널의 대체, 주문 알림톡의 대체, 소명 요청의 두 번째 길 */
export const isSmsJobAllowed = (kind: string, dedupKey: string): boolean => {
  const k = kind as FanNoticeKind;
  return SMS_ALLOWED_KINDS.has(k) || (isSmsFallbackJob(dedupKey) && WEB_PUSH_PRIMARY_KINDS.has(k)) || isAlimtalkSmsFallbackJob(dedupKey) || isFraudSmsJob(kind, dedupKey);
};

export const FAN_NOTICE_KINDS: readonly FanNoticeKind[] = [
  'BOOKING_CONFIRMED',
  'EVENT_CANCELLATION_CONFIRMED',
  'EVENT_POSTPONED',
  'REFUNDED',
  'REFUND_FAILED',
  'LOGIN_METHOD_LINKED',
  'LOGIN_METHOD_UNLINKED',
  'NEW_DEVICE_LOGIN',
  'AD_CONSENT_RESULT',
  'AD_CONSENT_RECONFIRM',
  'IDENTITY_VERIFICATION_EXPIRING',
  'ACCOUNT_MERGED',
  'DEVICE_KEY_REISSUED',
  'DEVICE_KEY_LATE_ISSUE',
  'TRANSFER_OFFERED',
  'TRANSFER_ACCEPTED',
  'TRANSFER_REJECTED',
  'TRANSFER_WITHDRAWN',
  'TRANSFER_EXPIRED',
  'TICKET_RETURNED',
  'TRANSFER_WEAK_REAUTH',
  'INQUIRY_REPLIED',
  'REVIEW_MODERATED',
  'OPEN_LOBBY',
  'OPEN_VERIFY',
  'CANCELLATION_ALERT',
  'WALLET_OPEN_REMINDER',
  'ACCOUNT_MERGED_ABSORBED',
  'QUEUE_TURN_SOON',
  'FRAUD_APPEAL_REQUESTED',
  'FRAUD_APPEAL_DECIDED',
  'FRAUD_ACTION_NOTICE',
  'FRAUD_OBJECTION_DECIDED',
  'FRAUD_RESTRICTION_LIFTED',
  'FRAUD_PRIORITY_PURCHASE',
  'FRAUD_TRANSFER_LOCK_RELEASED',
  'FRAUD_HOLDER_NOTICE',
  'FRAUD_HOLDER_RESULT',
  'TRANSFER_RECLAIM_NOTICE',
  'TRANSFER_RECLAIM_RESULT',
  'BOOKING_RESTRICTED',
  'RESTRICTION_APPEAL_DECIDED',
  'MERCH_RETURN_UPDATED',
  'AD',
];

/** 입장 키 알림 종류(docs/features/notify.md §4.7, ADR-0363 결정 4) */
export type TicketKeyNoticeKind = Extract<FanNoticeKind, 'DEVICE_KEY_REISSUED' | 'DEVICE_KEY_LATE_ISSUE'>;
export const TICKET_KEY_NOTICE_KINDS: readonly TicketKeyNoticeKind[] = ['DEVICE_KEY_REISSUED', 'DEVICE_KEY_LATE_ISSUE'];

/** 양도 알림 종류(notify §4.13). 웹 푸시 작업의 중복 키 모양이 입장 키 알림과 다르다 */
export const TRANSFER_NOTICE_KINDS: ReadonlySet<string> = new Set(['TRANSFER_OFFERED', 'TRANSFER_ACCEPTED', 'TRANSFER_REJECTED', 'TRANSFER_WITHDRAWN', 'TRANSFER_EXPIRED', 'TICKET_RETURNED', 'TRANSFER_WEAK_REAUTH']);

/**
 * 입장 키 알림의 중복 키 `{type}:{ticketId}:{noticeId}:{accountId}:{채널}`(notify §4.3·§4.7). 웹 푸시는 그 계정의 구독마다 작업 하나라
 * 채널 칸 뒤에 구독 키(구독 주소 SHA-256 base64url)를 붙인다. 워커는 그 구독에만 보낸다(webPushTargetOf)
 */
export function ticketKeyNoticeDedupKey(o: { type: TicketKeyNoticeKind; ticketId: string; noticeId: string; accountId: string; channel: 'EMAIL' | 'WEB_PUSH'; subscriptionKey?: string }): string {
  const base = `${o.type}:${o.ticketId}:${o.noticeId}:${o.accountId}:${o.channel}`;
  return o.channel === 'WEB_PUSH' && o.subscriptionKey ? `${base}:${o.subscriptionKey}` : base;
}

const SUBSCRIPTION_KEY = /^[A-Za-z0-9_-]{43}$/;

/** 구독 하나에 묶인 웹 푸시 작업이면 그 구독 키. 계정 단위 작업(로그인 수단·병합 등)이면 undefined(그 계정의 모든 구독에 보낸다) */
export function webPushTargetOf(kind: string, dedupKey: string): string | undefined {
  if (!(TICKET_KEY_NOTICE_KINDS as readonly string[]).includes(kind) && kind !== 'BOOKING_CONFIRMED') return undefined;
  // 다시 보내기 작업은 끝에 :resend:{n}이 붙는다. 구독 대상은 원래 키로 고른다
  const base = dedupKey.replace(/:resend:\d+$/, '');
  const parts = base.split(':');
  if (parts.length !== 6 || parts[4] !== 'WEB_PUSH') return undefined;
  const key = parts[5]!;
  return SUBSCRIPTION_KEY.test(key) ? key : undefined;
}

/** 문안 변수 허용 목록(notify §12). 주소·전화번호·이름은 종류를 가리지 않고 받지 않는다 */
const VARS_ALLOWED: Record<FanNoticeKind, readonly string[]> = {
  BOOKING_CONFIRMED: ['productionName', 'eventStartsAt', 'venueName', 'seatSummary', 'amount', 'bookingNoLast4', 'orderId'],
  EVENT_CANCELLATION_CONFIRMED: ['fanNoticeReason', 'productionName', 'eventStartsAt'],
  EVENT_POSTPONED: ['fanNoticeReason', 'postponedTo', 'refundWindowClosesAt'],
  REFUNDED: ['refundAmount'],
  REFUND_FAILED: ['fanNoticeReason'],
  LOGIN_METHOD_LINKED: ['provider'],
  LOGIN_METHOD_UNLINKED: ['provider'],
  NEW_DEVICE_LOGIN: ['deviceLabel', 'loggedInAt'],
  AD_CONSENT_RESULT: ['change', 'decidedAt'],
  AD_CONSENT_RECONFIRM: ['agreedAt'],
  IDENTITY_VERIFICATION_EXPIRING: ['verificationExpiresAt', 'state'],
  ACCOUNT_MERGED: [],
  DEVICE_KEY_REISSUED: ['type', 'registeredAt', 'ticketId'],
  DEVICE_KEY_LATE_ISSUE: ['type', 'registeredAt', 'ticketId'],
  TRANSFER_OFFERED: ['type', 'offerId', 'ticketId', 'party', 'reason', 'url'],
  TRANSFER_ACCEPTED: ['type', 'offerId', 'ticketId', 'party', 'reason', 'url'],
  TRANSFER_REJECTED: ['type', 'offerId', 'ticketId', 'party', 'reason', 'url'],
  TRANSFER_WITHDRAWN: ['type', 'offerId', 'ticketId', 'party', 'reason', 'url'],
  TRANSFER_EXPIRED: ['type', 'offerId', 'ticketId', 'party', 'reason', 'url'],
  TICKET_RETURNED: ['type', 'offerId', 'ticketId', 'party', 'reason', 'url'],
  TRANSFER_WEAK_REAUTH: ['type', 'offerId', 'ticketId', 'party', 'reason', 'url'],
  // 문의 답변·진행 경과: 접수 번호와 문의 상세 링크만. 제목·본문 원문은 싣지 않는다(notify §4.14)
  INQUIRY_REPLIED: ['replyKind', 'number', 'url'],
  // 후기 가림·되돌림: 본문·신고자·통보 기관은 싣지 않는다(POL-044 ④)
  REVIEW_MODERATED: ['action', 'url'],
  OPEN_LOBBY: ['title', 'body', 'url'],
  OPEN_VERIFY: ['title', 'body', 'url'],
  CANCELLATION_ALERT: ['title', 'body', 'url', 'eventTitle', 'startsAt'],
  WALLET_OPEN_REMINDER: ['title', 'body', 'url'],
  ACCOUNT_MERGED_ABSORBED: [],
  // 차례 임박(ADR-0533): 대기실 링크와 알림이 쓸모 있는 끝(밀리초)만
  QUEUE_TURN_SOON: ['url', 'validUntilMs'],
  // 부정 예매 소명·조치(§4.5): 사건의 다른 계정·점수·근거 신호·조사관 글·좌석 번호는 넣지 않는다. 받은 사람 두 종류에는 사유도 없다
  FRAUD_APPEAL_REQUESTED: ['productionName', 'eventStartsAt', 'url', 'reasons', 'dueAt', 'ticketCount', 'lockExpiresAt'],
  FRAUD_APPEAL_DECIDED: ['productionName', 'eventStartsAt', 'url', 'result'],
  FRAUD_ACTION_NOTICE: ['productionName', 'eventStartsAt', 'url', 'reasons', 'cancelledCount', 'restrictedUntil', 'objectionDueAt'],
  FRAUD_OBJECTION_DECIDED: ['productionName', 'eventStartsAt', 'url', 'result', 'wasRestricted', 'hadCancelled'],
  FRAUD_RESTRICTION_LIFTED: ['productionName', 'eventStartsAt', 'url'],
  FRAUD_PRIORITY_PURCHASE: ['productionName', 'eventStartsAt', 'url', 'price', 'expiresAt'],
  FRAUD_TRANSFER_LOCK_RELEASED: ['productionName', 'eventStartsAt', 'url'],
  FRAUD_HOLDER_NOTICE: ['productionName', 'eventStartsAt', 'url', 'dueAt', 'ticketCount'],
  FRAUD_HOLDER_RESULT: ['productionName', 'eventStartsAt', 'url', 'cancelledCount', 'excludedCount'],
  // 양도 회수: 회수를 요청한 까닭·결제자·좌석은 넣지 않는다(ADR-0623)
  TRANSFER_RECLAIM_NOTICE: ['productionName', 'eventStartsAt', 'url', 'dueAt'],
  TRANSFER_RECLAIM_RESULT: ['productionName', 'eventStartsAt', 'url', 'result'],
  // 예매 제한: 사유·결과·담당자가 적은 글은 넣지 않는다(ADR-0625)
  BOOKING_RESTRICTED: ['url', 'dueAt', 'endsAt'],
  RESTRICTION_APPEAL_DECIDED: ['url'],
  // 굿즈 반품: 상품 이름·금액·거절 근거는 넣지 않는다(ADR-0628)
  MERCH_RETURN_UPDATED: ['url', 'result'],
  AD: ['title', 'body', 'url', 'sender', 'contactEmail', 'contactPhone', 'contactAddress', 'unsubscribeUrl'],
};
/** 광고에 밝히는 보내는 회사의 연락처(정보통신망법 시행령 별표 6). 받는 사람의 개인정보가 아니므로 이메일·전화번호 꼴 검사에서 뺀다 */
const AD_CONTACT_KEYS = new Set(['contactEmail', 'contactPhone', 'contactAddress']);
const AD_PHONE = /^\+?[0-9][0-9() -]{6,18}[0-9]$/;
const AD_MARK = '(광고)';
/** 광고 토큰의 말머리. 뒤에 계정 ID 16바이트가 온다(신청 토큰의 36글자 ID와 길이가 달라 섞이지 않고, 계약의 64자 안에 든다) */
const AD_TOKEN_HEAD = Buffer.from('ad:', 'utf8');
const EMAIL_LIKE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE_LIKE = /(?:\+?82[-\s]?)?0?1[016789][-\s]?\d{3,4}[-\s]?\d{4}/;
const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FORBIDDEN_KEYS = new Set(['email', 'phone', 'name', 'address', 'accountNumber', 'pid', 'ticketNumber', 'seatNumber']);
export const VARS_MAX_BYTES = 1024;

export type Vars = Record<string, string | number | boolean | null>;

export class FanNotifyProblem extends Error {
  constructor(
    readonly code:
      | 'INVALID'
      | 'NOT_FOUND'
      | 'OPEN_PASSED'
      | 'SALE_ENDED'
      | 'SUBSCRIPTION_LIMIT'
      | 'PUSH_SERVICE_NOT_ALLOWED'
      | 'PUSH_KEY_INVALID'
      | 'PHONE_VERIFICATION_REQUIRED',
    message: string,
  ) {
    super(message);
    this.name = 'FanNotifyProblem';
  }
}

const bad = (message: string) => new FanNotifyProblem('INVALID', message);

function assertVarValue(kind: FanNoticeKind, key: string, value: Vars[string]): void {
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw bad('알림 문구 변수 숫자가 올바르지 않습니다');
    return;
  }
  if (typeof value !== 'string') throw bad('알림 문구 변수는 문자열·숫자·불리언이어야 합니다');
  if (!mayLookLikeContact(kind, key, value) && (EMAIL_LIKE.test(value) || PHONE_LIKE.test(value))) throw bad('알림 문구 변수에 이메일·전화번호 꼴 값이 있습니다');
  if (/[\u0000-\u001f\u007f]/.test(value)) throw bad('알림 문구 변수에 제어 문자가 있습니다');
}

/** 이메일·전화번호 꼴 검사를 건너뛰는 값 */
function mayLookLikeContact(kind: FanNoticeKind, key: string, value: string): boolean {
  // 티켓 ID(UUID)는 숫자 자리가 우연히 전화번호 꼴과 겹칠 수 있어 UUID 꼴이면 그 검사를 건너뛴다(입장 키 알림의 ticketId, notify §4.7)
  const uuidLike = (key === 'ticketId' || key === 'offerId' || key === 'orderId') && UUID_TEXT.test(value);
  // 화면 링크는 서버가 만든 내부 경로다(예: /my/transfers/{uuid}). UUID의 숫자 열이 전화번호 꼴로 걸리지 않게 경로만 예외로 둔다
  const internalPath = key === 'url' && value.startsWith('/');
  const adContact = kind === 'AD' && AD_CONTACT_KEYS.has(key);
  return uuidLike || internalPath || adContact;
}

/** 정보통신망법 §50④·시행령 별표 6: 제목이 시작되는 곳의 (광고) 표시, 전송자의 명칭·전자우편주소·전화번호·주소, 수신 거부 방법. https 수신 거부만 받는다 */
function assertAdVars(v: Vars): void {
  for (const key of ['sender', 'contactEmail', 'contactPhone', 'contactAddress', 'unsubscribeUrl'] as const) {
    if (typeof v[key] !== 'string' || v[key].trim() === '') throw bad(`광고 문안에는 ${key}가 필요합니다`);
  }
  if (!(v.unsubscribeUrl as string).startsWith('https://')) throw bad('광고 수신 거부 주소는 https여야 합니다');
  if (!EMAIL_LIKE.test(v.contactEmail as string)) throw bad('광고 전송자의 전자우편주소가 올바르지 않습니다');
  if (!AD_PHONE.test(v.contactPhone as string)) throw bad('광고 전송자의 전화번호가 올바르지 않습니다');
  if (typeof v.title !== 'string' || !v.title.startsWith(AD_MARK)) throw bad('광고 제목은 (광고)로 시작해야 합니다');
}

export function assertVars(kind: FanNoticeKind, vars: Vars | undefined): Vars {
  const v = vars ?? {};
  const allowed = new Set(VARS_ALLOWED[kind]);
  for (const [k, value] of Object.entries(v)) {
    if (FORBIDDEN_KEYS.has(k) || !allowed.has(k)) throw bad(`알림 문구 변수에 넣을 수 없는 키입니다: ${k}`);
    assertVarValue(kind, k, value);
  }
  if (Buffer.byteLength(JSON.stringify(v), 'utf8') > VARS_MAX_BYTES) throw bad('알림 문구 변수가 1KB를 넘습니다');
  if (kind === 'AD') assertAdVars(v);
  return v;
}

const PROVIDER: Record<string, string> = { google: '구글', kakao: '카카오', naver: '네이버', apple: '애플' };

export interface NoticeMessage {
  title: string;
  body: string;
  url?: string;
}

/**
 * 밖으로 보내는 광고 문안. 전송자·연락처·수신 거부 방법을 본문에 싣는다(정보통신망법 §50④, 시행령 별표 6).
 * 이메일은 본문 끝에 명칭·전자우편주소·전화번호·주소와 한글·영문 수신 거부 안내를 둔다.
 * 웹 푸시는 앞에 명칭·전화번호를 두고, 거부는 로그인 없이 처리되는 [무료 수신 거부] 버튼으로 받는다(글로 경로만 안내하면 거부를 어렵게 하는 행위다, 안내서 제8차 p.54).
 * 알림함(서비스 안에서 보는 글)은 전송이 아니라 `messageOf`의 짧은 문안을 그대로 쓴다.
 */
export function adMessageOf(channel: 'EMAIL' | 'WEB_PUSH', vars: Vars): NoticeMessage {
  const v = assertVars('AD', vars) as Record<string, string>;
  const base = messageOf('AD', v);
  const body =
    channel === 'EMAIL'
      ? [
          base.body,
          '',
          '---',
          `보내는 곳: ${v.sender}`,
          `전자우편: ${v.contactEmail} / 전화: ${v.contactPhone} / 주소: ${v.contactAddress}`,
          `광고성 정보를 받지 않으시려면 다음 주소에서 수신을 거부할 수 있습니다. ${v.unsubscribeUrl}`,
          `If you do not want to receive advertising emails, unsubscribe here: ${v.unsubscribeUrl}`,
        ].join('\n')
      : `${v.sender} ${v.contactPhone}\n${base.body}\n아래 [무료 수신 거부]를 누르면 바로 거부됩니다`;
  return { ...base, body };
}

/** 문안 변수 하나를 글자일 때만 읽는다 */
type TextVar = (key: string) => string | undefined;

/** 화면 링크는 같은 출처 상대 경로만 받는다(서비스 워커 허용 경로) */
const safeUrl = (raw: string | undefined): string | undefined => (raw && raw.startsWith('/') && !raw.startsWith('//') && !raw.includes('\\') ? raw : undefined);

/** 받을 수 있는 링크일 때만 url 칸을 싣는다 */
function withLink(title: string, body: string, rawUrl: string | undefined): NoticeMessage {
  const url = safeUrl(rawUrl);
  return { title, body, ...(url ? { url } : {}) };
}

type AccountNoticeKind = Extract<FanNoticeKind, 'LOGIN_METHOD_LINKED' | 'LOGIN_METHOD_UNLINKED' | 'NEW_DEVICE_LOGIN' | 'AD_CONSENT_RESULT' | 'AD_CONSENT_RECONFIRM' | 'IDENTITY_VERIFICATION_EXPIRING' | 'ACCOUNT_MERGED' | 'ACCOUNT_MERGED_ABSORBED'>;
type DeviceKeyNoticeKind = Extract<FanNoticeKind, 'DEVICE_KEY_REISSUED' | 'DEVICE_KEY_LATE_ISSUE'>;
type TransferNoticeKind = Exclude<Extract<FanNoticeKind, `TRANSFER_${string}` | 'TICKET_RETURNED'>, 'TRANSFER_RECLAIM_NOTICE' | 'TRANSFER_RECLAIM_RESULT'>;
type FraudNoticeMessageKind = Extract<FanNoticeKind, `FRAUD_${string}`>;

/** 로그인 수단·새 기기·광고 동의·본인확인 유효기간·계정 병합 문안 */
function accountMessageOf(kind: AccountNoticeKind, text: TextVar): NoticeMessage {
  switch (kind) {
    case 'LOGIN_METHOD_LINKED': {
      const p = PROVIDER[text('provider') ?? ''] ?? text('provider') ?? '로그인';
      return { title: '로그인 수단을 연결했습니다', body: `${p} 로그인 수단을 연결했습니다. 본인이 아니라면 고객센터에 알려 주세요.`, url: '/my/settings' };
    }
    case 'LOGIN_METHOD_UNLINKED': {
      const p = PROVIDER[text('provider') ?? ''] ?? text('provider') ?? '로그인';
      return { title: '로그인 수단을 해제했습니다', body: `${p} 로그인 수단을 해제했습니다. 본인이 아니라면 고객센터에 알려 주세요.`, url: '/my/settings' };
    }
    case 'NEW_DEVICE_LOGIN': {
      const device = text('deviceLabel');
      return {
        title: '새 기기에서 로그인했습니다',
        body: `${kstMinuteText(text('loggedInAt'))}에 ${device ? `${device} 기기` : '새 기기'}에서 로그인했습니다. 직접 하신 일이 아니면 계정 설정에서 그 기기를 로그아웃하고 고객센터로 알려 주세요.`,
        url: '/my/settings',
      };
    }
    case 'AD_CONSENT_RESULT': {
      // 전송자의 명칭, 의사를 밝힌 사실과 날짜, 처리 결과를 싣는다(정보통신망법 §50⑦, 시행령 §62의2). 광고가 되지 않게 홍보 글은 넣지 않는다
      const at = kstDateText(text('decidedAt'));
      return text('change') === 'WITHDRAWN'
        ? { title: '광고성 정보 수신 동의를 철회했습니다', body: `피켓(PEAKET)이 ${at}에 하신 광고성 정보 수신 동의 철회를 처리했습니다. 이제 광고성 정보를 보내지 않습니다. 예매와 환급처럼 거래에 필요한 안내는 계속 보냅니다.`, url: '/my/settings' }
        : { title: '광고성 정보 수신 동의를 처리했습니다', body: `피켓(PEAKET)이 ${at}에 하신 광고성 정보 수신 동의를 처리했습니다. 개인정보의 홍보 이용 동의까지 켜져 있을 때만 이메일과 웹 푸시로 보냅니다. 계정 설정에서 언제든지 철회할 수 있습니다.`, url: '/my/settings' };
    }
    case 'AD_CONSENT_RECONFIRM':
      // 전송자의 명칭, 동의한 사실과 날짜, 유지·철회하는 방법을 싣는다(정보통신망법 §50⑧, 시행령 §62의3)
      return {
        title: '광고성 정보 수신 동의를 확인해 주세요',
        body: `피켓(PEAKET)이 ${kstDateText(text('agreedAt'))}에 받은 광고성 정보 수신 동의가 곧 2년이 됩니다. 계속 유지하려면 따로 하실 일이 없습니다. 더 받지 않으려면 계정 설정의 '알림 수신'에서 동의를 꺼 주세요.`,
        url: '/my/settings',
      };
    case 'IDENTITY_VERIFICATION_EXPIRING': {
      const at = kstDateText(text('verificationExpiresAt'));
      const changed = '번호가 바뀌었으면 새 번호로 확인해 주세요.';
      return text('state') === 'EXPIRED'
        ? { title: '휴대폰 본인확인을 다시 해 주세요', body: `휴대폰 본인확인의 유효기간이 ${at}에 지났습니다. 다시 본인확인해야 예매 대기열에 들어갈 수 있습니다. ${changed}`, url: '/my/settings' }
        : { title: '휴대폰 본인확인의 유효기간이 곧 끝납니다', body: `휴대폰 본인확인의 유효기간이 ${at}에 끝납니다. 그 뒤에는 다시 본인확인해야 예매 대기열에 들어갈 수 있습니다. ${changed}`, url: '/my/settings' };
    }
    case 'ACCOUNT_MERGED':
    case 'ACCOUNT_MERGED_ABSORBED':
      return { title: '계정을 합쳤습니다', body: 'PEAKET 계정 두 개를 하나로 합쳤습니다. 예매·알림 설정은 대표 계정에서 확인해 주세요.', url: '/my/settings' };
  }
}

function deviceKeyMessageOf(kind: DeviceKeyNoticeKind, text: TextVar): NoticeMessage {
  // 문안은 notify §4.7. 링크는 허용한 앞부분 `/my/`의 티켓 펼침(§3.5)
  const at = kstMinuteText(text('registeredAt'));
  const ticketId = text('ticketId');
  const url = ticketId && UUID_TEXT.test(ticketId) ? `/my/tickets/${ticketId}` : '/my/tickets';
  const body =
    kind === 'DEVICE_KEY_REISSUED'
      ? `티켓 한 장의 입장 키를 ${at}에 새 휴대폰으로 옮겼습니다. 이전 휴대폰의 QR은 더 쓸 수 없습니다. 직접 하신 일이 아니면 고객센터로 알려 주세요`
      : `입장이 시작된 뒤 티켓 한 장을 ${at}에 이 계정의 휴대폰에 등록했습니다. 직접 하신 일이 아니면 고객센터로 알려 주세요`;
  return { title: '티켓 입장 키를 새 휴대폰에 등록했습니다', body, url };
}

/** 양도 요청의 상태 변화와 결제자 반환 문안 */
function transferMessageOf(kind: TransferNoticeKind, text: TextVar): NoticeMessage {
  switch (kind) {
    case 'TRANSFER_OFFERED': {
      const offerId = text('offerId');
      const url = offerId && UUID_TEXT.test(offerId) ? `/my/transfers/${offerId}` : '/my/tickets';
      return text('party') === 'SENDER'
        ? { title: '양도 요청을 보냈습니다', body: '받는 분에게 양도 요청을 보냈습니다. 받는 분이 수락하면 알려 드립니다.', url }
        : { title: '양도 요청이 도착했습니다', body: '티켓 양도 요청이 도착했습니다. 마이 티켓에서 확인해 주세요.', url };
    }
    case 'TRANSFER_ACCEPTED':
      return text('party') === 'SENDER'
        ? { title: '양도가 수락되었습니다', body: '보낸 티켓을 받는 분이 수락했습니다. 이 티켓은 이제 받는 분의 것입니다.', url: '/my/tickets' }
        : { title: '티켓을 받았습니다', body: '입장할 휴대폰에서 마이 티켓을 열면 입장 QR이 나옵니다.', url: '/my/tickets' };
    case 'TRANSFER_REJECTED':
      return text('party') === 'SENDER'
        ? { title: '양도 요청이 거절되었습니다', body: '티켓은 그대로 보낸 분에게 있습니다.', url: '/my/tickets' }
        : { title: '양도 요청을 거절했습니다', body: '요청을 거절했습니다. 티켓은 보낸 분에게 있습니다.', url: '/my/tickets' };
    case 'TRANSFER_WITHDRAWN':
      if (text('party') === 'SENDER') return { title: '양도 요청을 철회했습니다', body: '티켓은 그대로 보낸 분에게 있습니다.', url: '/my/tickets' };
      if (text('reason') === 'EVENT_CANCELLED') {
        return {
          title: '공연이 취소되어 양도 요청이 철회되었습니다',
          body: '이 요청은 더 이상 받을 수 없습니다. 이 티켓은 결제하신 분(보낸 분)께 전액 환급됩니다. 티켓값을 미리 주고받으셨다면 보낸 분과 직접 정산해 주세요.',
          url: '/my/tickets',
        };
      }
      if (text('reason') === 'EVENT_POSTPONED') {
        return {
          title: '공연 일정이 바뀌어 양도 요청이 철회되었습니다',
          body: '이 요청은 더 이상 받을 수 없습니다. 보낸 분이 바뀐 일정으로 다시 양도를 요청하면 새 요청을 다시 알려 드립니다.',
          url: '/my/tickets',
        };
      }
      return { title: '양도 요청이 철회되었습니다', body: '보낸 분이 양도 요청을 철회했습니다. 티켓은 보낸 분에게 그대로 있습니다.', url: '/my/tickets' };
    case 'TRANSFER_EXPIRED':
      return { title: '양도 요청 기한이 지났습니다', body: '티켓은 보낸 분에게 그대로 있습니다.', url: '/my/tickets' };
    case 'TICKET_RETURNED':
      return text('party') === 'PAYER'
        ? { title: '티켓이 결제자에게 돌아왔습니다', body: '입장할 휴대폰에서 입장용으로 다시 등록해 주세요.', url: '/my/tickets' }
        : { title: '티켓을 결제자에게 돌려주었습니다', body: '—', url: '/my/tickets' };
    case 'TRANSFER_WEAK_REAUTH':
      return { title: '양도 요청을 보냈습니다', body: '간편 재인증으로 양도 요청을 보냈습니다. 본인이 아니라면 고객센터에 알려 주세요.', url: '/my/tickets' };
  }
}

/** 부정 예매 소명·조치 문안. 잠금 화면에 보일 수 있어 까닭과 결과를 풀어 쓰지 않는다. 자세한 내용은 이메일과 소명 화면에 있다(fraud-notices.ts fraudEmailBodyOf) */
function fraudMessageOf(kind: FraudNoticeMessageKind, text: TextVar): NoticeMessage {
  switch (kind) {
    case 'FRAUD_APPEAL_REQUESTED':
      return withLink('예매 확인 요청이 도착했습니다', `${kstMinuteText(text('dueAt'))}까지 사정을 알려 주세요. 아직 정해진 것은 없습니다.`, text('url'));
    case 'FRAUD_APPEAL_DECIDED':
      return withLink('보내 주신 소명의 검토가 끝났습니다', '소명 화면에서 결과를 확인해 주세요.', text('url'));
    case 'FRAUD_ACTION_NOTICE':
      return withLink('예매 확인 결과를 알려 드립니다', '소명 화면에서 결과와 이의 방법을 확인해 주세요.', text('url'));
    case 'FRAUD_OBJECTION_DECIDED':
      return withLink('내신 이의의 검토가 끝났습니다', '소명 화면에서 결과와 이유를 확인해 주세요.', text('url'));
    case 'FRAUD_RESTRICTION_LIFTED':
      return withLink('예매 제한을 풀었습니다', '이제 예매할 수 있습니다.', text('url'));
    case 'FRAUD_PRIORITY_PURCHASE':
      return withLink('표를 먼저 살 수 있는 권리가 생겼습니다', `${kstMinuteText(text('expiresAt'))}까지 원래 가격으로 살 수 있습니다.`, text('url'));
    case 'FRAUD_TRANSFER_LOCK_RELEASED':
      return withLink('티켓 양도 잠금이 풀렸습니다', '이 회차 표를 다시 양도할 수 있습니다.', text('url'));
    case 'FRAUD_HOLDER_NOTICE':
      return withLink('받으신 표의 확인 요청이 도착했습니다', `${kstMinuteText(text('dueAt'))}까지 표를 받은 사정을 알려 주세요. 아직 정해진 것은 없습니다.`, text('url'));
    case 'FRAUD_HOLDER_RESULT':
      return withLink('받으신 표의 확인 결과를 알려 드립니다', '소명 화면에서 표마다의 결과를 확인해 주세요.', text('url'));
  }
}

function bookingConfirmedMessageOf(text: TextVar): NoticeMessage {
  const production = text('productionName') ?? '공연';
  const seat = text('seatSummary') ?? '좌석';
  const starts = text('eventStartsAt');
  const at = starts ? kstMinuteText(starts) : '';
  return {
    title: `${production} 예매가 확정되었습니다`,
    body: `${at ? `${at} · ` : ''}${seat} · 티켓을 확인하세요`,
    url: '/my/tickets',
  };
}

function inquiryRepliedMessageOf(text: TextVar): NoticeMessage {
  const progress = text('replyKind') === 'PROGRESS';
  const number = text('number');
  return {
    title: progress ? '문의 진행 경과가 등록되었습니다' : '문의에 답변이 등록되었습니다',
    body: `${number ? `접수 번호 ${number}. ` : ''}피켓 고객센터가 ${progress ? '진행 경과를' : '답변을'} 남겼습니다. 문의 상세에서 확인해 주세요.`,
    url: safeUrl(text('url')) ?? '/help/inquiries',
  };
}

function reviewModeratedMessageOf(text: TextVar): NoticeMessage {
  return text('action') === 'RESTORED'
    ? { title: '후기가 다시 보입니다', body: '가렸던 후기를 다시 보이게 했습니다.', url: '/help/inquiries' }
    : { title: '쓰신 후기를 가렸습니다', body: '신고 처리나 관계 기관의 통보에 따른 조치입니다. 조치가 맞지 않으면 고객 문의의 "게시물 조치 이의"로 알려 주세요.', url: safeUrl(text('url')) ?? '/help/inquiries/new' };
}

/** 종류별 문안. 화면 링크는 같은 출처 상대 경로만 받는다(서비스 워커 허용 경로) */
export function messageOf(kind: FanNoticeKind, vars: Vars): NoticeMessage {
  const text: TextVar = (k) => (typeof vars[k] === 'string' ? (vars[k] as string) : undefined);
  switch (kind) {
    case 'BOOKING_CONFIRMED':
      return bookingConfirmedMessageOf(text);
    case 'EVENT_CANCELLATION_CONFIRMED':
      return { title: '공연이 취소되었습니다', body: text('fanNoticeReason') ?? '회차가 취소되어 환급을 진행합니다.' };
    case 'EVENT_POSTPONED':
      return { title: '공연 일정이 바뀌었습니다', body: text('fanNoticeReason') ?? '새 일정과 환급 신청 기간을 확인해 주세요.' };
    case 'REFUNDED':
      return { title: '환급이 완료되었습니다', body: `환급 금액 ${typeof vars.refundAmount === 'number' ? vars.refundAmount : 0}원이 결제 수단으로 돌아갑니다.` };
    case 'REFUND_FAILED':
      return { title: '환급을 마치지 못했습니다', body: text('fanNoticeReason') ?? '고객센터에서 처리 상황을 확인해 주세요.' };
    case 'LOGIN_METHOD_LINKED':
    case 'LOGIN_METHOD_UNLINKED':
    case 'NEW_DEVICE_LOGIN':
    case 'AD_CONSENT_RESULT':
    case 'AD_CONSENT_RECONFIRM':
    case 'IDENTITY_VERIFICATION_EXPIRING':
    case 'ACCOUNT_MERGED':
    case 'ACCOUNT_MERGED_ABSORBED':
      return accountMessageOf(kind, text);
    case 'DEVICE_KEY_REISSUED':
    case 'DEVICE_KEY_LATE_ISSUE':
      return deviceKeyMessageOf(kind, text);
    case 'TRANSFER_OFFERED':
    case 'TRANSFER_ACCEPTED':
    case 'TRANSFER_REJECTED':
    case 'TRANSFER_WITHDRAWN':
    case 'TRANSFER_EXPIRED':
    case 'TICKET_RETURNED':
    case 'TRANSFER_WEAK_REAUTH':
      return transferMessageOf(kind, text);
    case 'INQUIRY_REPLIED':
      return inquiryRepliedMessageOf(text);
    case 'REVIEW_MODERATED':
      return reviewModeratedMessageOf(text);
    case 'OPEN_LOBBY':
      return withLink(text('title') ?? '대기실이 열렸습니다', text('body') ?? '공연 상세에서 대기실에 들어가세요.', text('url'));
    case 'OPEN_VERIFY':
      return withLink(text('title') ?? '본인확인을 마쳐 주세요', text('body') ?? '대기실에 들어가려면 휴대폰 본인확인이 필요합니다.', text('url'));
    case 'CANCELLATION_ALERT':
      return withLink(text('title') ?? '취소표가 나왔습니다', text('body') ?? '좌석이 돌아왔습니다. 공연 상세에서 확인해 주세요.', text('url'));
    case 'WALLET_OPEN_REMINDER':
      return withLink(text('title') ?? '월렛 안내', text('body') ?? '공연 전날과 당일 아침에 월렛에서 티켓을 열어 두세요.', text('url'));
    case 'QUEUE_TURN_SOON':
      return withLink('차례가 가까워졌습니다', '대기실로 돌아와 주세요. 차례가 온 뒤 15분 안에 입장해야 합니다.', text('url'));
    case 'FRAUD_APPEAL_REQUESTED':
    case 'FRAUD_APPEAL_DECIDED':
    case 'FRAUD_ACTION_NOTICE':
    case 'FRAUD_OBJECTION_DECIDED':
    case 'FRAUD_RESTRICTION_LIFTED':
    case 'FRAUD_PRIORITY_PURCHASE':
    case 'FRAUD_TRANSFER_LOCK_RELEASED':
    case 'FRAUD_HOLDER_NOTICE':
    case 'FRAUD_HOLDER_RESULT':
      return fraudMessageOf(kind, text);
    case 'TRANSFER_RECLAIM_NOTICE':
      return withLink('받으신 표의 확인 요청이 도착했습니다', `${kstMinuteText(text('dueAt'))}까지 표를 받은 사정을 알려 주세요. 아직 정해진 것은 없습니다.`, text('url'));
    case 'TRANSFER_RECLAIM_RESULT':
      return withLink('받으신 표의 확인 결과를 알려 드립니다', '소명 화면에서 결과를 확인해 주세요.', text('url'));
    case 'BOOKING_RESTRICTED':
      return withLink('예매 이용 안내가 도착했습니다', `소명 화면에서 내용을 확인해 주세요. ${kstMinuteText(text('dueAt'))}까지 사정을 알려 주실 수 있습니다.`, text('url'));
    case 'RESTRICTION_APPEAL_DECIDED':
      return withLink('보내 주신 소명의 검토가 끝났습니다', '소명 화면에서 결과를 확인해 주세요.', text('url'));
    case 'MERCH_RETURN_UPDATED':
      return returnMessageOf(text('result'), text('url'));
    case 'AD':
      return withLink(text('title') ?? '피켓 소식', text('body') ?? '', text('url'));
  }
}

/** 굿즈 반품 소식. 모르는 결과면 화면에서 확인하라고만 알린다 */
function returnMessageOf(result: string | undefined, url: string | undefined): NoticeMessage {
  switch (result) {
    case 'REJECTED':
      return withLink('반품을 확인하고 있습니다', '판매자가 반품을 받지 못한다고 답해 고객센터가 확인합니다. 결과를 다시 알려 드립니다.', url);
    case 'DENIED':
      return withLink('반품이 받아들여지지 않았습니다', '주문 상세에서 내용을 확인해 주세요. 궁금한 점은 고객 문의로 알려 주세요.', url);
    case 'ACCOUNT_REQUIRED':
      return withLink('환불받을 계좌를 알려 주세요', '반품한 상품이 도착했습니다. 주문 상세에서 계좌를 입력하면 바로 환불합니다.', url);
    case 'REFUNDED':
      return withLink('반품한 상품을 환불했습니다', '결제 수단에 따라 며칠 뒤에 보일 수 있습니다. 금액은 주문 상세에서 확인해 주세요.', url);
    default:
      return withLink('반품 소식이 있습니다', '주문 상세에서 확인해 주세요.', url);
  }
}

/** 문자 본문: d5 §9.1 4190의 `[피켓]` 머리 + 제목 + 줄바꿈 + 본문 */
export const smsBodyOf = (msg: NoticeMessage): string => smsText(withoutLinks(`[피켓] ${msg.title.replace(/^\[피켓\] /, '')}`) + `\n${withoutLinks(msg.body)}`);

/** 소명 요청 문자. 링크는 문자에 넣지 않으므로 어디서 답하는지 말로 적는다. 사유는 적지 않는다(다른 사람이 볼 수 있다) */
export const fraudSmsBodyOf = (kind: FanNoticeKind, vars: Vars): string => `${smsBodyOf(messageOf(kind, vars))}\n피켓 누리집에 로그인해 마이페이지의 소명에서 답할 수 있습니다.`;

/**
 * 예매 확정 문자 대체 본문(notify §4.8·§4.10.2). 90바이트 SMS를 목표로 하고 넘으면 LMS다.
 * 좌석·금액·예매번호·링크·개인정보를 넣지 않는다. 공연명은 공개 정보라 싣는다.
 */
export const bookingSmsBodyOf = (vars: Vars): string => {
  const production = (typeof vars.productionName === 'string' ? smsText(withoutLinks(vars.productionName)).trim() : '') || '공연';
  return `피켓: ${production} 예매가 확정되었습니다. 자세한 내용은 마이 티켓에서 확인하세요.`;
};

/**
 * 회차 취소 확정 문자 대체 본문(notify §4.19). 관제에서 검토한 문안(ops-svc 카탈로그 EVENT_CANCELLATION_CONFIRMED ko의 문자 대체)과 같은 글이다.
 * 90바이트 SMS를 목표로 하고 넘으면 LMS다. 취소 사유·금액·좌석·링크는 넣지 않는다
 */
export const cancellationSmsBodyOf = (vars: Vars): string => {
  const { 공연명, 회차일시 } = orderTemplateVariables(vars);
  return `피켓: ${smsText(공연명).trim() || '공연'} ${회차일시} 회차 취소. 환불은 결제 수단으로 처리됩니다.`;
};

/** 알림톡 템플릿 변수(§4.10.2). 템플릿의 `#{공연명}`·`#{회차일시}`와 이름이 같아야 한다. 좌석·금액·예매번호·링크는 넣지 않는다 */
export const orderTemplateVariables = (vars: Vars): { 공연명: string; 회차일시: string } => ({
  공연명: (typeof vars.productionName === 'string' ? withoutLinks(vars.productionName) : '') || '공연',
  회차일시: kstText(typeof vars.eventStartsAt === 'string' ? vars.eventStartsAt : undefined),
});

/** 국내 SMS/LMS를 가르는 바이트 수. Solapi·통신사 기준에 맞춰 ASCII 1바이트, 한글 등 BMP 글자 2바이트, 그 밖 3바이트로 센다 */
export const smsByteLength = (body: string): number => {
  let n = 0;
  for (const ch of body) {
    const cp = ch.codePointAt(0)!;
    n += cp <= 0x7f ? 1 : cp <= 0xffff ? 2 : 3;
  }
  return n;
};
export const smsChannelOf = (body: string): 'SMS' | 'LMS' => (smsByteLength(body) <= SMS_TARGET_BYTES ? 'SMS' : 'LMS');

/**
 * E.164(`+821012345678`)를 Solapi 국내 표기(`01012345678`)로 바꾼다(notify §4.8, ADR-0387).
 * 국내 번호가 아니면 null이다. 해외 번호는 이메일·웹 푸시만 보낸다.
 */
export function domesticPhoneOf(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const compact = raw.replace(/[\s()-]/g, '');
  let digits: string;
  if (compact.startsWith('+82')) digits = `0${compact.slice(3)}`;
  else if (compact.startsWith('82') && compact.length >= 11) digits = `0${compact.slice(2)}`;
  else digits = compact;
  if (!/^0\d{8,10}$/.test(digits)) return null;
  return digits;
}

/** 등록 시각(ISO 8601)을 KST 'YYYY-MM-DD HH:mm'으로. 읽지 못하면 '방금' */
function kstMinuteText(iso: string | undefined): string {
  const ms = iso ? Date.parse(iso) : Number.NaN;
  if (!Number.isFinite(ms)) return '방금';
  return kstText(iso);
}

/** 한국 날짜(2026년 12월 27일). 읽지 못하면 '최근'이다(알림 작업이 던져 보내지 못하는 것보다 낫다) */
function kstDateText(iso: string | undefined): string {
  const ms = iso ? Date.parse(iso) : Number.NaN;
  if (!Number.isFinite(ms)) return '최근';
  const [y, m, d] = new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10).split('-').map(Number);
  return `${y}년 ${m}월 ${d}일`;
}

/** 알림톡 템플릿에 넣는 KST 표기. 시각을 읽지 못하면 빈 글자다 */
function kstText(iso: string | undefined): string {
  const ms = iso ? Date.parse(iso) : Number.NaN;
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms + 9 * 60 * 60 * 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
}

/** 21:00:00 이상 08:00:00 미만 KST. 한국은 서머타임이 없어 UTC+9로 계산한다 */
export function isNightKst(nowMs: number): boolean {
  const kstHour = new Date(nowMs + 9 * 60 * 60 * 1000).getUTCHours();
  return kstHour >= 21 || kstHour < 8;
}

/** 지금이 밤이면 다음 아침 8시(KST), 낮이면 지금. 시각을 미리 잡을 수 있는 안내에 쓴다(notify §7.2) */
export function daytimeKst(nowMs: number): number {
  if (!isNightKst(nowMs)) return nowMs;
  const HOUR = 3_600_000;
  const kst = nowMs + 9 * HOUR;
  const today8 = Math.floor(kst / (24 * HOUR)) * 24 * HOUR + 8 * HOUR;
  return (kst < today8 ? today8 : today8 + 24 * HOUR) - 9 * HOUR;
}

/** 광고는 08:00~20:59:59 KST에만 보낸다. 비광고는 밤에도 보낸다(notify §7.2·§7.3) */
export function isAdSendAllowed(kind: string, nowMs: number): boolean {
  return kind !== 'AD' || !isNightKst(nowMs);
}

/** 구독 주소를 중복 키에 넣을 짧은 값으로 바꾼다. 주소 원문(개인 브라우저 식별자)을 키·원장에 남기지 않으려고 해시한다 */
export function subscriptionKeyOf(endpoint: string): string {
  return createHash('sha256').update(endpoint, 'utf8').digest('base64url');
}

/** 한 번 누름 수신 거부 토큰: base64url(신청 ID ASCII ‖ HMAC-SHA256(키, ID) 앞 16바이트) */
export function optOutTokenFor(subscriptionId: string, key: string): string {
  const mac = createHmac('sha256', Buffer.from(key, 'base64url')).update(subscriptionId, 'utf8').digest().subarray(0, 16);
  return Buffer.concat([Buffer.from(subscriptionId, 'utf8'), mac]).toString('base64url');
}

/** 광고 수신 거부 토큰: 계정 ID를 신청 ID와 섞이지 않는 말머리(ad:)와 함께 서명한다. 힘은 '그 계정의 광고 수신 동의 지우기'뿐이다 */
export function adOptOutTokenFor(accountId: string, key: string): string {
  const head = Buffer.concat([AD_TOKEN_HEAD, Buffer.from(accountId.replaceAll('-', ''), 'hex')]);
  return Buffer.concat([head, optOutMac(head, key)]).toString('base64url');
}

/** 광고 수신 거부 토큰이면 계정 ID, 아니면 null */
export function readAdOptOutToken(token: string, key: string): string | null {
  const head = readSigned(token, key);
  if (head === null || head.length !== AD_TOKEN_HEAD.length + 16 || !head.subarray(0, AD_TOKEN_HEAD.length).equals(AD_TOKEN_HEAD)) return null;
  return head.subarray(AD_TOKEN_HEAD.length).toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

/** 알림 안에 누를 수 있는 버튼을 보이는 푸시 서비스(크롬 계열·엣지). 파이어폭스와 사파리는 버튼을 보이지 않아 광고 웹 푸시를 보내지 않는다 */
export const adPushAllowed = (service: PushService): boolean => service === 'FCM' || service === 'WNS';

/**
 * 수신 거부 토큰을 읽어 신청 ID를 돌려준다. 서명(HMAC 앞 16바이트)이 맞을 때만 통과한다.
 * 길이·꼴이 틀리거나 서명이 다르면 null이다. 서명 비교는 timingSafeEqual로 해 시간 차이를 없앤다.
 */
export function readOptOutToken(token: string, key: string): string | null {
  const id = readSigned(token, key)?.toString('utf8') ?? null;
  return id !== null && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

const optOutMac = (head: Buffer, key: string): Buffer => createHmac('sha256', Buffer.from(key, 'base64url')).update(head).digest().subarray(0, 16);

/** 서명이 맞는 토큰의 앞부분(뒤 16바이트가 서명) */
function readSigned(token: string, key: string): Buffer | null {
  let raw: Buffer;
  try {
    raw = Buffer.from(token, 'base64url');
  } catch {
    return null;
  }
  if (raw.length < 16 || raw.length > 80) return null;
  const head = raw.subarray(0, raw.length - 16);
  const got = raw.subarray(raw.length - 16);
  return timingSafeEqual(got, optOutMac(head, key)) ? head : null;
}

/** 브라우저 푸시 서비스 네 곳(FCM·Mozilla·Apple·WNS)의 호스트만 받는다. 주소를 임의 서버로 돌리지 못하게 한다 */
const hostAllowed = (host: string): boolean =>
  host === 'fcm.googleapis.com' ||
  host === 'push.services.mozilla.com' ||
  host.endsWith('.push.services.mozilla.com') ||
  host === 'web.push.apple.com' ||
  host.endsWith('.push.apple.com') ||
  host.endsWith('.notify.windows.com') ||
  host === 'notify.windows.com';

export function pushServiceOf(host: string): PushService {
  if (host === 'fcm.googleapis.com') return 'FCM';
  if (host === 'push.services.mozilla.com' || host.endsWith('.push.services.mozilla.com')) return 'MOZILLA';
  if (host === 'web.push.apple.com' || host.endsWith('.push.apple.com')) return 'APPLE';
  return 'WNS';
}

export interface PushEndpointParts {
  endpoint: string;
  service: PushService;
  host: string;
}

/** 등록 때 주소 검사(https·443·사용자 정보 없음·허용 호스트). IP 해석 검사는 부르는 쪽이 한다 */
export function checkPushEndpoint(raw: string): PushEndpointParts {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FanNotifyProblem('PUSH_SERVICE_NOT_ALLOWED', '구독 주소가 URL이 아닙니다');
  }
  if (raw.length > 1024) throw new FanNotifyProblem('PUSH_SERVICE_NOT_ALLOWED', '구독 주소가 1,024자를 넘습니다');
  if (url.protocol !== 'https:') throw new FanNotifyProblem('PUSH_SERVICE_NOT_ALLOWED', '구독 주소는 https여야 합니다');
  if (url.port !== '' && url.port !== '443') throw new FanNotifyProblem('PUSH_SERVICE_NOT_ALLOWED', '구독 주소는 443 포트만 됩니다');
  if (url.username || url.password) throw new FanNotifyProblem('PUSH_SERVICE_NOT_ALLOWED', '구독 주소에 사용자 정보가 있습니다');
  const host = url.hostname.toLowerCase();
  if (isIP(host.replace(/^\[|\]$/g, '')) !== 0) throw new FanNotifyProblem('PUSH_SERVICE_NOT_ALLOWED', '구독 주소에 IP를 그대로 쓸 수 없습니다');
  if (!hostAllowed(host)) throw new FanNotifyProblem('PUSH_SERVICE_NOT_ALLOWED', `푸시 서비스 허용 목록 밖입니다: ${host}`);
  return { endpoint: raw, host, service: pushServiceOf(host) };
}

export interface PushKeys {
  p256dh: string;
  auth: string;
}

/** p256dh는 65바이트 비압축 P-256 점(04로 시작)이고 곡선 위에 있어야 하며, auth는 16바이트 */
export function checkPushKeys(keys: PushKeys): PushKeys {
  let p: Buffer;
  let a: Buffer;
  try {
    p = Buffer.from(keys.p256dh, 'base64url');
    a = Buffer.from(keys.auth, 'base64url');
  } catch {
    throw new FanNotifyProblem('PUSH_KEY_INVALID', '구독 키가 base64url이 아닙니다');
  }
  if (p.length !== 65 || p[0] !== 4) throw new FanNotifyProblem('PUSH_KEY_INVALID', 'p256dh는 65바이트 비압축 P-256 점이어야 합니다');
  try {
    // 곡선 밖의 점이면 던진다. 받아 두면 보낼 때마다 암호화가 실패해 그 구독의 알림이 모두 DEAD가 된다
    ECDH.convertKey(p, 'prime256v1');
  } catch {
    throw new FanNotifyProblem('PUSH_KEY_INVALID', 'p256dh가 P-256 곡선 위의 점이 아닙니다');
  }
  if (a.length !== 16) throw new FanNotifyProblem('PUSH_KEY_INVALID', 'auth는 16바이트여야 합니다');
  return keys;
}

export const newId = (): string => randomUUID();
