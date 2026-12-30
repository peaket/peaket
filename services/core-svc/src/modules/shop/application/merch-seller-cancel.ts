// 판매자가 보낼 수 없는 주문을 취소한다(POST /v1/partner/merch-orders/{orderId}/cancellations, ADR-0674 결정 7, 전자상거래법 제15조 제2항).
// 보내거나 건네기 전(READY)의 항목만 받고, 남은 항목을 모두 취소하면 처음 배송비까지 돌려준다. 재고는 돌리지 않는다.
// 같은 요청을 다시 보내면 이미 취소한 항목의 지금 상태로 답한다. 항목 상태가 멱등의 근거라 멱등 키를 받지 않는다.
import { cancelCompletesOrder, escrowPartialNotAllowed, isValidItemIdList, merchCancelNotAllowed, badRequest, orderNotFound, type ShopOrderItem } from '../domain/merch-order.js';
import { awaitsPurchaseConfirmation } from '../domain/merch-escrow.js';
import type { ShopOrderStore } from '../domain/merch-ports.js';
import { type ShopLogger, silentShopLogger } from './shop-signals.js';
import type { SystemRefunds } from './system-refunds.js';

export interface SellerCancellationView {
  itemIds: string[];
  /** 이번에 돌려주는 금액(원). 이미 취소한 요청이면 0이다 */
  refundAmount: number;
  status: 'REFUNDED' | 'REFUND_PENDING';
}

const cancelledBySeller = (i: ShopOrderItem): boolean => i.cancelReason === 'SELLER_UNAVAILABLE' && (i.status === 'CANCELLED' || i.status === 'REFUNDED');

export class MerchSellerCancel {
  readonly #log: ShopLogger;

  constructor(private readonly d: { store: Pick<ShopOrderStore, 'findOrder'>; refunds: Pick<SystemRefunds, 'start'>; logger?: ShopLogger }) {
    this.#log = d.logger ?? silentShopLogger;
  }

  /** @throws ShopProblem 400 invalid-body · 404 not-found(다른 파트너의 주문도 같다) · 409 merch-cancel-not-allowed·escrow-partial-not-allowed */
  async run(promoterId: string, orderId: string, itemIds?: readonly string[]): Promise<SellerCancellationView> {
    if (itemIds !== undefined && !isValidItemIdList(itemIds)) throw badRequest('invalid-body');
    const detail = await this.d.store.findOrder(orderId.toLowerCase());
    if (!detail || detail.order.promoterId !== promoterId) throw orderNotFound();
    if (detail.order.status !== 'PAID') throw merchCancelNotAllowed();
    const wanted = itemIds?.map((id) => id.toLowerCase());
    const selected = wanted ? detail.items.filter((i) => wanted.includes(i.itemId)) : detail.items.filter((i) => i.status === 'READY' || cancelledBySeller(i));
    if (wanted && selected.length !== new Set(wanted).size) throw orderNotFound();
    if (selected.length > 0 && selected.every(cancelledBySeller)) return doneView(selected);
    const ready = wanted ? selected : selected.filter((i) => i.status === 'READY');
    if (ready.length === 0 || ready.some((i) => i.status !== 'READY')) throw merchCancelNotAllowed();
    if (awaitsPurchaseConfirmation(detail.order) && !cancelCompletesOrder(detail, ready)) throw escrowPartialNotAllowed();
    const started = await this.d.refunds.start(detail.order.orderId, ready.map((i) => i.itemId), 'SELLER_UNAVAILABLE');
    // 팬이 먼저 취소했거나 그사이 송장이 등록됐다
    if (!started) throw merchCancelNotAllowed();
    this.#log.info({ kind: 'partner-merch-cancel', promoterId, orderId: detail.order.orderId, items: started.itemIds.length }, '파트너가 보낼 수 없는 굿즈 주문을 취소했다');
    return { itemIds: started.itemIds, refundAmount: started.amount, status: started.outcome === 'CANCELLED' ? 'REFUNDED' : 'REFUND_PENDING' };
  }
}

const doneView = (items: readonly ShopOrderItem[]): SellerCancellationView => ({
  itemIds: items.map((i) => i.itemId),
  refundAmount: 0,
  status: items.every((i) => i.status === 'REFUNDED') ? 'REFUNDED' : 'REFUND_PENDING',
});
