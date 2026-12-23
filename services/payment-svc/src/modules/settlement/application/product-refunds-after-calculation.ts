// 상품 정산서를 계산한 뒤의 환급을 미수금으로 잡는다(settlement §4.5·§7, ADR-0538 결정 4~6, J-T48).
// 정산 일꾼 30분 tick이 core-svc의 끝난 환급을 (끝난 시각, 환급 ID) 차례로 훑어, 그 주문의 항목 값·처음 배송비가 든 정산서마다 모자란 몫만 한 행으로 만든다.
// - 읽은 자리에서 하루를 되돌아가 다시 읽는다. 계산이 원천을 읽은 뒤 정산서를 쓰기 전에 끝난 환급은, 처음 훑을 때 정산서가 없어 그냥 지나가기 때문이다.
//   같은 환급을 여러 번 보아도 늘지 않는다: 저장소가 정산서를 잠그고 '누적 환급 − 정산서의 환급 − 이미 만든 미수금'만 넣는다.
// - 정산서에 들지 않은 항목의 환급은 미수금이 아니다(계산 전 환급은 정산서의 환급에 들거나 항목이 빠진다).
import { uuidv7, type Clock } from '@peaket/platform';
import type { ProductSettlementSource, SettlementSignals, SettlementStore } from '../domain/ports.js';
import { refundReceivable, type RefundedProductOrder } from '../domain/settlement.js';

export interface ProductRefundsAfterCalculationDeps {
  readonly store: SettlementStore;
  readonly products?: ProductSettlementSource | undefined;
  readonly clock: Clock;
  readonly signals?: SettlementSignals | undefined;
}

/** 한 쪽에 읽는 환급 200건 [가정] */
export const PRODUCT_REFUND_PAGE = 200;
/** 다시 읽는 구간. 정산 계산 한 번이 걸리는 시간(분 단위)보다 넉넉해야 한다 [가정] */
export const PRODUCT_REFUND_REREAD_MS = 24 * 60 * 60 * 1_000;
const SCAN_NAME = 'PRODUCT_REFUND' as const;
const FIRST_ID = '00000000-0000-0000-0000-000000000000';

export class ProductRefundsAfterCalculation {
  constructor(private readonly d: ProductRefundsAfterCalculationDeps) {}

  /** 새로 만든 미수금 수. 원천이 답하지 않으면 던지고, 다음 tick이 저장한 자리부터 다시 본다 */
  async run(limit = PRODUCT_REFUND_PAGE): Promise<{ created: number }> {
    const source = this.d.products;
    if (!source?.listRefundedOrders) return { created: 0 };
    let readThrough = (await this.d.store.findRefundScan(SCAN_NAME))?.readThrough.getTime() ?? 0;
    let after = { at: new Date(Math.max(0, readThrough - PRODUCT_REFUND_REREAD_MS)), refundId: FIRST_ID };
    let created = 0;
    for (;;) {
      const page = await source.listRefundedOrders(after, limit);
      created += await this.#record(page.orders);
      const last = page.refunds.at(-1);
      if (last && last.refundedAt.getTime() > readThrough) {
        readThrough = last.refundedAt.getTime();
        await this.d.store.saveRefundScan({ name: SCAN_NAME, readThrough: last.refundedAt, readThroughPaymentId: last.refundId, updatedAt: new Date(this.d.clock.now()) });
      }
      if (!last || page.refunds.length < limit) break;
      after = { at: last.refundedAt, refundId: last.refundId };
    }
    if (created > 0) this.d.signals?.refundReceivableCreated?.(created);
    return { created };
  }

  async #record(orders: readonly RefundedProductOrder[]): Promise<number> {
    const refundedOf = new Map<string, number>();
    const rateOf = new Map<string, number>();
    for (const o of orders) {
      if (o.shippingRefunded > 0) refundedOf.set(o.orderId, o.shippingRefunded);
      for (const i of o.items) {
        rateOf.set(i.itemId, i.commissionRateBp);
        if (i.refundedAmount > 0) refundedOf.set(i.itemId, i.refundedAmount);
      }
    }
    let created = 0;
    for (const line of await this.d.store.findProductSources([...refundedOf.keys()])) {
      // 배송비의 수수료율은 배송비를 실은 항목의 것이다. 정산서도 그 항목의 수수료율로 계산했다
      const commissionRateBp = rateOf.get(line.paymentId);
      if (commissionRateBp === undefined) throw new Error('환급된 주문에 정산한 항목이 없다');
      const made = await this.d.store.recordProductRefund({ statementId: line.statementId, sourceId: line.sourceId, refunded: refundedOf.get(line.sourceId)! }, (statement, refundAmount, cumulative) =>
        refundReceivable(statement, { receivableId: uuidv7(this.d.clock), sourceId: line.sourceId, refundAmount, cumulative, commissionRateBp, now: new Date(this.d.clock.now()) }),
      );
      if (made) created += 1;
    }
    return created;
  }
}
