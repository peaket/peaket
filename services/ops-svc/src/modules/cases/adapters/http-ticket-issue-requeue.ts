// ops-svc → purchase-svc '다시 발권' 내부 HTTP(F-06-3 T3). 내부 토큰·3초 상한.
// purchase의 202 REQUEUED면 ok, 404면 not-found, 409면 not-approved다. 그 밖은 던져 CS 화면이 503으로 닫는다.
import type { ExternalHttpClient } from '@peaket/platform';
import type { TicketIssueRequeue, TicketIssueRequeueResult } from '../domain/ticket-reissue.js';

const TIMEOUT_MS = 3_000;

export class HttpTicketIssueRequeue implements TicketIssueRequeue {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  async requeue(orderId: string): Promise<TicketIssueRequeueResult> {
    const res = await this.client.request({
      method: 'POST',
      path: '/internal/v1/orders/{orderId}/ticket-issue-requeue',
      params: { orderId },
      headers: { 'content-type': 'application/json', ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}) },
      body: '{}',
      timeoutCapMs: TIMEOUT_MS,
    });
    await res.text().catch(() => undefined);
    if (res.status === 202 || res.status === 200) return 'ok';
    if (res.status === 404) return 'not-found';
    if (res.status === 409) return 'not-approved';
    throw new Error(`purchase-svc 다시 발권 ${res.status}`);
  }
}
