// 파트너 웹훅 관리 유스케이스(FR-025, ADR-0053·0109). 여기서는 관리·원장만 다루고, 발송·재시도는 dispatcher.ts·webhook-worker.ts가 맡는다.
// 입력: 파트너 관리자 요청(주소·이벤트 종류·상태·If-Match)과 테넌트(promoterId). 출력: 웹훅 엔드포인트·발송 기록의 응답 모양.
// 부르는 곳: PartnerWebhookController(openapi partner webhooks). 정본은 docs/features/notify.md §9와 openapi 문서다.
// 비밀은 만들 때와 바꿀 때만 응답에 원문으로 싣고, 목록·수정 응답에는 다시 싣지 않는다.
import { ProblemError, uuidv7, type Clock } from '@peaket/platform';
import type { WebhookStore } from '../domain/ports.js';
import {
  checkWebhookUrl,
  deliveryView,
  endpointView,
  newWebhookSecret,
  parseIfMatch,
  redeliveryConflict,
  rotationTooSoon,
  type DeliveryStatus,
  type WebhookDeliveryView,
  type WebhookEndpointRecord,
  type WebhookEndpointView,
  type WebhookEventType,
  WebhookProblem,
} from '../domain/webhook.js';

export interface NotifyDeps {
  readonly store: WebhookStore;
  readonly clock: Clock;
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

export class Webhooks {
  constructor(private readonly d: NotifyDeps) {}

  async list(promoterId: string): Promise<WebhookEndpointView[]> {
    return (await this.d.store.listEndpoints(promoterId)).map(endpointView);
  }

  async create(promoterId: string, body: { url: string; eventTypes?: WebhookEventType[] }): Promise<WebhookEndpointView & { secret: string }> {
    return guard(async () => {
      checkWebhookUrl(body.url);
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
      await this.d.store.insertEndpoint(record);
      return { ...endpointView(record), secret };
    });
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
      if (!current) throw notFound();
      if (current.version !== expected) throw preconditionFailed();
      if (body.url !== undefined) checkWebhookUrl(body.url);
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
   * 1분 안에 다시 바꾸려 하면 409 rotation-too-soon이다.
   */
  async rotate(promoterId: string, endpointId: string): Promise<{ secret: string; previousSecretValidUntil: string }> {
    return guard(async () => {
      const current = await this.d.store.findEndpoint(promoterId, endpointId);
      if (!current) throw notFound();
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
      const saved = await this.d.store.saveEndpoint(promoterId, next, current.version);
      if (saved === 'conflict') throw preconditionFailed();
      return { secret, previousSecretValidUntil: saved.previousSecretValidUntil!.toISOString() };
    });
  }

  /** 발송 기록 목록. 남의 엔드포인트·없는 엔드포인트는 같은 404다(목록 모양만 보여 주고 존재를 흘리지 않는다) */
  async deliveries(promoterId: string, endpointId: string, status: readonly DeliveryStatus[] | undefined, limit: number): Promise<{ items: WebhookDeliveryView[]; nextCursor: null }> {
    if (!(await this.d.store.findEndpoint(promoterId, endpointId))) throw notFound();
    return { items: (await this.d.store.listDeliveries(promoterId, endpointId, status, limit)).map(deliveryView), nextCursor: null };
  }

  /** 끝난 발송(SUCCEEDED·DEAD)을 같은 본문으로 다시 대기열에 올린다. 아직 보내는 중(PENDING·RETRYING)이면 409다 */
  async redeliver(promoterId: string, deliveryId: string): Promise<WebhookDeliveryView> {
    return guard(async () => {
      const out = await this.d.store.redeliver(promoterId, deliveryId, new Date(this.d.clock.now()));
      if (out === 'not-found') throw notFound();
      if (out === 'conflict') throw redeliveryConflict();
      return deliveryView(out);
    });
  }
}
