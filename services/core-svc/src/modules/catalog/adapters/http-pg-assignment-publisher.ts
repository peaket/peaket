// core-svc → payment-svc 회차 결제사 지정 내부 HTTP 클라이언트(F-07-4 남은 T2, guidelines §8.1).
// POST /internal/v1/events/pg-assignments에 회차별 {eventId, primary, fallback?, updatedAtMs}를 묶어 보낸다.
// 시간 상한은 다른 내부 HTTP와 같은 3초 [가정]이고, 2xx가 아니면 상태 코드만 실은 오류를 던진다(부르는 쪽이 경고 로그만 남긴다).
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import type { PgAssignmentPublisher, PgAssignmentWrite } from '../domain/pg-assignment-publisher.js';

export const PG_ASSIGNMENT_PUBLISH_TIMEOUT_MS = 3_000;

export class HttpPgAssignmentPublisher implements PgAssignmentPublisher {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  async publish(items: readonly PgAssignmentWrite[]): Promise<void> {
    if (items.length === 0) return;
    // payment 내부 경로의 한 번 상한(200)에 맞춰 나눈다. 공연 하나에 회차가 많아도 일부만 조용히 빠지지 않는다.
    for (let i = 0; i < items.length; i += 200) {
      const res = await this.client.request({
        method: 'POST',
        path: '/internal/v1/events/pg-assignments',
        headers: { 'content-type': 'application/json', ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}) },
        body: JSON.stringify({ assignments: items.slice(i, i + 200) }),
        timeoutCapMs: PG_ASSIGNMENT_PUBLISH_TIMEOUT_MS,
      });
      if (res.status < 200 || res.status > 299) throw new Error(`payment-svc 결제사 지정 ${res.status}`);
      await res.text().catch(() => '');
    }
  }
}

/** 시험·직접 조립: 부른 값을 모으고 정한 오류를 낸다 */
export class MemoryPgAssignmentPublisher implements PgAssignmentPublisher {
  readonly calls: PgAssignmentWrite[][] = [];
  /** true면 다음 publish가 던진다(한 번만) */
  failNext = false;

  async publish(items: readonly PgAssignmentWrite[]): Promise<void> {
    this.calls.push(items.map((i) => ({ ...i })));
    if (this.failNext) {
      this.failNext = false;
      throw new Error('payment-svc 결제사 지정 503');
    }
  }
}

/**
 * 시작 조립: PEAKET_PAYMENT_HTTP_URL이 있으면 HTTP 어댑터를, 없으면 undefined를 준다.
 * 없을 때는 경고 한 줄만 남기고 승인·정비 일은 그대로 돈다(정비 일이 나중에 주소가 생기면 다시 보낸다).
 */
export function assemblePgAssignmentPublisher(
  env: Record<string, string | undefined>,
  deps: { warn?: (msg: string) => void; createClient?: (baseUrl: string) => Pick<ExternalHttpClient, 'request'> } = {},
): PgAssignmentPublisher | undefined {
  const url = env.PEAKET_PAYMENT_HTTP_URL;
  if (!url) {
    deps.warn?.('PEAKET_PAYMENT_HTTP_URL이 없어 판매 승인·정비 일의 회차 결제사 지정을 payment에 보내지 않는다');
    return undefined;
  }
  const client = deps.createClient ? deps.createClient(url) : createExternalHttpClient({ provider: 'payment-svc', baseUrl: url, timeoutCapMs: PG_ASSIGNMENT_PUBLISH_TIMEOUT_MS });
  return new HttpPgAssignmentPublisher(client, env.PEAKET_INTERNAL_TOKEN);
}
