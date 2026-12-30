// 원본 DB에서 옮길 표와 칸의 고정 목록(docs/data.md의 정본 칸). 불변식에 필요한 칸만 읽는다(ASVS v5.0.0-14.2.6).
// 예매자 성명·휴대폰(purchase_order.buyer_name·buyer_phone), 가상계좌 번호 같은 개인정보 칸은 넣지 않는다(14.1.1).
// 표·칸 이름은 이 목록에서만 SQL에 들어간다(사용자 입력으로 SQL을 만들지 않는다, 1.2.4).
export const SOURCES = ['purchase', 'payment', 'ticket'] as const;
export type SourceName = (typeof SOURCES)[number];

export interface SourceTable {
  name: string;
  source: SourceName;
  columns: readonly string[];
}

export const SOURCE_TABLES: readonly SourceTable[] = [
  { name: 'purchase_order', source: 'purchase', columns: ['id', 'account_id', 'event_id', 'status', 'amount', 'created_at'] },
  // from_status: P4 발권 기한의 기준 시각을 가른다(결과 모름·입금 대기에서 온 승인 반영은 반영 시각 기준, W9-fix2 PRF-182)
  { name: 'order_event', source: 'purchase', columns: ['order_id', 'seq', 'to_status', 'occurred_at', 'from_status'] },
  { name: 'order_item', source: 'purchase', columns: ['order_id', 'line_no', 'seat_id', 'ticket_id'] },
  // refund_amount: P7(취소 행과 결제 원장)이 status와 함께 합산한다(개인정보 칸 없음)
  { name: 'order_cancellation', source: 'purchase', columns: ['id', 'order_id', 'ticket_id', 'status', 'refund_amount'] },
  { name: 'seat_sale', source: 'purchase', columns: ['event_id', 'seat_id', 'order_id', 'status'] },
  { name: 'purchase_quota', source: 'purchase', columns: ['account_id', 'event_id', 'used', 'limit_count'] },
  { name: 'event_sale', source: 'purchase', columns: ['event_id', 'sellable_seats'] },
  { name: 'ticket_issue_job', source: 'purchase', columns: ['order_id', 'event_id', 'issue_due_at', 'created_at'] },
  // 매표소 판매(ADR-0648): P5는 종이 표를, P9는 판매와 결제·좌석을 잇는다. 판 사람 계정과 기기는 읽지 않는다
  { name: 'walkup_sale', source: 'purchase', columns: ['id', 'status', 'amount', 'refund_amount', 'refund_status'] },
  { name: 'walkup_sale_item', source: 'purchase', columns: ['sale_id', 'seat_id', 'ticket_id'] },
  // 초대권(ADR-0712): P5는 결제 없는 표를 가르고, P10은 유보 줄과 견준다. 받는 사람의 이름과 번호는 읽지 않는다
  { name: 'invitation', source: 'purchase', columns: ['id', 'reservation_id', 'status', 'ticket_id'] },
  // order_kind: P3·P4는 TICKET 결제만 본다(굿즈·부가 상품 MERCH는 purchase 주문·발권이 없다). P1·P2·P6은 모든 결제(docs/verification.md §2.5, ADR-0299 결정 1)
  // P7은 TICKET만 보고(P8은 DEPOSIT_CANCELED를 뺀 모든 order_kind를 본다). cancelled_amount는 결제 원장 누적 취소액, failure_category는 입금 전 취소(DEPOSIT_CANCELED) 제외에 쓴다(개인정보 칸 없음)
  { name: 'payment', source: 'payment', columns: ['id', 'order_id', 'event_id', 'pg', 'amount', 'status', 'approved_at', 'order_kind', 'cancelled_amount', 'failure_category'] },
  { name: 'payment_event', source: 'payment', columns: ['payment_id', 'seq', 'type', 'occurred_at'] },
  { name: 'payment_cancel', source: 'payment', columns: ['id', 'payment_id', 'amount', 'status', 'canceled_at'] },
  {
    name: 'settlement_statement',
    source: 'payment',
    columns: ['id', 'kind', 'event_id', 'pg', 'gross_amount', 'refund_amount', 'payout_amount', 'revision', 'excluded_payments', 'status'],
  },
  { name: 'statement_source', source: 'payment', columns: ['statement_id', 'source_id', 'kind', 'payment_id', 'amount'] },
  { name: 'payout', source: 'payment', columns: ['id', 'statement_id', 'amount', 'status'] },
  { name: 'partner_receivable', source: 'payment', columns: ['id', 'amount', 'remaining'] },
  { name: 'receivable_movement', source: 'payment', columns: ['id', 'receivable_id', 'kind', 'amount'] },
  { name: 'reconciliation_run', source: 'payment', columns: ['id', 'pg', 'recon_date', 'status'] },
  { name: 'ticket', source: 'ticket', columns: ['id', 'event_id', 'seat_id', 'status'] },
];

export type TableName = (typeof SOURCE_TABLES)[number]['name'];

export const tableByName = (name: string): SourceTable => {
  const t = SOURCE_TABLES.find((x) => x.name === name);
  if (!t) throw new Error(`모르는 원본 표: ${name}`);
  return t;
};
