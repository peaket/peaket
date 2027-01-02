// 상품 정산서 원천(settlement §4.5 'shop에서 넘겨받는 값'). payment-svc가 주 단위로 읽어 간다.
import type { MerchOrderStore } from '../domain/merch-ports.js';
import { MerchProblem, kstDayStart, type ProductSettlementItem, type RefundedOrderPage, type SettlementReturnFee, type UnsettledOrder } from '../domain/merch.js';

export interface ProductSettlementQuery {
  /** 없으면 아직 정산되지 않은 항목 전부다. 있으면 92일까지만 읽는다(앞 판의 payment-svc) */
  from?: string | undefined;
  to: string;
}

export class MerchSettlements {
  constructor(private readonly store: MerchOrderStore) {}

  async list(q: ProductSettlementQuery): Promise<{ items: ProductSettlementItem[]; from?: string; to: string }> {
    const to = kstDayStart(q.to);
    if (q.from === undefined) return { items: await this.store.listSettlementItems(undefined, q.to), to: q.to };
    const from = kstDayStart(q.from);
    if (to.getTime() < from.getTime()) throw new MerchProblem('invalid-query', { detail: '시작일이 끝일보다 늦습니다' });
    if (to.getTime() - from.getTime() > 92 * 24 * 60 * 60 * 1000) throw new MerchProblem('invalid-query', { detail: '한 번에 92일까지만 읽을 수 있습니다' });
    return { items: await this.store.listSettlementItems(q.from, q.to), from: q.from, to: q.to };
  }

  /** payment-svc가 정산서에 실은 항목을 알려 왔다. 다음 원천에서 뺀다(ADR-0538 결정 2) */
  async markSettled(statementId: string, itemIds: readonly string[], returnFeeRefundIds: readonly string[] = []): Promise<void> {
    if (itemIds.length > 0) await this.store.markSettled(statementId, itemIds);
    if (returnFeeRefundIds.length > 0) await this.store.markReturnFeesSettled(statementId, returnFeeRefundIds);
  }

  /** 판매자에게 줄 반품 배송비(ADR-0539). 정산 기준일은 환급이 끝난 날이다 */
  async returnFees(to: string): Promise<{ fees: SettlementReturnFee[] }> {
    kstDayStart(to);
    return { fees: await this.store.listReturnFees(to) };
  }

  /** 끝난 환급과 그 주문의 지금까지의 환급(계산 뒤 환급 미수금의 원천, ADR-0538 결정 4) */
  async refunded(after: { at: Date; refundId: string }, limit: number): Promise<RefundedOrderPage> {
    return this.store.listRefundedOrders(after, limit);
  }

  /** 한 판매자의 정산 대기 금액 원천(ADR-0525 결정 1). 이미 정산서에 든 항목은 받는 쪽이 뺀다 */
  async unsettled(promoterId: string): Promise<{ orders: UnsettledOrder[] }> {
    return { orders: await this.store.listUnsettledOrders(promoterId) };
  }
}
