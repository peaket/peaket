// 닫힌 주문에 과금(CHARGED_ON_CLOSED_ORDER) CS 건의 규칙(PRF-175, BAT-012).
// 정본: docs/features/payment.md §2 '닫힌 주문에 과금'(보류 뒤 CS 처리함 건과 '시스템 잘못이 확인된 환불'로 닫는다, TICKET_NOT_ISSUED와 같은 꼴),
// ADR-0106 결정 3. 정본에 없는 값은 ADR-0400의 [가정]이다: 대상 = 주문 ID, category = 과금 사건 종류, eventKey 고정, 한 틱 100건.
// 결제 결과 반영이 보류하면서 후보(charged_closed_order_case, 0046)를 한 번 남기고, 발권 실행기 틱 끝이 ops-svc 내부 HTTP로 건을 연다.
import { uuid8 } from './order.js';

/** ops-svc CS 처리함 건 종류(asyncapi CaseRequested kind, openapi CsCase.kind) */
export const CHARGED_CLOSED_CS_CASE = 'CHARGED_ON_CLOSED_ORDER';

/** 한 틱에 CHARGED_ON_CLOSED_ORDER 건을 여는 상한 100건 [가정](TICKET_NOT_ISSUED와 같다. 열지 못한 행은 다음 틱에 다시 연다) */
export const CHARGED_CLOSED_CASE_BATCH = 100;

/** 과금 사건 종류(payment-result PAYMENT_RESULT_CHARGE_TYPES). 건의 category가 된다 */
export const CHARGED_CLOSED_EVENT_TYPES = ['APPROVED', 'AWAITING_DEPOSIT'] as const;
export type ChargedClosedEventType = (typeof CHARGED_CLOSED_EVENT_TYPES)[number];

/** 열 후보 한 행. 개인정보·좌석·금액은 없다 */
export interface ChargedClosedCaseTarget {
  readonly orderId: string;
  readonly eventType: ChargedClosedEventType;
}

export function isChargedClosedEventType(v: string): v is ChargedClosedEventType {
  return (CHARGED_CLOSED_EVENT_TYPES as readonly string[]).includes(v);
}

/**
 * CHARGED_ON_CLOSED_ORDER 건 요청의 eventKey: UUID 버전 8(SHA-256('CsCase:CHARGED_ON_CLOSED_ORDER:' + 주문 ID)의 앞 16바이트).
 * 주문마다 고정이라 다시 보내도 ops가 한 건으로 모은다. 닫힌 주문은 다시 열리지 않으므로 세대를 두지 않는다
 */
export function chargedClosedOrderEventKey(orderId: string): string {
  return uuid8(`CsCase:${CHARGED_CLOSED_CS_CASE}:${orderId}`);
}
