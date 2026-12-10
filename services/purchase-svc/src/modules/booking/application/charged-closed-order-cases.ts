// 닫힌 주문 과금(CHARGED_ON_CLOSED_ORDER) CS 건 열기(PRF-175, BAT-012, ADR-0106 결정 3, ADR-0400).
// 결제 결과 반영이 보류하며 남긴 후보(charged_closed_order_case, 0046)를 발권 실행기 틱 끝에서 100건 [가정]까지 ops-svc 내부 HTTP로 연다.
// 2xx·accepted: true를 받은 행만 연 시각을 적는다. 실패하면 지표·경고 로그 뒤 다음 틱에 같은 eventKey로 다시 보낸다(ops가 한 건으로 모은다).
// TICKET_NOT_ISSUED 열기(ticket-issue.ts reopenNotIssuedCases)와 같은 꼴이다. 이 층은 어댑터를 가져오지 않는다(포트로만 쓴다).
import type { Clock } from '@peaket/platform';
import { CHARGED_CLOSED_CASE_BATCH, type ChargedClosedCaseTarget } from '../domain/charged-closed-order-case.js';
import type { ChargedClosedCaseNotice, ChargedClosedCaseOutbox, ChargedClosedCaseSignals } from '../domain/ports.js';

export interface ChargedClosedOrderCasesDeps {
  readonly outbox: Pick<ChargedClosedCaseOutbox, 'pending' | 'markOpened'>;
  readonly notice: ChargedClosedCaseNotice;
  readonly clock: Clock;
  /** purchase_cs_case_open_failures_total{kind="CHARGED_ON_CLOSED_ORDER"} */
  readonly failures?: ChargedClosedCaseSignals;
  /** 실행기 오류 한 줄(발권 실행기 로그의 runError와 같은 모양). 던지지 않는다 */
  readonly log?: { runError(e: { readonly what: 'charged-closed-cases'; readonly orderId?: string; readonly err: unknown }): void };
  /** 한 틱의 상한(기본 CHARGED_CLOSED_CASE_BATCH 100 [가정]) */
  readonly batch?: number;
}

export class ChargedClosedOrderCases {
  constructor(private readonly d: ChargedClosedOrderCasesDeps) {}

  /** 열지 않은 후보를 한 번 연다. 행마다 따로 열어 하나가 실패해도 나머지를 이어 간다. 던지지 않는다 */
  async openPending(limit = this.d.batch ?? CHARGED_CLOSED_CASE_BATCH): Promise<{ opened: number; failed: number }> {
    let rows: readonly ChargedClosedCaseTarget[];
    try {
      rows = await this.d.outbox.pending(limit);
    } catch (err) {
      this.#runError(err);
      return { opened: 0, failed: 0 };
    }
    let opened = 0;
    let failed = 0;
    for (const row of rows) {
      const nowMs = this.d.clock.now();
      try {
        await this.d.notice.openChargedClosed({ orderId: row.orderId, eventType: row.eventType, nowMs });
        if (await this.d.outbox.markOpened(row.orderId, nowMs)) opened += 1;
      } catch (err) {
        failed += 1;
        try {
          this.d.failures?.inc('CHARGED_ON_CLOSED_ORDER');
        } catch {
          // 지표 실패는 삼킨다
        }
        this.#runError(err, row.orderId);
      }
    }
    return { opened, failed };
  }

  #runError(err: unknown, orderId?: string): void {
    try {
      this.d.log?.runError({ what: 'charged-closed-cases', err, ...(orderId !== undefined ? { orderId } : {}) });
    } catch {
      // 로그 실패는 삼킨다
    }
  }
}
