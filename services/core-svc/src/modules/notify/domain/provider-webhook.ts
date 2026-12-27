// F-06-6 GAT-250 대행사 결과 웹훅의 순수 검증·분류. SNS 서명은 인증서를 비동기로 받아 확인한다.
// 실제 인증서·대행사에 닿지 않는다(해석기 주입). 정본: docs/features/notify.md §4.4·§10·§11, 계획 §3.4.
import { createHmac, createVerify, timingSafeEqual } from 'node:crypto';
import type { ProviderStatus } from './fan-notify.js';

export type ProviderEventKind = 'BOUNCE' | 'COMPLAINT' | 'DELIVERY' | 'SMS_DELIVERED' | 'SMS_FAILED';
export interface ProviderEvent {
  kind: ProviderEventKind;
  providerMessageId: string | null;
}
export type ProviderWebhookCode =
  | 'SIGNATURE'
  | 'TOPIC'
  | 'CERT_HOST'
  | 'STALE'
  | 'MALFORMED'
  | 'TOO_LARGE'
  | 'SUBSCRIPTION_CONFIRMATION';
/** 서명까지 맞은 SNS 구독 확인의 토픽·확인 토큰. 운영자가 `aws sns confirm-subscription`에 쓴다(ADR-0420 결정 5) */
export interface SnsSubscriptionPending {
  readonly topicArn: string;
  readonly token: string;
}
export class ProviderWebhookError extends Error {
  /** 토픽·인증서 주소·시각·서명이 모두 맞은 SubscriptionConfirmation이고 Token이 빈 글자가 아닐 때만 있다 */
  readonly subscription?: SnsSubscriptionPending;
  constructor(readonly code: ProviderWebhookCode, message: string, subscription?: SnsSubscriptionPending) {
    super(message);
    this.name = 'ProviderWebhookError';
    if (subscription) this.subscription = subscription;
  }
}

export const PROVIDER_EVENTS_METRIC = 'notify_provider_events_total';
export const PROVIDER_EVENTS_LABELS = ['provider', 'kind', 'result'] as const;
export const PROVIDER_REJECTED_METRIC = 'notify_provider_webhook_rejected_total';
export const PROVIDER_REJECTED_LABELS = ['provider', 'reason'] as const;

/** SES SNS 웹훅 본문 상한 256KiB(notify §4.9.3, 소유자 결정 2026-12-03). 공개 입구는 이 값으로 해석 전에 413, 여기는 두 번째 겹이다 */
export const SNS_WEBHOOK_MAX_BYTES = 256 * 1024;
/** Solapi 웹훅 본문 상한 32KiB(notify §4.9.3, 소유자 결정 2026-12-03). 공개 입구는 이 값으로 해석 전에 413, 여기는 두 번째 겹이다 */
export const SOLAPI_WEBHOOK_MAX_BYTES = 32 * 1024;
const MAX_AGE_MS = 60 * 60 * 1_000;
const MAX_FUTURE_MS = 5 * 60 * 1_000;
const HMAC_TOLERANCE_MS = 5 * 60 * 1_000;

export interface SnsVerifyOptions {
  allowedTopicArn: string;
  certHost: string;
  nowMs: number;
  certResolver: (url: string) => Promise<string>;
  maxAgeMs?: number;
  maxBytes?: number;
}

interface SnsShape {
  Type?: unknown;
  MessageId?: unknown;
  TopicArn?: unknown;
  Subject?: unknown;
  Message?: unknown;
  Timestamp?: unknown;
  SignatureVersion?: unknown;
  SigningCertURL?: unknown;
  Signature?: unknown;
  SubscribeURL?: unknown;
  Token?: unknown;
}

const bad = (code: ProviderWebhookCode, message: string): never => {
  throw new ProviderWebhookError(code, message);
};

/**
 * SNS 서명 문자열(AWS 규격). 구독 확인은 Message·MessageId·SubscribeURL·Timestamp·Token·TopicArn·Type 차례이고,
 * Token이 글자로 없으면 그 줄을 빼고 만든다(ADR-0420 결정 5). Notification은 Subject가 있으면 넣는다.
 */
const canonical = (m: SnsShape, type: string): string => {
  const parts: string[] = ['Message', String(m.Message), 'MessageId', String(m.MessageId)];
  if (type === 'SubscriptionConfirmation') {
    parts.push('SubscribeURL', String(m.SubscribeURL), 'Timestamp', String(m.Timestamp));
    if (typeof m.Token === 'string') parts.push('Token', m.Token);
  } else {
    if (m.Subject !== undefined) parts.push('Subject', String(m.Subject));
    parts.push('Timestamp', String(m.Timestamp));
  }
  parts.push('TopicArn', String(m.TopicArn), 'Type', type);
  return `${parts.join('\n')}\n`;
};

const parseJson = (text: string, message: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return bad('MALFORMED', message);
  }
};

const snsShapeOf = (rawBody: string): SnsShape => {
  const parsed = parseJson(rawBody, 'SNS 본문이 JSON이 아닙니다');
  if (parsed === null || typeof parsed !== 'object') return bad('MALFORMED', 'SNS 본문이 객체가 아닙니다');
  return parsed as SnsShape;
};

/** 인증서를 받으러 가도 되는 주소인가: https, 정한 호스트, 기본 포트, SNS 인증서 경로 */
const allowedCertUrlOf = (raw: unknown, certHost: string): string => {
  if (typeof raw !== 'string') return bad('CERT_HOST', 'SNS 인증서 주소가 없습니다');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return bad('CERT_HOST', 'SNS 인증서 주소가 URL이 아닙니다');
  }
  const isDefaultPort = url.port === '' || url.port === '443';
  const isSnsCertPath = /^\/SimpleNotificationService-[A-Za-z0-9_-]+\.pem$/.test(url.pathname);
  if (url.protocol !== 'https:' || url.hostname !== certHost || !isDefaultPort || !isSnsCertPath) return bad('CERT_HOST', '허용하지 않은 SNS 인증서 주소입니다');
  return raw;
};

const assertFreshTimestamp = (raw: unknown, o: Pick<SnsVerifyOptions, 'nowMs' | 'maxAgeMs'>): void => {
  const ts = typeof raw === 'string' ? Date.parse(raw) : Number.NaN;
  if (!Number.isFinite(ts)) bad('MALFORMED', 'SNS Timestamp가 올바르지 않습니다');
  if (o.nowMs - ts > (o.maxAgeMs ?? MAX_AGE_MS)) bad('STALE', 'SNS 메시지가 너무 오래되었습니다');
  if (ts - o.nowMs > MAX_FUTURE_MS) bad('STALE', 'SNS 메시지 시각이 미래입니다');
};

const snsSignatureOf = (m: SnsShape): { value: string; algo: 'RSA-SHA1' | 'RSA-SHA256' } => {
  if (typeof m.Signature !== 'string' || m.Signature === '') return bad('SIGNATURE', 'SNS 서명이 없습니다');
  if (m.SignatureVersion === '1') return { value: m.Signature, algo: 'RSA-SHA1' };
  if (m.SignatureVersion === '2') return { value: m.Signature, algo: 'RSA-SHA256' };
  return bad('MALFORMED', 'SNS SignatureVersion이 올바르지 않습니다');
};

const isSignedBy = (cert: string, signature: { value: string; algo: string }, m: SnsShape, type: string): boolean => {
  try {
    return createVerify(signature.algo).update(canonical(m, type), 'utf8').verify(cert, signature.value, 'base64');
  } catch {
    return false;
  }
};

/**
 * SNS Notification 서명을 인증서까지 기다려 확인한다. SubscriptionConfirmation은 서명 확인 뒤에도 자동 승인하지 않고
 * (SubscribeURL을 부르지 않는다), 평문 Message를 풀기 전에 SUBSCRIPTION_CONFIRMATION으로 거절하며 토픽·토큰을 오류에 싣는다.
 */
export async function verifySnsNotification(rawBody: string, o: SnsVerifyOptions): Promise<{ topicArn: string; message: unknown }> {
  if (Buffer.byteLength(rawBody, 'utf8') > (o.maxBytes ?? SNS_WEBHOOK_MAX_BYTES)) return bad('TOO_LARGE', 'SNS 본문이 너무 큽니다');
  const m = snsShapeOf(rawBody);
  const type = typeof m.Type === 'string' ? m.Type : '';
  if (!type) return bad('MALFORMED', 'SNS Type이 없습니다');
  if (typeof m.TopicArn !== 'string' || m.TopicArn !== o.allowedTopicArn) return bad('TOPIC', '허용하지 않은 SNS 토픽입니다');
  const certUrl = allowedCertUrlOf(m.SigningCertURL, o.certHost);
  assertFreshTimestamp(m.Timestamp, o);
  const signature = snsSignatureOf(m);
  let cert: string;
  try {
    cert = await o.certResolver(certUrl);
  } catch {
    return bad('CERT_HOST', 'SNS 인증서를 읽지 못했습니다');
  }
  if (!isSignedBy(cert, signature, m, type)) return bad('SIGNATURE', 'SNS 서명이 맞지 않습니다');
  // 구독 확인의 Message는 평문이다. JSON으로 풀기 전에 가르고, 운영자 확인에 쓸 토큰은 여기까지 검증된 것만 싣는다
  if (type === 'SubscriptionConfirmation') {
    const token = typeof m.Token === 'string' && m.Token !== '' ? m.Token : undefined;
    throw new ProviderWebhookError('SUBSCRIPTION_CONFIRMATION', 'SNS 구독 확인은 자동 승인하지 않습니다', token ? { topicArn: m.TopicArn, token } : undefined);
  }
  if (typeof m.Message !== 'string') return bad('MALFORMED', 'SNS Message가 없습니다');
  const message = parseJson(m.Message, 'SNS Message가 JSON이 아닙니다');
  if (type !== 'Notification') return bad('MALFORMED', '지원하지 않는 SNS 메시지 종류입니다');
  return { topicArn: m.TopicArn, message };
}

interface SesMessage {
  eventType?: unknown;
  notificationType?: unknown;
  mail?: { messageId?: unknown; timestamp?: unknown };
  bounce?: { bounceType?: unknown; timestamp?: unknown };
  complaint?: { complaintFeedbackType?: unknown; timestamp?: unknown };
  reject?: { reason?: unknown };
  deliveryDelay?: { delayType?: unknown; timestamp?: unknown };
  delivery?: { timestamp?: unknown };
}

/** eventType이 정본이고 notificationType은 옛 알림 호환이다 */
const sesEventTypeOf = (m: SesMessage): string => {
  if (typeof m.eventType === 'string') return m.eventType;
  return typeof m.notificationType === 'string' ? m.notificationType : '';
};
const sesMessageIdOf = (m: SesMessage): string | null => (typeof m.mail?.messageId === 'string' ? m.mail.messageId : null);

/** SES configuration set 이벤트 */
export function sesEventOf(message: unknown): ProviderEvent | null {
  if (message === null || typeof message !== 'object') return null;
  const m = message as SesMessage;
  const type = sesEventTypeOf(m);
  const kind = type === 'Bounce' ? 'BOUNCE' : type === 'Complaint' ? 'COMPLAINT' : type === 'Delivery' ? 'DELIVERY' : null;
  if (!kind) return null;
  return { kind, providerMessageId: sesMessageIdOf(m) };
}

/**
 * Solapi 결과 웹훅 서명(X-Solapi-Signature)을 검증한다.
 * 서명 키는 SHA1(secret)의 소문자 hex 문자열이고, HMAC-SHA256은 `<t>.<원문 본문>` 바이트에 건다.
 * t는 unix 초이며 5분 밖이면 거절한다. 비교는 상수 시간이고 오류에 비밀을 싣지 않는다.
 * 본문은 32KiB를 넘으면 받지 않는다(notify §4.9.3, 소유자 결정 2026-12-03).
 */
export function verifyProviderWebhook(
  input: { rawBody: Buffer; signature: string | undefined; eventName?: string | undefined },
  o: { secret: string; nowMs: number; toleranceMs?: number; maxBytes?: number },
): void {
  if (input.rawBody.length > (o.maxBytes ?? SOLAPI_WEBHOOK_MAX_BYTES)) bad('TOO_LARGE', 'Solapi 본문이 너무 큽니다');
  if (input.eventName !== undefined && input.eventName !== 'SINGLE-REPORT') bad('MALFORMED', 'Solapi 이벤트 이름이 SINGLE-REPORT가 아닙니다');
  const parts = new Map<string, string>();
  for (const piece of (input.signature ?? '').split(',')) {
    const eq = piece.indexOf('=');
    if (eq <= 0) continue;
    parts.set(piece.slice(0, eq).trim(), piece.slice(eq + 1).trim());
  }
  const tText = parts.get('t') ?? '';
  if (!/^\d+$/.test(tText)) bad('MALFORMED', '웹훅 서명 시각이 없거나 숫자가 아닙니다');
  const t = Number(tText);
  if (!Number.isSafeInteger(t) || Math.abs(o.nowMs - t * 1_000) > (o.toleranceMs ?? HMAC_TOLERANCE_MS)) bad('STALE', '웹훅 시각이 허용 범위 밖입니다');
  const v1 = parts.get('v1') ?? '';
  if (!/^[0-9a-f]{64}$/i.test(v1)) bad('MALFORMED', '웹훅 서명 모양이 올바르지 않습니다');
  // o.secret은 비밀 넣는 절차에서 이미 SHA1(secret) hex로 바꿔 저장한 값이다(notify §4.9.3). 그대로 HMAC 키로 쓴다
  const want = createHmac('sha256', o.secret).update(`${tText}.`).update(input.rawBody).digest();
  const got = Buffer.from(v1, 'hex');
  if (got.length !== want.length || !timingSafeEqual(got, want)) bad('SIGNATURE', '웹훅 서명이 맞지 않습니다');
}

/** Solapi SINGLE-REPORT 배열. statusCode 4000=성공, 5000=실패만 센다. 전화번호·주소는 결과에 싣지 않는다 */
export function solapiEventsOf(payload: unknown): ProviderEvent[] {
  if (!Array.isArray(payload)) return [];
  const out: ProviderEvent[] = [];
  for (const row of payload) {
    if (row === null || typeof row !== 'object') continue;
    const m = row as { statusCode?: unknown; messageId?: unknown };
    const code = statusCodeOf(m.statusCode) ?? '';
    const kind = code === '4000' ? 'SMS_DELIVERED' : code === '5000' ? 'SMS_FAILED' : null;
    if (!kind) continue;
    out.push({ kind, providerMessageId: typeof m.messageId === 'string' ? m.messageId : null });
  }
  return out;
}

// ── F-06-9 제공자 결과 사건(notification_provider_event, ADR-0388) ─────────────────────────────
const PROVIDER_EMAIL_EVENTS = [
  { ses: 'Delivery', status: 'DELIVERED', kind: 'DELIVERY' },
  { ses: 'Bounce', status: 'BOUNCED', kind: 'BOUNCE' },
  { ses: 'Complaint', status: 'COMPLAINED', kind: 'COMPLAINT' },
  { ses: 'Reject', status: 'REJECTED', kind: 'REJECT' },
  { ses: 'DeliveryDelay', status: 'DELAYED', kind: 'DELIVERY_DELAY' },
] as const;

export interface ProviderResultEvent {
  provider: 'ses' | 'solapi';
  providerEventId: string;
  providerMessageId: string | null;
  /** 제공자 사건 종류(SES eventType, Solapi SINGLE-REPORT) */
  eventType: string;
  /** 우리 분류(DELIVERY·BOUNCE·COMPLAINT·REJECT·DELIVERY_DELAY·SMS_DELIVERED·SMS_FAILED) */
  kind: string;
  providerStatus: ProviderStatus;
  resultCode: string | null;
  occurredAt: Date;
  /** Solapi 응답의 type으로 가른 실제 채널(ATA·ATL → ALIMTALK, SMS·LMS → SMS·LMS) */
  actualChannel?: 'ALIMTALK' | 'SMS' | 'LMS';
}

/** 사건이 일어난 시각. 사건별 상세의 시각이 먼저고, 없으면 메일을 보낸 시각이다 */
const sesOccurredAtOf = (m: SesMessage): Date | null => {
  const times = [m.bounce, m.complaint, m.deliveryDelay, m.delivery, m.mail].map((detail) => detail?.timestamp);
  return dateOf(times.find((t) => typeof t === 'string'));
};

const sesResultCodeOf = (type: string, m: SesMessage): string | null => {
  switch (type) {
    case 'Bounce':
      return textOf(m.bounce?.bounceType);
    case 'Complaint':
      return textOf(m.complaint?.complaintFeedbackType);
    case 'Reject':
      return textOf(m.reject?.reason);
    case 'DeliveryDelay':
      return textOf(m.deliveryDelay?.delayType);
    default:
      return null;
  }
};

/**
 * SES configuration set 이벤트(SNS Message 안의 JSON)를 결과 사건으로 바꾼다.
 * 사건 ID는 SNS MessageId다. 본문·받는 주소는 결과에 싣지 않는다.
 */
export function sesProviderEventOf(message: unknown, snsMessageId: string, receivedAt: Date): ProviderResultEvent | null {
  if (message === null || typeof message !== 'object') return null;
  const m = message as SesMessage;
  const type = sesEventTypeOf(m);
  const found = PROVIDER_EMAIL_EVENTS.find((e) => e.ses === type);
  if (!found) return null;
  const providerMessageId = sesMessageIdOf(m);
  const occurredAt = sesOccurredAtOf(m) ?? receivedAt;
  const id = snsMessageId.trim() !== '' ? snsMessageId : `${providerMessageId ?? 'unknown'}:${type}:${occurredAt.getTime()}`;
  return {
    provider: 'ses',
    providerEventId: id,
    providerMessageId,
    eventType: type,
    kind: found.kind,
    providerStatus: found.status,
    resultCode: sesResultCodeOf(type, m),
    occurredAt,
  };
}

/**
 * Solapi SINGLE-REPORT 배열을 결과 사건으로 바꾼다.
 * 4000=DELIVERED, 1xxx·2xxx=REJECTED, 3xxx·5xxx=FAILED. 2000·3000(접수·발송 중)만 결과가 확정되지 않아 버린다.
 * 사건 ID는 reportId가 있으면 그것, 없으면 messageId·statusCode·dateProcessed를 합친 값이다(개인정보 없음).
 */
export function solapiProviderEventsOf(payload: unknown, receivedAt: Date): ProviderResultEvent[] {
  if (!Array.isArray(payload)) return [];
  const out: ProviderResultEvent[] = [];
  for (const row of payload) {
    if (row === null || typeof row !== 'object') continue;
    const m = row as { statusCode?: unknown; messageId?: unknown; reportId?: unknown; dateProcessed?: unknown; type?: unknown };
    const code = statusCodeOf(m.statusCode);
    if (!code) continue;
    const status = solapiProviderStatusOf(code);
    if (!status) continue;
    const messageId = typeof m.messageId === 'string' ? m.messageId : null;
    const processed = typeof m.dateProcessed === 'string' ? m.dateProcessed : undefined;
    const occurredAt = dateOf(processed) ?? receivedAt;
    const reportId = typeof m.reportId === 'string' && m.reportId.trim() !== '' ? m.reportId : `${messageId ?? 'unknown'}:${code}:${processed ?? occurredAt.getTime()}`;
    const actualChannel = solapiActualChannelOf(m.type);
    out.push({
      provider: 'solapi',
      providerEventId: reportId,
      providerMessageId: messageId,
      eventType: 'SINGLE-REPORT',
      kind: code === '4000' ? 'SMS_DELIVERED' : 'SMS_FAILED',
      providerStatus: status,
      resultCode: code,
      occurredAt,
      ...(actualChannel ? { actualChannel } : {}),
    });
  }
  return out;
}

export function solapiProviderStatusOf(code: string): ProviderStatus | null {
  if (code === '4000') return 'DELIVERED';
  // 2000 정상 접수·3000 이통사 접수는 아직 끝난 결과가 아니다. 나머지 2xxx(2230 잔액 부족, 2062 발신번호 미등록 등)는 플랫폼 오류로 끝난 것이다
  if (code === '2000' || code === '3000') return null;
  if (/^[12]\d{3}$/.test(code)) return 'REJECTED';
  if (/^3\d{3}$/.test(code) || /^5\d{3}$/.test(code)) return 'FAILED';
  return null;
}

/** 잔액이 모자라 보내지 않은 코드(Solapi 상태 코드 표: 접수 1030, 플랫폼 2025·2230) */
export const SOLAPI_BALANCE_CODES: ReadonlySet<string> = new Set(['1030', '2025', '2230']);

/** 접수된 뒤 결과 보고가 잔액 부족이라고 알린 배송. 원장은 SENT지만 나가지 않은 것이 확실해 CS가 다시 보낼 수 있다(notify §4.10.1) */
export const isBalanceRejected = (d: { status: string; providerStatus?: string | null; providerResultCode?: string | null }): boolean =>
  d.status === 'SENT' && d.providerStatus === 'REJECTED' && SOLAPI_BALANCE_CODES.has(d.providerResultCode ?? '');

export function solapiActualChannelOf(type: unknown): 'ALIMTALK' | 'SMS' | 'LMS' | undefined {
  if (typeof type !== 'string') return undefined;
  const t = type.toUpperCase();
  if (t === 'ATA' || t === 'ATL' || t.startsWith('AT')) return 'ALIMTALK';
  if (t === 'LMS' || t === 'MMS') return 'LMS';
  if (t === 'SMS') return 'SMS';
  return undefined;
}

/** SES 영구 반송인가(Permanent). 일시 반송은 CS 건을 열지 않는다 */
export function isPermanentBounce(resultCode: string | null): boolean {
  return typeof resultCode === 'string' && /^permanent/i.test(resultCode);
}

const statusCodeOf = (v: unknown): string | null => (typeof v === 'string' || typeof v === 'number' ? String(v) : null);
const textOf = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, 100) : null);
const dateOf = (v: string | undefined): Date | null => {
  if (!v) return null;
  // Solapi dateProcessed는 시간대가 없는 KST 표기다. 붙여서 읽는다
  const text = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v) ? `${v.replace(' ', 'T')}+09:00` : v;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? new Date(ms) : null;
};
