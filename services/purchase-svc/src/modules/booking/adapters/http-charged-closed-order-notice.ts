// 닫힌 주문 과금(CHARGED_ON_CLOSED_ORDER) CS 건을 ops-svc 내부 HTTP로 여는 어댑터(PRF-175, ADR-0106 결정 3, ADR-0400).
// POST /internal/v1/cs-cases, 본문 { eventKey, kind: 'CHARGED_ON_CLOSED_ORDER', sourceId: 주문 ID, category: 과금 사건 종류, createdAt }, 내부 토큰 머리, 5초.
// 2xx이고 accepted: true일 때만 연 것으로 본다. 그 밖(401·5xx·시간 초과·연결 실패·accepted: false)은 던져
// 부른 쪽이 연 시각을 적지 않고 다음 틱에 같은 eventKey로 다시 보내게 한다(TICKET_NOT_ISSUED 어댑터와 같은 꼴). 좌석·계정·금액은 싣지 않는다.
import { caseEventField, type EventOfOrder } from './cs-case-event.js';
import type { ExternalHttpClient } from '@peaket/platform';
import { CHARGED_CLOSED_CS_CASE, chargedClosedOrderEventKey, type ChargedClosedEventType } from '../domain/charged-closed-order-case.js';
import type { ChargedClosedCaseNotice } from '../domain/ports.js';

/** ops 내부 호출 한도 5초 [가정] */
const TIMEOUT_MS = 5_000;

/** ops가 건을 받지 않았다(상태 코드만 싣는다, 본문·개인정보 없음) */
export class ChargedClosedCaseRejected extends Error {
  constructor(readonly status: number) {
    super(`ops-svc CS 처리함이 CHARGED_ON_CLOSED_ORDER 건을 받지 않았다(status ${status})`);
    this.name = 'ChargedClosedCaseRejected';
  }
}

export class HttpChargedClosedOrderNotice implements ChargedClosedCaseNotice {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
    /** 주문의 회차. 없으면 회차 없이 보낸다(ADR-0726) */
    private readonly eventOf?: EventOfOrder,
  ) {}

  async openChargedClosed(q: { readonly orderId: string; readonly eventType: ChargedClosedEventType; readonly nowMs: number }): Promise<void> {
    const res = await this.client.request({
      method: 'POST',
      path: '/internal/v1/cs-cases',
      headers: { 'content-type': 'application/json', ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}) },
      body: JSON.stringify({
        eventKey: chargedClosedOrderEventKey(q.orderId),
        kind: CHARGED_CLOSED_CS_CASE,
        sourceId: q.orderId,
        category: q.eventType,
        createdAt: new Date(q.nowMs).toISOString(),
        ...(await caseEventField(this.eventOf, q.orderId)),
      }),
      timeoutCapMs: TIMEOUT_MS,
    });
    const text = await res.text().catch(() => undefined);
    if (res.status < 200 || res.status > 299) throw new ChargedClosedCaseRejected(res.status);
    let body: unknown;
    try {
      body = text === undefined ? undefined : JSON.parse(text);
    } catch {
      body = undefined;
    }
    if (typeof body !== 'object' || body === null || (body as { accepted?: unknown }).accepted !== true) throw new ChargedClosedCaseRejected(res.status);
  }
}
