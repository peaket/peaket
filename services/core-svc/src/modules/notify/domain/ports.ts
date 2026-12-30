// notify 저장·발송 포트. 파트너 웹훅 엔드포인트와 발송 원장(어떤 사건을 어디로 언제 보냈는지)을 다룬다.
// 저장은 WebhookStore, 실제 전송은 WebhookTransport가 맡고, 운영 조립은 Drizzle·HTTPS 어댑터를 꽂는다.
// 파트너 경로의 목록·조회는 테넌트(promoterId)로 좁힌다(아래 발송기 메서드는 ID나 시각으로만 찾는다). 남의 엔드포인트는 저장소가 '없음'으로 답해야 부르는 쪽이 404로 감춘다.
import type { PartnerInboxEntry } from './partner-inbox.js';
import type { DeliveryStatus, WebhookDeliveryRecord, WebhookEndpointRecord } from './webhook.js';

/** 한 번만 처리할 쓰기 요청의 범위·키·지문(docs/api/guidelines.md §4). 도메인은 플랫폼을 모르므로 같은 모양을 여기 적는다 */
export interface WebhookRequestOnce {
  readonly accountRef: string;
  readonly operation: string;
  readonly key: string;
  readonly requestHash: Uint8Array;
}

export interface WebhookStore {
  listEndpoints(promoterId: string): Promise<WebhookEndpointRecord[]>;
  findEndpoint(promoterId: string, endpointId: string): Promise<WebhookEndpointRecord | undefined>;
  /** 앞에서 끝난 같은 요청의 결과 참조. 없으면 undefined(처리 중인 것은 보이지 않는다. 쓸 때 다시 본다) */
  findOnce(promoterId: string, once: WebhookRequestOnce): Promise<string | undefined>;
  /** 등록과 멱등 기록을 한 트랜잭션에 쓰고 그 요청의 결과 참조(끝점 ID)를 준다. 같은 요청이 먼저 끝났으면 넣지 않고 처음 끝점 ID를 준다 */
  insertEndpoint(record: WebhookEndpointRecord, once: WebhookRequestOnce): Promise<string>;
  saveEndpoint(promoterId: string, record: WebhookEndpointRecord, expectedVersion: number): Promise<WebhookEndpointRecord | 'conflict'>;
  /** 비밀 바꾸기와 멱등 기록을 한 트랜잭션에 쓰고 그 요청의 결과 참조(rotationRef)를 준다. 같은 요청이 먼저 끝났으면 바꾸지 않고 처음 참조를 준다 */
  rotateSecret(promoterId: string, record: WebhookEndpointRecord, expectedVersion: number, once: WebhookRequestOnce): Promise<string | 'conflict'>;
  listDeliveries(promoterId: string, endpointId: string, status: readonly DeliveryStatus[] | undefined, limit: number): Promise<WebhookDeliveryRecord[]>;
  findDelivery(promoterId: string, deliveryId: string): Promise<WebhookDeliveryRecord | undefined>;
  redeliver(promoterId: string, deliveryId: string, now: Date): Promise<WebhookDeliveryRecord | 'not-found' | 'conflict'>;

  /** 그 판매자 끝점의 시험 발송 행을 넣는다. 같은 webhook-id가 이미 있으면 넣지 않고 false */
  insertTestDelivery(promoterId: string, record: WebhookDeliveryRecord): Promise<boolean>;

  // ---- 발송기(BUILD_ORDER BAT-610 잔여, N-T15·N-T5) ----
  listActiveEndpoints(promoterId: string): Promise<WebhookEndpointRecord[]>;
  findEndpointById(endpointId: string): Promise<WebhookEndpointRecord | undefined>;
  insertDeliveries(records: readonly WebhookDeliveryRecord[]): Promise<void>;
  /** isRetryPaused면 한 번도 보내지 않은 것만 준다 */
  listDueDeliveries(now: Date, limit: number, o?: { isRetryPaused: boolean }): Promise<WebhookDeliveryRecord[]>;
  /** 끝나지 않은 배달의 결과를 적는다. notice가 있으면 배달이 실제로 바뀔 때만 같은 트랜잭션에서 파트너 알림함에 넣는다(ADR-0509 결정 2) */
  saveDelivery(record: WebhookDeliveryRecord, notice?: PartnerInboxEntry): Promise<void>;
  /** 시험 발송은 세지 않는다 */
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
