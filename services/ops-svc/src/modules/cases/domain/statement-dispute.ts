// CS 처리함 '정산 이의' 건이 보이는 정산서와 이의 하나(openapi CsCaseDetail.statementDispute, docs/features/settlement.md §4.2·§9).

export interface StatementDispute {
  readonly statementId: string;
  readonly kind: 'EVENT' | 'PRODUCT';
  readonly eventId: string | null;
  readonly periodStart: string | null;
  readonly periodEnd: string | null;
  readonly grossAmount: number;
  readonly refundAmount: number;
  readonly commissionAmount: number;
  readonly commissionVat: number;
  readonly offsetAmount: number;
  readonly payoutAmount: number;
  readonly status: string;
  readonly disputeDueAt: string | null;
  readonly disputeId: string;
  readonly disputeReasonCode: 'GROSS_AMOUNT' | 'REFUND_AMOUNT' | 'COMMISSION' | 'OFFSET' | 'OTHER';
  readonly disputeDetail: string | null;
  readonly disputedAt: string;
  readonly disputeResult: 'ADJUSTED' | 'DISMISSED' | 'SUPERSEDED' | null;
}

/** 정산서와 이의를 가진 payment-svc. 이의가 없으면 undefined이고, 확인하지 못하면 던진다 */
export interface StatementDisputes {
  find(statementId: string): Promise<StatementDispute | undefined>;
}
