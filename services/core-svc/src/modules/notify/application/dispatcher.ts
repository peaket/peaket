// 파트너 웹훅 발송기·DLQ(BUILD_ORDER BAT-610 잔여, FR-025, N-T5·N-T15, docs/features/notify.md §9).
// webhook_endpoint·webhook_delivery를 읽어 Standard Webhooks로 보내고, 재시도·DEAD·FAILING 비활성화를 맡는다.
import { ProblemError, uuidv7, type Clock } from '@peaket/platform';
import { webhookDeliveryFailedEntry, webhookDisabledEntry } from '../domain/partner-inbox.js';
import type { WebhookStore, WebhookTransport } from '../domain/ports.js';
import {
  activeSecrets,
  FAILING_WINDOW_MS,
  retryDelayMs,
  shouldDisableEndpoint,
  WebhookProblem,
  webhookSignature,
  WEBHOOK_TEST_EVENT,
  WebhookTransportError,
  type WebhookDeliveryRecord,
  type WebhookDeliveryView,
  type WebhookEndpointRecord,
  type WebhookEventType,
} from '../domain/webhook.js';
import { deliveryView } from '../domain/webhook.js';

export const WEBHOOK_EVENT_TYPES: readonly WebhookEventType[] = ['order.confirmed', 'order.cancelled', 'event.sold_out', 'event.cancelled', 'event.postponed', 'statement.notified', 'payout.completed', 'payout.failed'];

/** 끝점마다 동시에 보내는 수 [가정](notify §9) */
export const WEBHOOK_ENDPOINT_CONCURRENCY = 4;
/** 한 번에 집는 행 수. 40행 ÷ 동시 4 × 전송 상한 10초 = 100초로 발송 임대 2분보다 짧다 */
export const WEBHOOK_DUE_BATCH = 40;

export interface DispatcherDeps {
  /** 관제가 다시 보내기를 멈췄는가(명령 9). 처음 보내는 것은 계속한다 */
  isRetryPaused?: () => boolean;
  readonly store: WebhookStore;
  readonly transport: WebhookTransport;
  readonly clock: Clock;
  /** 재시도를 다 써 DEAD가 될 때마다 부른다(DEAD 1건이면 SEV3, notify §11) */
  readonly onDead?: () => void;
  /** 끈 뒤에 부르는 훅. 파트너 콘솔 알림함은 저장소가 끄는 트랜잭션에서 함께 적으므로(ADR-0509) 여기서 잇지 않는다. 이메일은 아직 없다 */
  readonly onDisabled?: (endpoint: WebhookEndpointRecord, now: Date) => void;
}

export interface EnqueueInput {
  promoterId: string;
  eventType: WebhookEventType;
  data: Record<string, unknown>;
  occurredAt?: Date;
  /** 사건 키. 다시 받은 같은 사건은 같은 webhook-id라 끝점마다 발송 행이 하나다(notify §9). 없으면 매번 새 사건으로 본다 */
  eventKey?: string;
}

const bad = (title: string) => new ProblemError({ type: 'invalid-query', status: 400, title });

export class WebhookDispatcher {
  constructor(private readonly d: DispatcherDeps) {}

  /** 이 사건 종류를 고른 켜진 주소가 있는가. 사건을 만드는 쪽이 자료를 더 읽기 전에 본다 */
  async hasSubscriber(promoterId: string, eventType: WebhookEventType): Promise<boolean> {
    return (await this.d.store.listActiveEndpoints(promoterId)).some((e) => e.eventTypes.includes(eventType));
  }

  /** 사건 하나를 구독한 엔드포인트마다 발송 행을 만든다. 같은 사건은 같은 webhook-id다. */
  async enqueue(input: EnqueueInput): Promise<WebhookDeliveryView[]> {
    if (!WEBHOOK_EVENT_TYPES.includes(input.eventType)) throw bad('모르는 웹훅 이벤트 종류입니다');
    const data = input.data;
    if (typeof data !== 'object' || data === null || Array.isArray(data)) throw bad('웹훅 본문 data는 객체여야 합니다');
    const body = JSON.stringify({ type: input.eventType, timestamp: (input.occurredAt ?? new Date(this.d.clock.now())).toISOString(), data });
    if (Buffer.byteLength(body) > 64 * 1024) throw bad('웹훅 본문이 64KiB를 넘습니다');
    const now = input.occurredAt ?? new Date(this.d.clock.now());
    const webhookId = input.eventKey ?? uuidv7(this.d.clock);
    const endpoints = (await this.d.store.listActiveEndpoints(input.promoterId)).filter((e) => e.eventTypes.includes(input.eventType));
    const payload = { type: input.eventType, timestamp: now.toISOString(), data };
    const records: WebhookDeliveryRecord[] = endpoints.map((e) => ({
      deliveryId: uuidv7(this.d.clock),
      endpointId: e.endpointId,
      webhookId,
      eventType: input.eventType,
      status: 'PENDING',
      attemptCount: 0,
      lastHttpStatus: null,
      lastError: null,
      nextAttemptAt: now,
      createdAt: now,
      finishedAt: null,
      payload,
    }));
    await this.d.store.insertDeliveries(records);
    return records.map(deliveryView);
  }

  /**
   * 보낼 때가 된 행을 한 번씩 보낸다. 워커가 주기적으로 부른다.
   * 끝점마다 동시에 WEBHOOK_ENDPOINT_CONCURRENCY개까지 보내므로, 한 묶음이 모두 느린 끝점 하나의 것이어도 발송 임대(2분) 안에 끝난다.
   * 차례로 보내면 10초씩 걸리는 끝점 때문에 임대가 끝난 행을 다른 복제가 다시 보낸다
   */
  async processDue(now: Date, limit = WEBHOOK_DUE_BATCH): Promise<{ attempted: number; succeeded: number; retrying: number; dead: number; disabled: string[] }> {
    const due = await this.d.store.listDueDeliveries(now, limit, { isRetryPaused: this.d.isRetryPaused?.() ?? false });
    let succeeded = 0;
    let retrying = 0;
    let dead = 0;
    const disabled: string[] = [];
    const sendOne = async (delivery: WebhookDeliveryRecord): Promise<void> => {
      const endpoint = await this.d.store.findEndpointById(delivery.endpointId);
      if (!endpoint || endpoint.status !== 'ACTIVE') {
        await this.d.store.saveDelivery({ ...delivery, status: 'DEAD', lastError: 'ENDPOINT_DISABLED', nextAttemptAt: null, finishedAt: now });
        dead += 1;
        return;
      }
      const attempt = delivery.attemptCount + 1;
      const timestamp = Math.floor(now.getTime() / 1000);
      const body = JSON.stringify(delivery.payload);
      const signature = webhookSignature(activeSecrets(endpoint, now), delivery.webhookId, timestamp, body);
      let status = 0;
      let error: string | null = null;
      try {
        status = (await this.d.transport.send({
          url: endpoint.url,
          headers: {
            'content-type': 'application/json',
            'webhook-id': delivery.webhookId,
            'webhook-timestamp': String(timestamp),
            'webhook-signature': signature,
            'user-agent': 'PEAKET-Webhook/1',
          },
          body,
        })).status;
      } catch (e) {
        error = e instanceof WebhookTransportError ? e.code : 'CONNECTION';
      }
      if (status >= 200 && status < 300) {
        await this.d.store.saveDelivery({ ...delivery, status: 'SUCCEEDED', attemptCount: attempt, lastHttpStatus: status, lastError: null, nextAttemptAt: null, finishedAt: now });
        succeeded += 1;
        return;
      }
      if (delivery.eventType === WEBHOOK_TEST_EVENT) {
        await this.d.store.saveDelivery({ ...delivery, status: 'DEAD', attemptCount: attempt, lastHttpStatus: status || null, lastError: error ?? `http-${status}`, nextAttemptAt: null, finishedAt: now });
        dead += 1;
        return;
      }
      const retryIndex = delivery.status === 'PENDING' && delivery.attemptCount > 6 ? 0 : attempt;
      const delay = retryDelayMs(retryIndex);
      if (delay === null) {
        await this.d.store.saveDelivery(
          { ...delivery, status: 'DEAD', attemptCount: attempt, lastHttpStatus: status || null, lastError: error ?? `http-${status}`, nextAttemptAt: null, finishedAt: now },
          webhookDeliveryFailedEntry({ promoterId: endpoint.promoterId, endpointId: endpoint.endpointId, failedAt: now }),
        );
        dead += 1;
        this.d.onDead?.();
        const deadCount = await this.d.store.countDeadSince(endpoint.endpointId, new Date(now.getTime() - FAILING_WINDOW_MS));
        const lastSuccess = await this.d.store.lastSuccessAt(endpoint.endpointId);
        if (shouldDisableEndpoint(now, lastSuccess, deadCount)) {
          await this.d.store.disableEndpoint(endpoint.endpointId, now, webhookDisabledEntry({ promoterId: endpoint.promoterId, endpointId: endpoint.endpointId, disabledAt: now }));
          disabled.push(endpoint.endpointId);
          this.d.onDisabled?.(endpoint, now);
        }
      } else {
        await this.d.store.saveDelivery({ ...delivery, status: 'RETRYING', attemptCount: attempt, lastHttpStatus: status || null, lastError: error ?? `http-${status}`, nextAttemptAt: new Date(now.getTime() + delay), finishedAt: null });
        retrying += 1;
      }
    };
    const byEndpoint = new Map<string, WebhookDeliveryRecord[]>();
    for (const d of due) byEndpoint.set(d.endpointId, [...(byEndpoint.get(d.endpointId) ?? []), d]);
    const lanes = [...byEndpoint.values()].flatMap((queue) =>
      Array.from({ length: Math.min(WEBHOOK_ENDPOINT_CONCURRENCY, queue.length) }, async () => {
        for (let next = queue.shift(); next; next = queue.shift()) await sendOne(next);
      }),
    );
    const failed = (await Promise.allSettled(lanes)).find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
    return { attempted: due.length, succeeded, retrying, dead, disabled };
  }
}

export { WebhookProblem };
