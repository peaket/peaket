// 파트너 웹훅 관리 유스케이스(FR-025, ADR-0053·0109). 여기서는 관리·원장만 다루고, 발송·재시도는 dispatcher.ts·webhook-worker.ts가 맡는다.
// 입력: 파트너 관리자 요청(주소·이벤트 종류·상태·If-Match)과 테넌트(promoterId). 출력: 웹훅 엔드포인트·발송 기록의 응답 모양.
// 부르는 곳: PartnerWebhookController(openapi partner webhooks). 정본은 docs/features/notify.md §9와 openapi 문서다.
// 비밀은 만들 때와 바꿀 때만 응답에 원문으로 싣고, 목록·수정 응답에는 다시 싣지 않는다.
import { idempotentResultSuperseded, ProblemError, uuidv7, type Clock } from '@peaket/platform';
import type { WebhookRequestOnce, WebhookStore } from '../domain/ports.js';
import { isPublicAddress } from '../domain/public-address.js';
import {
  checkWebhookUrl,
  deliveryView,
  endpointDisabled,
  endpointView,
  newWebhookSecret,
  parseIfMatch,
  redeliveryConflict,
  rotationRef,
  rotationTooSoon,
  testTooSoon,
  WEBHOOK_TEST_EVENT,
  webhookUrlNotAllowed,
  type DeliveryStatus,
  type WebhookDeliveryRecord,
  type WebhookDeliveryView,
  type WebhookEndpointRecord,
  type WebhookEndpointView,
  type WebhookEventType,
  WebhookProblem,
} from '../domain/webhook.js';

export interface NotifyDeps {
  readonly store: WebhookStore;
  readonly clock: Clock;
  /** 주소의 이름을 IP로 푼다. 없으면(메모리 조립) 등록 때 IP 대역을 보지 않는다. 발송기는 보낼 때마다 다시 본다 */
  readonly securityLog?: (line: { security: string } & Record<string, unknown>) => void;
  readonly lookup?: (hostname: string) => Promise<readonly { address: string }[]>;
}

const notFound = () => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const preconditionFailed = () => new ProblemError({ type: 'precondition-failed', status: 412, title: '다른 사람이 먼저 고쳤습니다' });
/** 도메인의 WebhookProblem을 플랫폼 Problem 응답으로 바꾼다. 그 밖의 오류는 그대로 던진다 */
const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof WebhookProblem) throw new ProblemError({ type: e.type, status: e.status, title: e.title });
    throw e;
  }
};
/** 비밀 교체 최소 간격. 파트너가 같은 비밀을 계속 새로 받아 쓰지 않게 한다 */
const MIN_ROTATION_MS = 60_000;
/** 옛 비밀로도 함께 서명해 보내는 시간(1일). 파트너가 새 비밀을 배포하는 동안 서명 검증이 끊기지 않게 한다 */
const PREVIOUS_SECRET_MS = 24 * 60 * 60 * 1000;

/** 시험 웹훅의 최소 간격. 남의 서버로 요청을 쏟는 데 쓰지 못하게 한다 */
const TEST_INTERVAL_MS = 60_000;

export class Webhooks {
  constructor(private readonly d: NotifyDeps) {}

  /** 주소 모양과, 이름이 풀리는 모든 IP가 공인 대역인지 본다(notify §9 'SSRF 막기') */
  async #checkUrl(value: string): Promise<void> {
    try {
      await this.#assertPublicHttps(value);
    } catch (e) {
      if (e instanceof WebhookProblem) this.d.securityLog?.({ security: 'notify_webhook_url_rejected', reason: e.title });
      throw e;
    }
  }

  async #assertPublicHttps(value: string): Promise<void> {
    checkWebhookUrl(value);
    if (!this.d.lookup) return;
    const addresses = await this.d.lookup(new URL(value.trim()).hostname).catch(() => []);
    if (addresses.length === 0) throw webhookUrlNotAllowed('주소의 이름을 찾지 못했습니다');
    if (!addresses.every((a) => isPublicAddress(a.address))) throw webhookUrlNotAllowed('사설·루프백 주소로 풀리는 이름은 등록할 수 없습니다');
  }

  /** 남의 것과 없는 것은 같은 404로 답하고, 인가 실패일 수 있어 한 줄 남긴다(ASVS 16.3.2) */
  #denied(target: 'endpoint' | 'delivery'): ProblemError {
    this.d.securityLog?.({ security: 'notify_webhook_access_denied', target });
    return notFound();
  }

  async list(promoterId: string): Promise<WebhookEndpointView[]> {
    return (await this.d.store.listEndpoints(promoterId)).map(endpointView);
  }

  /** 같은 요청(once)을 다시 받으면 하나 더 만들지 않고 처음 끝점과 그 비밀을 준다. 주소 검사보다 먼저 본다(그 사이 이름이 풀리지 않아도 등록은 끝나 있다) */
  async create(promoterId: string, body: { url: string; eventTypes?: WebhookEventType[] }, once: WebhookRequestOnce): Promise<WebhookEndpointView & { secret: string }> {
    return guard(async () => {
      const before = await this.d.store.findOnce(promoterId, once);
      if (before !== undefined) return this.#firstCreated(promoterId, before);
      await this.#checkUrl(body.url);
      const now = new Date(this.d.clock.now());
      const secret = newWebhookSecret();
      const record: WebhookEndpointRecord = {
        endpointId: uuidv7(this.d.clock),
        promoterId,
        url: body.url.trim(),
        eventTypes: [...new Set(body.eventTypes ?? [])],
        status: 'ACTIVE',
        disabledReason: null,
        secret,
        previousSecret: null,
        secretIssuedAt: now,
        previousSecretValidUntil: null,
        version: 1,
      };
      const endpointId = await this.d.store.insertEndpoint(record, once);
      return endpointId === record.endpointId ? { ...endpointView(record), secret } : this.#firstCreated(promoterId, endpointId);
    });
  }

  /** 앞에서 끝난 등록의 결과. 비밀을 그 뒤에 바꿨으면 처음 비밀은 더 줄 수 없다 */
  async #firstCreated(promoterId: string, endpointId: string): Promise<WebhookEndpointView & { secret: string }> {
    const record = await this.d.store.findEndpoint(promoterId, endpointId);
    if (!record || record.previousSecret !== null) throw idempotentResultSuperseded();
    return { ...endpointView(record), secret: record.secret };
  }

  /** 주소·이벤트 종류·상태를 고친다. 판(version)이 다르면 412이고, 주소를 보냈으면 등록 때와 같은 주소 규칙을 다시 본다 */
  async update(
    promoterId: string,
    endpointId: string,
    body: { url?: string; eventTypes?: WebhookEventType[]; status?: 'ACTIVE' | 'DISABLED' },
    ifMatch: string | undefined,
  ): Promise<WebhookEndpointView> {
    return guard(async () => {
      const expected = parseIfMatch(ifMatch);
      const current = await this.d.store.findEndpoint(promoterId, endpointId);
      if (!current) throw this.#denied('endpoint');
      if (current.version !== expected) throw preconditionFailed();
      if (body.url !== undefined) await this.#checkUrl(body.url);
      const next: WebhookEndpointRecord = {
        ...current,
        ...(body.url !== undefined ? { url: body.url.trim() } : {}),
        ...(body.eventTypes !== undefined ? { eventTypes: [...new Set(body.eventTypes)] } : {}),
        ...(body.status !== undefined ? { status: body.status, disabledReason: null } : {}),
      };
      const saved = await this.d.store.saveEndpoint(promoterId, next, expected);
      if (saved === 'conflict') throw preconditionFailed();
      return endpointView(saved);
    });
  }

  /**
   * 서명 비밀을 새로 만든다. 24시간 동안은 옛 비밀로도 함께 서명한다(교체 중 공백 방지).
   * 1분 안에 다시 바꾸려 하면 409 rotation-too-soon이다. 같은 요청(once)을 다시 받으면 바꾸지 않고 처음 받은 비밀을 준다.
   */
  async rotate(promoterId: string, endpointId: string, once: WebhookRequestOnce): Promise<{ secret: string; previousSecretValidUntil: string }> {
    return guard(async () => {
      const current = await this.d.store.findEndpoint(promoterId, endpointId);
      if (!current) throw this.#denied('endpoint');
      const before = await this.d.store.findOnce(promoterId, once);
      if (before !== undefined) return this.#firstRotated(promoterId, endpointId, before);
      const now = new Date(this.d.clock.now());
      if (now.getTime() - current.secretIssuedAt.getTime() < MIN_ROTATION_MS) throw rotationTooSoon();
      const secret = newWebhookSecret();
      const next: WebhookEndpointRecord = {
        ...current,
        previousSecret: current.secret,
        previousSecretValidUntil: new Date(now.getTime() + PREVIOUS_SECRET_MS),
        secret,
        secretIssuedAt: now,
      };
      const ref = await this.d.store.rotateSecret(promoterId, next, current.version, once);
      if (ref === 'conflict') throw preconditionFailed();
      const rotated = await this.#firstRotated(promoterId, endpointId, ref);
      if (rotated.secret === secret) this.d.securityLog?.({ security: 'notify_webhook_secret_rotated', endpointId });
      return rotated;
    });
  }

  /** 앞에서 끝난 재발급의 결과. 그 뒤 또 바꿨으면 그때의 비밀은 더 줄 수 없다 */
  async #firstRotated(promoterId: string, endpointId: string, ref: string): Promise<{ secret: string; previousSecretValidUntil: string }> {
    const record = await this.d.store.findEndpoint(promoterId, endpointId);
    if (!record?.previousSecretValidUntil || rotationRef(record) !== ref) throw idempotentResultSuperseded();
    return { secret: record.secret, previousSecretValidUntil: record.previousSecretValidUntil.toISOString() };
  }

  /** 발송 기록 목록. 남의 엔드포인트·없는 엔드포인트는 같은 404다(목록 모양만 보여 주고 존재를 흘리지 않는다) */
  async deliveries(promoterId: string, endpointId: string, status: readonly DeliveryStatus[] | undefined, limit: number): Promise<{ items: WebhookDeliveryView[]; nextCursor: null }> {
    if (!(await this.d.store.findEndpoint(promoterId, endpointId))) throw this.#denied('endpoint');
    return { items: (await this.d.store.listDeliveries(promoterId, endpointId, status, limit)).map(deliveryView), nextCursor: null };
  }

  /**
   * 시험 웹훅 하나를 대기열에 올린다. 구독과 상관없이 그 주소로만 가고 서명은 실제 웹훅과 같다.
   * webhook-id를 분마다 하나로 정해, 여러 번 눌러도 1분에 한 번만 간다.
   */
  async sendTest(promoterId: string, endpointId: string): Promise<WebhookDeliveryView> {
    return guard(async () => {
      const endpoint = await this.d.store.findEndpoint(promoterId, endpointId);
      if (!endpoint) throw this.#denied('endpoint');
      if (endpoint.status !== 'ACTIVE') throw endpointDisabled();
      const now = new Date(this.d.clock.now());
      const record: WebhookDeliveryRecord = {
        deliveryId: uuidv7(this.d.clock),
        endpointId,
        webhookId: `webhook-test:${endpointId}:${Math.floor(now.getTime() / TEST_INTERVAL_MS)}`,
        eventType: WEBHOOK_TEST_EVENT,
        status: 'PENDING',
        attemptCount: 0,
        lastHttpStatus: null,
        lastError: null,
        nextAttemptAt: now,
        createdAt: now,
        finishedAt: null,
        payload: { type: WEBHOOK_TEST_EVENT, timestamp: now.toISOString(), data: { endpointId } },
      };
      if (!(await this.d.store.insertTestDelivery(promoterId, record))) throw testTooSoon();
      return deliveryView(record);
    });
  }

  /** 끝난 발송(SUCCEEDED·DEAD)을 같은 본문으로 다시 대기열에 올린다. 아직 보내는 중(PENDING·RETRYING)이면 409다 */
  async redeliver(promoterId: string, deliveryId: string): Promise<WebhookDeliveryView> {
    return guard(async () => {
      const out = await this.d.store.redeliver(promoterId, deliveryId, new Date(this.d.clock.now()));
      if (out === 'not-found') throw this.#denied('delivery');
      if (out === 'conflict') throw redeliveryConflict();
      return deliveryView(out);
    });
  }
}
