// notify 저장·발송 포트. 파트너 웹훅 엔드포인트와 발송 원장(어떤 사건을 어디로 언제 보냈는지)을 다룬다.
// 저장은 WebhookStore, 실제 전송은 WebhookTransport가 맡고, 운영 조립은 Drizzle·HTTPS 어댑터를 꽂는다.
// 파트너 경로의 목록·조회는 테넌트(promoterId)로 좁힌다(아래 발송기 메서드는 ID나 시각으로만 찾는다). 남의 엔드포인트는 저장소가 '없음'으로 답해야 부르는 쪽이 404로 감춘다.
import type { PartnerInboxEntry } from './partner-inbox.js';
import type { DeliveryStatus, WebhookDeliveryRecord, WebhookEndpointRecord } from './webhook.js';

export interface WebhookStore {
  listEndpoints(promoterId: string): Promise<WebhookEndpointRecord[]>;
  findEndpoint(promoterId: string, endpointId: string): Promise<WebhookEndpointRecord | undefined>;
  insertEndpoint(record: WebhookEndpointRecord): Promise<void>;
  saveEndpoint(promoterId: string, record: WebhookEndpointRecord, expectedVersion: number): Promise<WebhookEndpointRecord | 'conflict'>;
  listDeliveries(promoterId: string, endpointId: string, status: readonly DeliveryStatus[] | undefined, limit: number): Promise<WebhookDeliveryRecord[]>;
  findDelivery(promoterId: string, deliveryId: string): Promise<WebhookDeliveryRecord | undefined>;
  redeliver(promoterId: string, deliveryId: string, now: Date): Promise<WebhookDeliveryRecord | 'not-found' | 'conflict'>;

  // ---- 발송기(BUILD_ORDER BAT-610 잔여, N-T15·N-T5) ----
  listActiveEndpoints(promoterId: string): Promise<WebhookEndpointRecord[]>;
  findEndpointById(endpointId: string): Promise<WebhookEndpointRecord | undefined>;
  insertDeliveries(records: readonly WebhookDeliveryRecord[]): Promise<void>;
  listDueDeliveries(now: Date, limit: number): Promise<WebhookDeliveryRecord[]>;
  /** 끝나지 않은 배달의 결과를 적는다. notice가 있으면 배달이 실제로 바뀔 때만 같은 트랜잭션에서 파트너 알림함에 넣는다(ADR-0509 결정 2) */
  saveDelivery(record: WebhookDeliveryRecord, notice?: PartnerInboxEntry): Promise<void>;
  countDeadSince(endpointId: string, since: Date): Promise<number>;
  lastSuccessAt(endpointId: string): Promise<Date | null>;
  /** 켜진 주소를 FAILING으로 끈다. notice가 있으면 이번에 꺼졌을 때만 같은 트랜잭션에서 파트너 알림함에 넣는다 */
  disableEndpoint(endpointId: string, now: Date, notice?: PartnerInboxEntry): Promise<void>;
}

export const WEBHOOK_STORE = Symbol.for('peaket.notify.webhook-store');
export const WEBHOOK_TRANSPORT = Symbol.for('peaket.notify.webhook-transport');

/** 발송 경계. 실제 전송은 HTTPS만, 시험은 가짜 수신기를 꽂는다. */
export interface WebhookTransport {
  send(input: { url: string; headers: Record<string, string>; body: string }): Promise<{ status: number }>;
}

// ---- 파트너 웹훅 order.cancelled의 재료(ADR-0564) ----
export type WebhookCancelCause = 'FAN' | 'EVENT_CANCELLATION' | 'EVENT_POSTPONEMENT' | 'OPERATOR';
export interface OrderCancellationView {
  readonly cancellationId: string;
  readonly refundAmount: number;
  readonly cause: WebhookCancelCause;
  readonly cancelledAt: string;
}
/** purchase-svc `GET /internal/v1/orders/{orderId}/cancellations`: 환급을 시작한 취소만 준다. 없는 주문은 빈 목록이다 */
export interface OrderCancellationReader {
  cancellations(orderId: string): Promise<readonly OrderCancellationView[]>;
}
