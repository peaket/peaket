// 보상 실패 CS 건('환급 실패' REFUND_FAILED·category COMPENSATION)을 ops-svc 내부 HTTP로 여는 어댑터(PRF-175-FIX D14, ADR-0423 결정 9).
// POST /internal/v1/cs-cases, 본문 { eventKey, kind: 'REFUND_FAILED', sourceId: 주문 ID, category: 'COMPENSATION', createdAt: 보상이 FAILED가 된 시각 }, 내부 토큰 머리, 5초 [가정].
// 2xx이고 accepted: true일 때만 연 것으로 본다. 그 밖(401·5xx·시간 초과·연결 실패·JSON 아님·accepted 없음·false)은 던져
// 부른 쪽이 연 시각을 적지 않고 다음 틱에 같은 eventKey로 다시 보내게 한다(HttpChargedClosedOrderNotice와 같은 꼴).
// 금액·사유 글·결제 참조·계좌는 싣지 않는다(원인 코드는 order_compensation.last_error와 SEV2 로그에 있다).
import { caseEventField, type EventOfOrder } from './cs-case-event.js';
import type { ExternalHttpClient } from '@peaket/platform';
import { COMPENSATION_FAILURE_CATEGORY, COMPENSATION_FAILURE_CS_CASE, compensationFailureEventKey, type CompensationFailureNotice } from '../domain/compensation.js';

/** ops 내부 호출 한도 5초 [가정] */
const TIMEOUT_MS = 5_000;

/** ops가 건을 받지 않았다(상태 코드만 싣는다, 본문·개인정보 없음) */
export class CompensationFailureCaseRejected extends Error {
  constructor(readonly status: number) {
    super(`ops-svc CS 처리함이 보상 실패(REFUND_FAILED·COMPENSATION) 건을 받지 않았다(status ${status})`);
    this.name = 'CompensationFailureCaseRejected';
  }
}

export class HttpCompensationFailureNotice implements CompensationFailureNotice {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
    /** 주문의 회차. 없으면 회차 없이 보낸다(ADR-0726) */
    private readonly eventOf?: EventOfOrder,
  ) {}

  async open(q: { readonly orderId: string; readonly failedAtMs: number; readonly nowMs: number }): Promise<void> {
    const res = await this.client.request({
      method: 'POST',
      path: '/internal/v1/cs-cases',
      headers: { 'content-type': 'application/json', ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}) },
      body: JSON.stringify({
        eventKey: compensationFailureEventKey(q.orderId),
        kind: COMPENSATION_FAILURE_CS_CASE,
        sourceId: q.orderId,
        category: COMPENSATION_FAILURE_CATEGORY,
        createdAt: new Date(q.failedAtMs).toISOString(),
        ...(await caseEventField(this.eventOf, q.orderId)),
      }),
      timeoutCapMs: TIMEOUT_MS,
    });
    const text = await res.text().catch(() => undefined);
    if (res.status < 200 || res.status > 299) throw new CompensationFailureCaseRejected(res.status);
    let body: unknown;
    try {
      body = text === undefined ? undefined : JSON.parse(text);
    } catch {
      body = undefined;
    }
    if (typeof body !== 'object' || body === null || (body as { accepted?: unknown }).accepted !== true) throw new CompensationFailureCaseRejected(res.status);
  }
}
