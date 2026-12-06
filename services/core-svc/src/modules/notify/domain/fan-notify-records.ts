// BAT-455 발송 원장·신청·푸시 구독의 저장 모양(docs/data.md §2 ⑥, notify §2.2).
// F-06-9는 제공자 결과 칸·다시 보내기 칸·delivery_id를 더한다(notify §4.9.3·§4.10.1, ADR-0388·0389).
import type { DeliveryStatus, JobStatus, NotificationChannel, NotificationDeliveryChannel, ProviderStatus, PushService, SubscriptionEndReason, SubscriptionKind, SubscriptionStatus, Vars } from './fan-notify.js';

export interface NotificationSubscription {
  id: string;
  accountId: string;
  eventId: string;
  kind: SubscriptionKind;
  nightPush: boolean;
  sentCount: number;
  status: SubscriptionStatus;
  endReason: SubscriptionEndReason | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PushSubscriptionRecord {
  id: string;
  accountId: string;
  endpoint: string;
  endpointHash: string;
  service: PushService;
  p256dh: string;
  auth: string;
  expiresAt: Date | null;
  boundAt: Date;
  createdAt: Date;
}

export interface NotificationJob {
  dedupKey: string;
  kind: string;
  targetId: string;
  accountId: string;
  channel: NotificationChannel;
  /** 요청한 채널. 알림톡 작업이 문자로 대체되면 ALIMTALK 그대로다. 없으면 channel과 같다 */
  requestedChannel?: NotificationChannel;
  vars: Vars;
  /** 만든 때의 문안 판(코드에 고정한 템플릿 version, ADR-0388) */
  templateVersion?: string;
  /** 다시 보내기 작업이면 원래 delivery_id(ADR-0389). 처음이면 없다 */
  resendOf?: string;
  /** 다시 보내기 횟수. 처음 0, 다시 보낼 때마다 1씩 */
  resendNo?: number;
  status: JobStatus;
  attempts: number;
  nextAttemptAt: Date;
  leaseUntil: Date | null;
  expiresAt: Date;
  createdAt: Date;
}

export interface NotificationDeliveryRecord {
  dedupKey: string;
  /** CS 다시 보내기 API의 대상 ID(UUIDv7). 옛 행은 없을 수 있다(ADR-0389) */
  deliveryId?: string;
  sentAt: Date;
  kind: string;
  targetId: string;
  accountId: string;
  /** 실제로 나간 채널. 알림톡이 문자로 대체되면 SMS·LMS다(작업 채널에는 LMS가 없다) */
  channel: NotificationDeliveryChannel;
  /** 요청한 채널. 대체가 아니면 channel과 같다 */
  requestedChannel?: NotificationDeliveryChannel;
  /** 다시 보내기로 만든 배송이면 원래 delivery_id */
  resendOf?: string;
  /** 다시 보내기 횟수. 처음 0 */
  resendNo?: number;
  status: DeliveryStatus;
  providerMessageId: string | null;
  /** 제공자 웹훅 결과(ADR-0388) */
  providerStatus?: ProviderStatus | null;
  providerResultCode?: string | null;
  providerEventId?: string | null;
  providerUpdatedAt?: Date | null;
  /** 실제로 그린 문안 판(ADR-0388) */
  templateVersion?: string;
  createdAt: Date;
}

/** notification_provider_event 한 줄. 본문·이메일·전화번호·본문 해시는 넣지 않는다(ADR-0388) */
export interface NotificationProviderEventRecord {
  provider: 'ses' | 'solapi';
  providerEventId: string;
  providerMessageId: string | null;
  eventType: string;
  resultCode: string | null;
  occurredAt: Date;
  receivedAt: Date;
  appliedAt: Date | null;
}
