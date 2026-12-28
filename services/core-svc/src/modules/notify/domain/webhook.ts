// 파트너 웹훅 도메인(BUILD_ORDER BAT-610 서버 잔여, FR-025, ADR-0053·0109, docs/features/notify.md §9).
// 웹훅은 파트너 서버로 사건(주문 확정·취소, 공연 취소 등)을 우리가 밀어 보내는 통로다.
// 이 파일은 저장 모양, 응답 모양, 주소 규칙, 서명, 재시도 간격, 실패한 엔드포인트를 닫는 규칙을 정한다.
// 저장·발송은 포트(ports.ts) 뒤에 있고, 실제 HTTPS 전송은 발송기 어댑터가 맡는다.
import { createHmac, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';

export class WebhookProblem extends Error {
  constructor(
    readonly type: string,
    readonly status: number,
    readonly title: string,
  ) {
    super(title);
    this.name = 'WebhookProblem';
  }
}

export type WebhookEventType = 'order.confirmed' | 'order.cancelled' | 'event.sold_out' | 'event.cancelled' | 'event.postponed' | 'statement.notified' | 'payout.completed' | 'payout.failed';
/** 파트너가 콘솔에서 보내 보는 시험 웹훅. 구독과 상관없이 가고, 한 번만 보내며, 실패해도 주소를 끄거나 알리지 않는다 */
export const WEBHOOK_TEST_EVENT = 'webhook.test';
export type WebhookStatus = 'ACTIVE' | 'DISABLED';
export type WebhookDisabledReason = 'PARTNER' | 'FAILING' | null;
export type DeliveryStatus = 'PENDING' | 'RETRYING' | 'SUCCEEDED' | 'DEAD';

export interface WebhookEndpointRecord {
  endpointId: string;
  promoterId: string;
  url: string;
  eventTypes: WebhookEventType[];
  status: WebhookStatus;
  disabledReason: WebhookDisabledReason;
  /** 실제 서명 비밀. 목록·응답에는 원문을 싣지 않는다 */
  secret: string;
  previousSecret: string | null;
  secretIssuedAt: Date;
  previousSecretValidUntil: Date | null;
  version: number;
}

export interface WebhookEndpointView {
  endpointId: string;
  url: string;
  eventTypes: WebhookEventType[];
  status: WebhookStatus;
  disabledReason: WebhookDisabledReason;
  secretIssuedAt: string;
  previousSecretValidUntil: string | null;
  version: number;
}

export interface WebhookDeliveryRecord {
  deliveryId: string;
  endpointId: string;
  webhookId: string;
  eventType: string;
  status: DeliveryStatus;
  attemptCount: number;
  lastHttpStatus: number | null;
  lastError: string | null;
  nextAttemptAt: Date | null;
  createdAt: Date;
  finishedAt: Date | null;
  /** thin 본문({type, timestamp, data}). 다시 보내도 같은 값을 쓴다 */
  payload: Record<string, unknown>;
}

export interface WebhookDeliveryView {
  deliveryId: string;
  webhookId: string;
  eventType: string;
  status: DeliveryStatus;
  attemptCount: number;
  lastHttpStatus: number | null;
  lastError: string | null;
  nextAttemptAt: string | null;
  createdAt: string;
  finishedAt: string | null;
}

const bad = (type: string, title: string): WebhookProblem => new WebhookProblem(type, 400, title);
export const webhookUrlNotAllowed = (title: string): WebhookProblem => bad('webhook-url-not-allowed', title);
const preconditionRequired = () => new WebhookProblem('precondition-required', 428, '고칠 판(If-Match)을 보내 주세요');
const preconditionFailed = () => new WebhookProblem('precondition-failed', 412, '다른 사람이 먼저 고쳤습니다');
const rotationTooSoon = () => new WebhookProblem('rotation-too-soon', 409, '비밀을 너무 자주 바꿀 수 없습니다');
const redeliveryConflict = () => new WebhookProblem('webhook-delivery-not-redeliverable', 409, '지금은 다시 보낼 수 없습니다');

const endpointDisabled = () => new WebhookProblem('webhook-endpoint-disabled', 409, '꺼진 웹훅으로는 보낼 수 없습니다');
const testTooSoon = () => new WebhookProblem('webhook-test-too-soon', 409, '시험 웹훅은 1분에 한 번 보낼 수 있습니다');

/** 받는 서버의 응답을 받지 못한 까닭의 분류(openapi WebhookDelivery.lastError) */
export type WebhookTransportErrorCode = 'URL_NOT_ALLOWED' | 'DNS_FAILED' | 'DNS_BLOCKED' | 'TIMEOUT' | 'TLS' | 'CONNECTION' | 'RESPONSE_TOO_LARGE';
export class WebhookTransportError extends Error {
  constructor(
    readonly code: WebhookTransportErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'WebhookTransportError';
  }
}

const PRIVATE_HOST = /^(localhost|.*\.localhost|.*\.local|.*\.internal|metadata\.google\.internal)$/i;
const NUMERIC_HOST = /^\d+$/;

/**
 * 등록·고치기 때 보는 주소 규칙. https·443 포트만 받고, IP 주소와 사설·루프백 이름은 거절한다.
 * 이 검사는 우리가 파트너 대신 사내망을 찌르지 않게(SSRF) 하는 첫 그물이다.
 * 이름이 사설 IP로 풀리는지는 Webhooks가 등록 때, 발송기가 보낼 때마다 본다.
 */
export function checkWebhookUrl(value: string): void {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw webhookUrlNotAllowed('주소 모양이 맞지 않습니다');
  }
  if (url.protocol !== 'https:') throw webhookUrlNotAllowed('https 주소만 등록할 수 있습니다');
  if (url.port !== '' && url.port !== '443') throw webhookUrlNotAllowed('443 포트만 받습니다');
  if (url.username || url.password) throw webhookUrlNotAllowed('주소에 사용자 정보를 넣을 수 없습니다');
  const host = url.hostname.toLowerCase();
  if (isIP(host.replace(/^\[|\]$/g, '')) !== 0 || NUMERIC_HOST.test(host)) throw webhookUrlNotAllowed('IP 주소를 그대로 쓴 주소는 등록할 수 없습니다');
  if (PRIVATE_HOST.test(host)) throw webhookUrlNotAllowed('사설·루프백 주소로는 보낼 수 없습니다');
}

const SECRET_PREFIX = 'whsec_';
export const newWebhookSecret = (): string => `${SECRET_PREFIX}${randomBytes(32).toString('base64')}`;

/** 서명 키는 비밀 글자가 아니라 whsec_ 뒤를 base64로 푼 바이트다. 받는 쪽이 쓰는 Standard Webhooks 라이브러리가 그렇게 푼다 */
const signingKeyOf = (secret: string): Buffer => Buffer.from(secret.slice(SECRET_PREFIX.length), 'base64');

/** Standard Webhooks 서명: v1, + base64(HMAC-SHA256(키, `${id}.${timestamp}.${본문}`)). 비밀 교체 중이면 공백으로 잇는다. */
export function webhookSignature(secrets: readonly string[], id: string, timestamp: number, body: string): string {
  const content = `${id}.${timestamp}.${body}`;
  return secrets.map((secret) => `v1,${createHmac('sha256', signingKeyOf(secret)).update(content).digest('base64')}`).join(' ');
}

/** 처음 보낸 뒤 1분·5분·30분·2시간·6시간·12시간 [가정](docs/features/notify.md §9). 다 보내면 DEAD다. */
export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000, 6 * 60 * 60_000, 12 * 60 * 60_000] as const;

/** 다음 재시도까지 남은 시간. null이면 더 보내지 않고 DEAD다. */
export function retryDelayMs(attemptCount: number): number | null {
  return RETRY_DELAYS_MS[attemptCount - 1] ?? null;
}

/** 계속 실패하는 엔드포인트 판정: 5일 [가정] 동안 성공 없이 DEAD 50건 [가정]을 넘으면 DISABLED(FAILING). */
export const FAILING_WINDOW_MS = 5 * 24 * 60 * 60 * 1000;
export const FAILING_DEAD_THRESHOLD = 50;

/**
 * DEAD 발송이 충분히 쌓였고(50건 이상) 마지막 성공이 5일보다 오래됐는지 본다.
 * 성공이 한 번도 없으면 마지막 성공 시각은 null이라 기간을 볼 수 없으므로, 문턱만 넘으면 닫는다.
 * 닫힌 엔드포인트는 파트너가 고칠 때까지 발송을 만들지 않는다.
 */
export function shouldDisableEndpoint(now: Date, lastSuccessAt: Date | null, deadCount: number): boolean {
  if (deadCount < FAILING_DEAD_THRESHOLD) return false;
  return lastSuccessAt === null || now.getTime() - lastSuccessAt.getTime() > FAILING_WINDOW_MS;
}

/** 지금 유효한 비밀들. 교체 유예(previousSecretValidUntil)가 남았으면 옛 비밀로도 함께 서명한다 */
export const activeSecrets = (e: WebhookEndpointRecord, now: Date): string[] =>
  e.previousSecret && e.previousSecretValidUntil && e.previousSecretValidUntil.getTime() > now.getTime() ? [e.secret, e.previousSecret] : [e.secret];


/** 저장 모양을 응답 모양으로 바꾼다. 비밀 원문은 빼고 발급 시각·교체 유예 끝만 싣는다 */
export function endpointView(e: WebhookEndpointRecord): WebhookEndpointView {
  return {
    endpointId: e.endpointId,
    url: e.url,
    eventTypes: e.eventTypes,
    status: e.status,
    disabledReason: e.disabledReason,
    secretIssuedAt: e.secretIssuedAt.toISOString(),
    previousSecretValidUntil: e.previousSecretValidUntil?.toISOString() ?? null,
    version: e.version,
  };
}

export function deliveryView(d: WebhookDeliveryRecord): WebhookDeliveryView {
  return {
    deliveryId: d.deliveryId,
    webhookId: d.webhookId,
    eventType: d.eventType,
    status: d.status,
    attemptCount: d.attemptCount,
    lastHttpStatus: d.lastHttpStatus,
    lastError: d.lastError,
    nextAttemptAt: d.nextAttemptAt?.toISOString() ?? null,
    createdAt: d.createdAt.toISOString(),
    finishedAt: d.finishedAt?.toISOString() ?? null,
  };
}

/** If-Match의 강한 ETag(`"7"`)만 받는다. 없으면 428, 모양이 틀리면 412다(약한 ETag·와일드카드는 받지 않는다) */
export function parseIfMatch(value: string | undefined): number {
  if (value === undefined) throw preconditionRequired();
  const m = /^"(\d+)"$/.exec(value.trim());
  if (!m) throw preconditionFailed();
  return Number(m[1]);
}

/** 비밀 재발급의 결과 참조. 비밀은 적지 않고 발급 시각만 적어, 그 뒤 또 바뀌었는지 본다(ADR-0616 결정 3) */
export const rotationRef = (record: Pick<WebhookEndpointRecord, 'secretIssuedAt'>): string => record.secretIssuedAt.toISOString();

export { bad, endpointDisabled, preconditionFailed, rotationTooSoon, redeliveryConflict, testTooSoon };
