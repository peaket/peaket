// 결제 뒤 미발권(TICKET_NOT_ISSUED) CS 건을 ops-svc 내부 HTTP로 여는 어댑터(F-06-3 T1, ADR-0106, docs/features/transfer-refund.md §7.1).
// POST /internal/v1/cs-cases, 본문 { eventKey, kind: 'TICKET_NOT_ISSUED', sourceId: 주문 ID, category, createdAt }, 내부 토큰 머리, 5초.
// 2xx이고 accepted: true일 때만 연 것으로 본다. 401·5xx·시간 초과·연결 실패·accepted: false는 던져
// 부른 쪽(발권 실행기)이 표시를 남기지 않고 다음 틱에 같은 eventKey로 다시 보내게 한다(ops는 eventKey로 한 건만 만든다).
// eventKey는 주문·발권 세대마다 고정(ticketNotIssuedEventKey)이고, 좌석·계정·연락처는 싣지 않는다.
import { caseEventField, type EventOfOrder } from './cs-case-event.js';
import type { ExternalHttpClient } from '@peaket/platform';
import { ticketNotIssuedEventKey, type TicketNotIssuedReason } from '../domain/ticket-issue.js';
import type { TicketIssueCsCases } from '../domain/ports.js';

/** ops 내부 호출 한도 5초 [가정] */
const TIMEOUT_MS = 5_000;

/** ops가 건을 받지 않았다(상태 코드만 싣는다, 본문·개인정보 없음) */
export class TicketNotIssuedCaseRejected extends Error {
  constructor(
    readonly status: number,
    readonly reason: TicketNotIssuedReason,
  ) {
    super(`ops-svc CS 처리함이 TICKET_NOT_ISSUED 건을 받지 않았다(status ${status}, ${reason})`);
    this.name = 'TicketNotIssuedCaseRejected';
  }
}

export class HttpTicketNotIssuedNotice implements TicketIssueCsCases {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
    /** 주문의 회차. 없으면 회차 없이 보낸다(ADR-0726) */
    private readonly eventOf?: EventOfOrder,
  ) {}

  async openNotIssued(q: { readonly orderId: string; readonly issueGeneration: number; readonly reason: TicketNotIssuedReason; readonly nowMs: number }): Promise<void> {
    const res = await this.client.request({
      method: 'POST',
      path: '/internal/v1/cs-cases',
      headers: { 'content-type': 'application/json', ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}) },
      body: JSON.stringify({
        eventKey: ticketNotIssuedEventKey(q.orderId, q.issueGeneration),
        kind: 'TICKET_NOT_ISSUED',
        sourceId: q.orderId,
        category: q.reason,
        createdAt: new Date(q.nowMs).toISOString(),
        ...(await caseEventField(this.eventOf, q.orderId)),
      }),
      timeoutCapMs: TIMEOUT_MS,
    });
    const text = await res.text().catch(() => undefined);
    if (res.status < 200 || res.status > 299) throw new TicketNotIssuedCaseRejected(res.status, q.reason);
    let body: unknown;
    try {
      body = text === undefined ? undefined : JSON.parse(text);
    } catch {
      body = undefined;
    }
    if (typeof body !== 'object' || body === null || (body as { accepted?: unknown }).accepted !== true) throw new TicketNotIssuedCaseRejected(res.status, q.reason);
  }
}
