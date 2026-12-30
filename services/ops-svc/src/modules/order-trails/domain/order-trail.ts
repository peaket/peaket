// 주문 하나가 겪은 일(SCR-031 ③, ADR-0679). 원천은 purchase-svc의 주문 상태 이력·홀드 원장이고 여기서는 읽기만 한다. 시각은 ISO 8601 글이다.
export interface OrderTrail {
  order: {
    orderId: string;
    bookingNo: string | null;
    accountId: string;
    eventId: string;
    status: string;
    amount: number;
    createdAt: string;
    failureReason: string | null;
    seats: { seatId: string; seatLabel: string | null; tierName: string | null; unitPrice: number; ticketId: string | null }[];
  };
  statusChanges: { seq: number; fromStatus: string | null; toStatus: string; cause: string; actorKind: 'FAN' | 'ADMIN' | 'SYSTEM'; actorId: string | null; occurredAt: string }[];
  paymentAttempts: { pg: string; status: string; createdAt: string; acceptedAt: string | null }[];
  cancellations: { ticketId: string; status: string; reason: string; deductionAmount: number; refundAmount: number; requestedAt: string; statusChangedAt: string }[];
  /** 이 주문의 좌석을 누가 언제 잡고 샀는지. 다른 주문의 것도 든다 */
  seatUses: { seatId: string; seatLabel: string | null; kind: 'HOLD' | 'SALE'; status: string; accountId: string | null; orderId: string | null; occurredAt: string; expiresAt: string | null }[];
}

export interface OrderTrails {
  /** 예매번호나 주문 ID로 찾는다. 없으면 undefined, 읽지 못하면 던진다 */
  find(ref: string): Promise<OrderTrail | undefined>;
}
