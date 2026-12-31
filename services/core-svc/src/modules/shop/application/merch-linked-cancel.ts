// 공연이나 표가 취소되면 딸린 굿즈·부가 상품을 환급한다(ADR-0674 결정 5·6, docs/planning/03 §1.4 '판매자 사정'·'연결 티켓', §2.13 I2).
// - 회차 취소: 릴레이 리더가 1분 [가정]마다 취소된 회차의 READY 항목(현장 수령 굿즈, 부가 상품)을 찾는다. 사건을 놓쳐도 다음 바퀴가 찾는다.
// - 표 취소·무효: core-svc 소비자가 trade.tickets를 받아 그 표의 부가 상품을 취소한다. 입장이 시작된 뒤의 취소는 환급하지 않는다.
//   아직 입금을 기다리는 주문도 있으므로 표가 끝난 때를 항목에 적어 둔다. 릴레이 리더가 1분 [가정]마다 다시 보고, 뒤늦게 결제가 끝난 것을 환급한다.
import type { ShopOrderStore } from '../domain/merch-ports.js';
import type { SystemRefunds } from './system-refunds.js';

/** 한 바퀴에 보는 주문 200건 [가정]. 남은 주문은 다음 바퀴가 본다 */
const EVENT_ORDER_BATCH = 200;

export interface MerchLinkedCancelDeps {
  store: Pick<ShopOrderStore, 'cancelledEventItems' | 'markLinkedTicketEnded' | 'endedTicketItems'>;
  refunds: Pick<SystemRefunds, 'start'>;
}

export class MerchLinkedCancel {
  /** 앞 환급의 결과를 몰라 시작하지 못한 주문. 1분마다 같은 경보를 내지 않게 이 프로세스 동안 건너뛴다 */
  readonly #stuck = new Set<string>();

  constructor(private readonly d: MerchLinkedCancelDeps) {}

  /** 취소된 회차에 걸린 상품을 환급한다(리더 반복 한 바퀴) */
  async cancelledEvents(): Promise<{ orders: number }> {
    return this.#refundAll(await this.d.store.cancelledEventItems(EVENT_ORDER_BATCH), 'EVENT_CANCELLED');
  }

  /** 취소된 표에 딸렸는데 환급하지 못한 상품을 환급한다(리더 반복 한 바퀴). 표를 취소한 뒤에 입금된 주문이 여기서 걸린다 */
  async endedTickets(): Promise<{ orders: number }> {
    return this.#refundAll(await this.d.store.endedTicketItems({ limit: EVENT_ORDER_BATCH }), 'TICKET_CANCELLED');
  }

  /** 표 한 장이 취소·무효가 됐다. 같은 사건을 다시 받아도 READY 항목이 없어 아무 일도 하지 않는다 */
  async ticketCancelled(ticketId: string, cancelledAtMs: number): Promise<void> {
    await this.d.store.markLinkedTicketEnded(ticketId, cancelledAtMs);
    for (const { orderId, itemIds } of await this.d.store.endedTicketItems({ limit: EVENT_ORDER_BATCH, ticketId })) await this.d.refunds.start(orderId, itemIds, 'TICKET_CANCELLED');
  }

  async #refundAll(found: readonly { orderId: string; itemIds: string[] }[], reason: 'EVENT_CANCELLED' | 'TICKET_CANCELLED'): Promise<{ orders: number }> {
    let orders = 0;
    for (const { orderId, itemIds } of found) {
      if (this.#stuck.has(orderId)) continue;
      if (await this.d.refunds.start(orderId, itemIds, reason)) orders += 1;
      else this.#stuck.add(orderId);
    }
    return { orders };
  }
}
