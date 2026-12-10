// 알림 미도달 CS 건(NOTIFICATION_UNDELIVERED, notify §4.10.1, ADR-0389, d5 §7.6).
// 503(알림 발송기에 닿지 못함)일 때 같은 deliveryId의 열린 건을 열거나 그대로 쓴다(store.open이 멱등이다).
// 대상은 deliveryId이고 받는 사람 원문·주문 원문은 넣지 않는다. 기한은 1영업일 [가정]이다.
import { randomUUID } from 'node:crypto';
import { deadlinesOf, weekendOnlyCalendar, type BusinessCalendar, type CsCaseStore } from '../../cases/index.js';
import type { NotificationUndeliveredCases } from '../domain/ports.js';

export const NOTIFICATION_UNDELIVERED_DETAIL = '알림 다시 보내기를 요청했지만 알림 발송기에 닿지 못했습니다. 다시 시도하고, 계속 실패하면 팬에게 다른 채널로 확인 안내를 보냅니다.';

export class CsUndeliveredCases implements NotificationUndeliveredCases {
  readonly #calendar: BusinessCalendar;

  constructor(
    private readonly store: CsCaseStore,
    calendar?: BusinessCalendar,
  ) {
    this.#calendar = calendar ?? weekendOnlyCalendar;
  }

  async ensure(input: { deliveryId: string; nowMs: number }): Promise<{ caseId: string } | undefined> {
    const due = deadlinesOf({ kind: 'NOTIFICATION_UNDELIVERED', category: 'RESEND_UNAVAILABLE', baseMs: input.nowMs }, this.#calendar);
    const c = await this.store.open({
      caseId: randomUUID(),
      kind: 'NOTIFICATION_UNDELIVERED',
      targetRef: input.deliveryId,
      category: 'RESEND_UNAVAILABLE',
      progressDueAtMs: due.progressDueMs,
      resultDueAtMs: due.resultDueMs,
      detail: NOTIFICATION_UNDELIVERED_DETAIL,
      nowMs: input.nowMs,
    });
    return { caseId: c.caseId };
  }
}
