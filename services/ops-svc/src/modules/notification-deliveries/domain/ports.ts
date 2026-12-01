// F-06-9 CS 다시 보내기·알림 미도달 목록의 ops-svc 쪽 계약(notify §4.10.1, ADR-0389, d5 §7.6).
// core-svc notify 내부 HTTP가 유일한 원천이고, 이 모듈은 권한·재인증·감사·멱등·CS 건만 맡는다.
import type { AuditChain, AuditChainReader } from '../../audit/index.js';

export const NOTIFICATION_DELIVERY_STATUSES = ['PENDING', 'SENT', 'FAILED', 'DEAD', 'EXPIRED'] as const;
export type NotificationDeliveryStatus = (typeof NOTIFICATION_DELIVERY_STATUSES)[number];

/** 다시 보낼 수 있는 배송 상태(notify §4.10.1). SENT·DELIVERED는 받지 않는다 */
export const RESENDABLE_STATUSES: ReadonlySet<string> = new Set(['FAILED', 'DEAD', 'EXPIRED']);

/** 화면이 그리는 한 줄. 서버는 가린 값만 주고 원문 이메일·전화번호·주문 ID는 싣지 않는다 */
export interface NotificationDeliveryItem {
  readonly deliveryId: string;
  readonly kind: string;
  readonly channel: string;
  readonly requestedChannel: string;
  readonly status: string;
  readonly providerStatus: string | null;
  readonly providerResultCode: string | null;
  readonly recipientMasked: string | null;
  readonly attempts: number;
  readonly lastAttemptAt: string;
  readonly resendNo: number;
  readonly orderIdMasked: string;
}

export interface NotificationDeliveryPage {
  readonly items: readonly NotificationDeliveryItem[];
  readonly nextCursor: string | null;
}

export interface NotificationDeliveryListInput {
  readonly status?: string | undefined;
  readonly limit: number;
  readonly cursor?: string | undefined;
}

export type NotificationCoreCode = 'FORBIDDEN' | 'NOT_FOUND' | 'NOT_ALLOWED' | 'INVALID' | 'RATE_LIMITED' | 'UNAVAILABLE' | 'INVALID_QUERY' | 'INVALID_CURSOR';

export class NotificationCoreProblem extends Error {
  constructor(
    readonly code: NotificationCoreCode,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'NotificationCoreProblem';
  }
}

/** core-svc notify 내부 HTTP 포트. 실패는 모두 NotificationCoreProblem으로 온다 */
export interface NotificationDeliveryCore {
  /** POST /internal/v1/notify/resends. 성공은 202 하나다 */
  resend(input: { deliveryId: string; reason: string; actorId: string; actorRole: string; idempotencyKey: string }): Promise<{ status: 'PENDING' }>;
  /** GET /internal/v1/notify/deliveries. 가린 받는 사람만 온다 */
  list(input: NotificationDeliveryListInput): Promise<NotificationDeliveryPage>;
}

/** 알림이 끝내 닿지 않은 건의 CS 건(기한 1영업일 [가정], d5 §7.6). core 발송기가 여는 길과 같은 저장소를 쓴다 */
export interface NotificationUndeliveredCases {
  /** 같은 deliveryId의 열린 건이 있으면 그것을 돌려준다(멱등) */
  ensure(input: { deliveryId: string; nowMs: number }): Promise<{ caseId: string } | undefined>;
}

export const NOTIFICATION_DELIVERIES_CORE = Symbol.for('peaket.ops.notification-deliveries-core');
export const NOTIFICATION_UNDELIVERED_CASES = Symbol.for('peaket.ops.notification-undelivered-cases');

export type NotificationAudit = AuditChain & Partial<Pick<AuditChainReader, 'entriesOfRecord'>>;
