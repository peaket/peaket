// 웹훅 주소·비밀·전송 기록(SCR-025).
import { load } from './files.ts';

export type WebhookEventType =
  | 'order.confirmed'
  | 'order.cancelled'
  | 'event.sold_out'
  | 'event.cancelled'
  | 'event.postponed'
  | 'statement.notified'
  | 'payout.completed'
  | 'payout.failed';

export interface WebhookEndpoint {
  endpointId: string;
  url: string;
  eventTypes: WebhookEventType[];
  status: 'ACTIVE' | 'DISABLED';
  disabledReason: 'PARTNER' | 'FAILING' | null;
  secretIssuedAt: string;
  previousSecretValidUntil: string | null;
  version: number;
}

export interface WebhookDelivery {
  deliveryId: string;
  webhookId: string;
  eventType: string;
  status: 'PENDING' | 'RETRYING' | 'SUCCEEDED' | 'DEAD';
  attemptCount: number;
  lastHttpStatus: number | null;
  lastError: string | null;
  nextAttemptAt: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export async function listWebhooks(signal?: AbortSignal): Promise<WebhookEndpoint[]> {
  const { partnerApi, OPERATIONS } = await load();
  const r = await partnerApi().request<{ items: WebhookEndpoint[] }>(OPERATIONS.listPartnerWebhooks, { query: { limit: 100 }, signal });
  return r.items;
}

export async function createWebhook(body: { url: string; eventTypes: WebhookEventType[] }): Promise<WebhookEndpoint & { secret: string }> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<WebhookEndpoint & { secret: string }>(OPERATIONS.createPartnerWebhook, { body });
}

export async function updateWebhook(
  endpointId: string,
  body: { url?: string; eventTypes?: WebhookEventType[]; status?: 'ACTIVE' | 'DISABLED' },
  version: number,
): Promise<WebhookEndpoint> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<WebhookEndpoint>(OPERATIONS.updatePartnerWebhook, { params: { endpointId }, body, ifMatch: `"${version}"` });
}

export async function rotateWebhookSecret(endpointId: string): Promise<{ secret: string; previousSecretValidUntil: string }> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<{ secret: string; previousSecretValidUntil: string }>(OPERATIONS.createPartnerWebhookSecretRotation, {
    params: { endpointId },
    timeoutMs: 20_000,
  });
}

export async function listWebhookDeliveries(
  endpointId: string,
  query: { status?: string[]; cursor?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<{ items: WebhookDelivery[]; nextCursor: string | null }> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<{ items: WebhookDelivery[]; nextCursor: string | null }>(OPERATIONS.listPartnerWebhookDeliveries, {
    params: { endpointId },
    query,
    signal,
  });
}

export async function redeliverWebhook(deliveryId: string): Promise<WebhookDelivery> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<WebhookDelivery>(OPERATIONS.createPartnerWebhookDeliveryRedelivery, { params: { deliveryId } });
}
