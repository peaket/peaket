// 회차 취소·연기 알림에 쓰는 한 주문의 양도 상황(ADR-0680, docs/features/notify.md §4.19).

export type EventChange = 'CANCELLED' | 'POSTPONED';

/** 한 번에 묻는 좌석 수 상한 */
export const ORDER_TRANSFERS_SEAT_MAX = 100;

export interface OrderTransfers {
  /** 양도받아 지금 표를 가진 사람(결제자는 뺀다). 여러 장이어도 한 번만 있다 */
  readonly holderAccountIds: readonly string[];
  /** 수락 전에 이번 취소·연기로 거둔(또는 곧 거둘) 양도 요청 수 */
  readonly withdrawnOffers: number;
}

export interface OrderTransferReads {
  read(q: { readonly orderId: string; readonly seatIds: readonly string[]; readonly change: EventChange }): Promise<OrderTransfers>;
}
