// 공연이나 표가 취소되면 딸린 굿즈·부가 상품을 환급한다(ADR-0674 결정 5·6, docs/planning/03 §1.4 '판매자 사정'·'연결 티켓', §2.13 I2).
// - 회차 취소: 릴레이 리더가 1분 [가정]마다 취소된 회차의 READY 항목(현장 수령 굿즈, 부가 상품)을 찾는다. 사건을 놓쳐도 다음 바퀴가 찾는다.
// - 표 취소·무효: core-svc 소비자가 trade.tickets를 받아 그 표의 부가 상품을 취소한다. 입장이 시작된 뒤의 취소는 환급하지 않는다.
import type { ShopOrderStore } from '../domain/merch-ports.js';
import type { SystemRefunds } from './system-refunds.js';

/** 한 바퀴에 보는 주문 200건 [가정]. 남은 주문은 다음 바퀴가 본다 */
const EVENT_ORDER_BATCH = 200;

export interface MerchLinkedCancelDeps {
  store: Pick<ShopOrderStore, 'cancelledEventItems' | 'addonItems' | 'eventEntryOpensAt'>;
  refunds: Pick<SystemRefunds, 'start'>;
}

export class MerchLinkedCancel {
  /** 앞 환급의 결과를 몰라 시작하지 못한 주문. 1분마다 같은 경보를 내지 않게 이 프로세스 동안 건너뛴다 */
  readonly #stuck = new Set<string>();

  constructor(private readonly d: MerchLinkedCancelDeps) {}

  /** 취소된 회차에 걸린 상품을 환급한다(리더 반복 한 바퀴) */
  async cancelledEvents(): Promise<{ orders: number }> {
    let orders = 0;
    for (const { orderId, itemIds } of await this.d.store.cancelledEventItems(EVENT_ORDER_BATCH)) {
      if (this.#stuck.has(orderId)) continue;
      if (await this.d.refunds.start(orderId, itemIds, 'EVENT_CANCELLED')) orders += 1;
      else this.#stuck.add(orderId);
    }
    return { orders };
  }

  /** 표 한 장이 취소·무효가 됐다. 같은 사건을 다시 받아도 READY 항목이 없어 아무 일도 하지 않는다 */
  async ticketCancelled(ticketId: string, cancelledAtMs: number): Promise<void> {
    const ready = (await this.d.store.addonItems(ticketId)).filter((i) => i.status === 'READY');
    const eventId = ready[0]?.eventId;
    if (!eventId) return;
    const entryOpensAt = await this.d.store.eventEntryOpensAt(eventId);
    if (entryOpensAt !== null && cancelledAtMs >= entryOpensAt.getTime()) return;
    const byOrder = new Map<string, string[]>();
    for (const i of ready) byOrder.set(i.orderId, [...(byOrder.get(i.orderId) ?? []), i.itemId]);
    for (const [orderId, itemIds] of byOrder) await this.d.refunds.start(orderId, itemIds, 'TICKET_CANCELLED');
  }
}
