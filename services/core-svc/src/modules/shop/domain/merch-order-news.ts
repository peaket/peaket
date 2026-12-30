// 굿즈 주문의 확인·입금 안내·발송·취소 소식(ADR-0681, docs/features/notify.md §4.21).

/** 이만큼 안에 생긴 소식을 본다 [가정]. 알림은 같은 소식을 한 번만 보낸다 */
export const MERCH_NEWS_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface MerchOrderNews {
  readonly orderId: string;
  readonly accountId: string;
  readonly result: 'DEPOSIT_REQUESTED' | 'PAID' | 'SHIPPED' | 'CANCELLED' | 'REFUND_ACCOUNT_REQUIRED';
  /** 취소와 환불 계좌 소식의 환급. 한 주문에 여럿일 수 있다 */
  readonly refundId?: string;
  /** 사는 사람이 하지 않은 취소의 까닭(ADR-0674) */
  readonly reason?: string;
  /** 결제 금액(배송비 포함). 취소면 돌려줄 금액 */
  readonly amount?: number;
  /** 입금 기한(ISO 8601) */
  readonly dueAt?: string;
  readonly trackingNo?: string;
  readonly sellerName?: string;
}

/** 판매자가 도착을 확인해야 하는 반품 요청(ADR-0682) */
export interface MerchReturnRequest {
  readonly orderId: string;
  readonly orderNumber: string;
  readonly promoterId: string;
  readonly requestedAt: Date;
}

export interface MerchOrderNewsStore {
  /** 그 뒤에 결제됐거나, 입금을 기다리거나, 보냈거나, 사는 사람이 아닌 쪽에서 취소한 주문의 소식. 오래된 것부터 */
  since(sinceMs: number, limit: number): Promise<readonly MerchOrderNews[]>;
  /** 그 뒤에 들어온 반품 요청. 함께 요청한 상품들은 하나다. 티켓에 딸린 상품은 고객센터가 판단하므로 뺀다 */
  returnsRequestedSince(sinceMs: number, limit: number): Promise<readonly MerchReturnRequest[]>;
}

export const MERCH_ORDER_NEWS_STORE = Symbol.for('peaket.shop.merch-order-news-store');
