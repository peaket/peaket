// 굿즈 주문의 내부 읽기(F-06-5, ADR-0396 결정 5). ops 팬 조회와 core support 문의가 쓴다.
// 주문번호·계정·상태·금액·주문 시각·상품 이름만 싣고 이름·전화·주소·결제 참조는 내보내지 않는다.
import { legacyOrderNumberOf, type ShopOrderDetail } from '../domain/merch-order.js';
import type { ShopOrderStore } from '../domain/merch-ports.js';

export interface MerchFanOrderView {
  orderId: string;
  orderNumber: string;
  fulfillment: string;
  status: string;
  amount: number;
  orderedAt: string;
  itemCount: number;
  title: string;
}

/** 상품 이름 여러 개를 '첫 상품 외 N건'으로 줄인다(개인정보 없음) */
export function merchTitleOf(d: ShopOrderDetail): string {
  const first = d.items[0]?.productName ?? '굿즈 주문';
  return d.items.length > 1 ? `${first} 외 ${d.items.length - 1}건` : first;
}

export function merchFanOrderViewOf(d: ShopOrderDetail): MerchFanOrderView {
  return {
    orderId: d.order.orderId,
    orderNumber: d.order.orderNumber || legacyOrderNumberOf(d.order.orderId),
    fulfillment: d.order.fulfillment,
    status: d.order.status,
    amount: d.order.amount,
    orderedAt: d.order.orderedAt.toISOString(),
    itemCount: d.items.reduce((sum, item) => sum + item.quantity, 0),
    title: merchTitleOf(d),
  };
}

export class MerchFansRead {
  constructor(private readonly store: ShopOrderStore) {}

  /** 주문번호(또는 주문 ID)로 하나. accountId를 주면 그 계정의 주문일 때만 답한다(남의 주문은 404) */
  async byNumber(orderNumber: string, accountId?: string): Promise<{ accountId: string; order: MerchFanOrderView } | undefined> {
    const found = await this.store.findByOrderNumber(orderNumber);
    if (!found) return undefined;
    if (accountId !== undefined && found.order.accountId.toLowerCase() !== accountId.toLowerCase()) return undefined;
    return { accountId: found.order.accountId.toLowerCase(), order: merchFanOrderViewOf(found) };
  }

  /** 계정 묶음의 굿즈 주문 목록(모든 상태). 커서는 `주문시각ms|주문ID`다 */
  async list(
    accountIds: readonly string[],
    limit: number,
    after?: { readonly orderedAtMs: number; readonly orderId: string },
  ): Promise<{ items: MerchFanOrderView[]; nextCursor: string | null }> {
    const page = await this.store.listOrdersForAccounts(accountIds, limit, after);
    return {
      items: page.items.map(merchFanOrderViewOf),
      nextCursor: page.nextCursor === null ? null : `${page.nextCursor.orderedAtMs}|${page.nextCursor.orderId}`,
    };
  }
}
