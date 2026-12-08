// core-svc notify 내부 HTTP 클라이언트(notify §4.10.1, ADR-0389). 서비스 사이 토큰(x-peaket-internal-token)과 3초 [가정] 상한을 쓴다.
// 다시 보내기는 core의 202·403·404·409·422·429·503을 그대로 옮기고, 그 밖(시간 초과·연결 실패·5xx)은 503 UNAVAILABLE로 닫는다.
// 목록 응답은 모양을 다시 보고, 가린 받는 사람만 통과시킨다(원문 이메일·전화번호가 와도 버린다).
// F-06-9-queue: CS 건 다시 열기는 core 202의 내부 칸 result로 REQUEUED·ALREADY_PENDING을 가르고, 409·404를 결과로, 그 밖은 UNAVAILABLE로 닫는다.
import type { ExternalHttpClient } from '@peaket/platform';
import {
  NOTIFICATION_CS_CASE_QUEUE_STATUSES,
  NotificationCoreProblem,
  type NotificationCsCaseQueueStatus,
  type NotificationCsCaseRequeueResult,
  type NotificationDeliveryCore,
  type NotificationDeliveryItem,
  type NotificationDeliveryListInput,
  type NotificationDeliveryPage,
} from '../domain/ports.js';

export const NOTIFICATION_CORE_TIMEOUT_MS = 5_000;

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const nonNegInt = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);
/** 모르는 값·없는 칸(제공자 웹훅이 연 건·예전 core)은 null */
const csCaseQueueOf = (v: unknown): NotificationCsCaseQueueStatus | null => ((NOTIFICATION_CS_CASE_QUEUE_STATUSES as readonly unknown[]).includes(v) ? (v as NotificationCsCaseQueueStatus) : null);

function retryAfterOf(res: { headers: { get(name: string): string | null } }): number | undefined {
  const raw = res.headers.get('retry-after');
  if (raw === null) return undefined;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

function itemOf(raw: unknown): NotificationDeliveryItem | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  const deliveryId = str(v.deliveryId);
  const kind = str(v.kind);
  const channel = str(v.channel);
  const status = str(v.status);
  const lastAttemptAt = str(v.lastAttemptAt);
  const attempts = nonNegInt(v.attempts);
  const resendNo = nonNegInt(v.resendNo);
  const orderIdMasked = str(v.orderIdMasked);
  if (!deliveryId || !kind || !channel || !status || !lastAttemptAt || attempts === null || resendNo === null || !orderIdMasked) return null;
  return {
    deliveryId,
    kind,
    channel,
    requestedChannel: str(v.requestedChannel) ?? channel,
    status,
    providerStatus: str(v.providerStatus),
    providerResultCode: str(v.providerResultCode),
    recipientMasked: str(v.recipientMasked),
    attempts,
    lastAttemptAt,
    resendNo,
    orderIdMasked,
    csCaseQueue: csCaseQueueOf(v.csCaseQueue),
  };
}

export class HttpNotificationDeliveryCore implements NotificationDeliveryCore {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  #headers(json: boolean): Record<string, string> {
    return {
      ...(json ? { 'content-type': 'application/json' } : {}),
      ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}),
    };
  }

  async resend(input: { deliveryId: string; reason: string; actorId: string; actorRole: string; idempotencyKey: string }): Promise<{ status: 'PENDING' }> {
    let res;
    try {
      res = await this.client.request({
        method: 'POST',
        path: '/internal/v1/notify/resends',
        headers: { ...this.#headers(true), 'idempotency-key': input.idempotencyKey },
        body: JSON.stringify({ deliveryId: input.deliveryId, reason: input.reason, actorId: input.actorId, actorRole: input.actorRole }),
        timeoutCapMs: NOTIFICATION_CORE_TIMEOUT_MS,
      });
    } catch {
      throw new NotificationCoreProblem('UNAVAILABLE', '알림 발송기에 닿지 못했습니다', 5);
    }
    if (res.status === 202) {
      await res.text().catch(() => undefined);
      return { status: 'PENDING' };
    }
    const retryAfter = retryAfterOf(res);
    await res.text().catch(() => undefined);
    if (res.status === 403) throw new NotificationCoreProblem('FORBIDDEN', '다시 보낼 수 없는 역할입니다');
    if (res.status === 404) throw new NotificationCoreProblem('NOT_FOUND', '알림 배송을 찾을 수 없습니다');
    if (res.status === 409) throw new NotificationCoreProblem('NOT_ALLOWED', '지금은 다시 보낼 수 없습니다');
    if (res.status === 422) throw new NotificationCoreProblem('INVALID', '사유가 올바르지 않습니다');
    if (res.status === 429) throw new NotificationCoreProblem('RATE_LIMITED', '다시 보내기 한도를 넘었습니다', retryAfter ?? 60);
    throw new NotificationCoreProblem('UNAVAILABLE', '알림 발송기에 닿지 못했습니다', retryAfter ?? 5);
  }

  async requeueCsCase(deliveryId: string): Promise<NotificationCsCaseRequeueResult> {
    let res;
    try {
      res = await this.client.request({
        method: 'POST',
        path: '/internal/v1/notify/cs-case-jobs/{deliveryId}/requeue',
        params: { deliveryId },
        headers: this.#headers(false),
        timeoutCapMs: NOTIFICATION_CORE_TIMEOUT_MS,
      });
    } catch {
      throw new NotificationCoreProblem('UNAVAILABLE', '알림 발송기에 닿지 못했습니다', 5);
    }
    if (res.status === 202) {
      const body = (await res.json().catch(() => undefined)) as { result?: unknown } | undefined;
      // result는 core 내부 칸이다. 없으면(모양이 다르면) 되돌린 것으로 본다(결과는 목록의 csCaseQueue로 다시 확인된다)
      return body?.result === 'ALREADY_PENDING' ? 'ALREADY_PENDING' : 'REQUEUED';
    }
    const retryAfter = retryAfterOf(res);
    await res.text().catch(() => undefined);
    if (res.status === 409) return 'ALREADY_DONE';
    if (res.status === 404) return 'NOT_FOUND';
    throw new NotificationCoreProblem('UNAVAILABLE', '알림 발송기에 닿지 못했습니다', retryAfter ?? 5);
  }

  async list(input: NotificationDeliveryListInput): Promise<NotificationDeliveryPage> {
    let res;
    try {
      res = await this.client.request({
        method: 'GET',
        path: '/internal/v1/notify/deliveries',
        params: {
          ...(input.status !== undefined ? { status: input.status } : {}),
          limit: String(input.limit),
          ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
        },
        headers: this.#headers(false),
        timeoutCapMs: NOTIFICATION_CORE_TIMEOUT_MS,
      });
    } catch {
      throw new NotificationCoreProblem('UNAVAILABLE', '알림 배송 목록을 읽지 못했습니다');
    }
    if (res.status === 400) {
      const body = await res.text().catch(() => '');
      const type = /"type"\s*:\s*"([^"]+)"/.exec(body)?.[1] ?? '';
      throw new NotificationCoreProblem(type.endsWith('invalid-cursor') ? 'INVALID_CURSOR' : 'INVALID_QUERY', '목록 조건이 올바르지 않습니다');
    }
    if (res.status !== 200) {
      await res.text().catch(() => undefined);
      throw new NotificationCoreProblem('UNAVAILABLE', '알림 배송 목록을 읽지 못했습니다');
    }
    const body = (await res.json().catch(() => undefined)) as { items?: unknown; nextCursor?: unknown } | undefined;
    if (!body || !Array.isArray(body.items)) throw new NotificationCoreProblem('UNAVAILABLE', '알림 배송 목록 모양이 다릅니다');
    const items = body.items.map(itemOf).filter((i): i is NotificationDeliveryItem => i !== null);
    return { items, nextCursor: str(body.nextCursor) };
  }
}
