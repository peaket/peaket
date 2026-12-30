// 종이 표를 산 사람의 접수(ADR-0691, docs/features/box-office.md §6.5)에서 ops-svc가 쓰는 값과 포트. 판매 기록과 배상의 주인은 purchase-svc다.
export type CompensationStatus = 'ACCOUNT_PENDING' | 'REQUESTED' | 'PAID' | 'FAILED';
export type SaleCancelReason = 'MISTAKE' | 'CUSTOMER' | 'EVENT_CANCELLED' | 'EVENT_POSTPONED';

export interface PaperTicketCompensation {
  readonly compensationId: string;
  readonly amount: number;
  readonly status: CompensationStatus;
  readonly accountLast4?: string;
}

export interface PaperTicket {
  readonly eventId: string;
  readonly seatLabel: string;
  readonly tierName: string;
  readonly ticketsInSale: number;
  readonly saleStatus: 'SOLD' | 'CANCELED';
  readonly cancellation?: { readonly reason: SaleCancelReason; readonly refundStatus: 'PENDING' | 'DONE' | 'FAILED' };
  readonly refundWindowClosesAt?: string;
  readonly compensation?: PaperTicketCompensation;
  readonly claims: readonly ('POSTPONEMENT_REFUND' | 'CANCELLATION_COMPENSATION')[];
}

export interface CardReceipt {
  readonly amount: number;
  readonly paidAt: string;
}

/** 배상을 받을 계좌. 송금 요청에만 싣고 저장·로그·감사 기록에 남기지 않는다(POL-014) */
export interface PayoutAccount {
  readonly bankCode: string;
  readonly accountNumber: string;
  readonly holderName: string;
}

/** purchase-svc의 매표소 내부 경로. 거절은 purchase-svc가 준 문제 이름 그대로, 답하지 않으면 503 dependency-unavailable로 던진다 */
export interface BoxOfficeClaims {
  look(ticketId: string): Promise<PaperTicket>;
  refundPostponed(q: { ticketId: string; receipt: CardReceipt; receivedBy: string }): Promise<PaperTicket>;
  claimCompensation(q: { ticketId: string; receipt: CardReceipt; receivedBy: string }): Promise<PaperTicketCompensation>;
  sendCompensation(q: { compensationId: string; account: PayoutAccount; sentBy: string }): Promise<PaperTicketCompensation>;
}
