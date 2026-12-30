// 종이 표를 CS가 대신 접수하는 규칙(ADR-0691, docs/features/box-office.md §6.5). 구매자를 모르므로 표 번호와 카드 영수증으로 산 사람임을 확인한다.
import { canRefundForPostponement, type EventPostponement, type WalkupSale } from './walkup-sale.js';

/** 영수증의 승인 시각과 우리가 승인을 확인한 시각의 차이 상한 10분 [가정]. 결제사 답이 늦은 결제를 덮는다 */
export const RECEIPT_TIME_TOLERANCE_MS = 10 * 60_000;

export type PaperClaim = 'POSTPONEMENT_REFUND' | 'CANCELLATION_COMPENSATION';
export type PaperCompensationStatus = 'ACCOUNT_PENDING' | 'REQUESTED' | 'PAID' | 'FAILED';

/** 관객이 든 카드 영수증에서 CS가 옮겨 적은 값 */
export interface CardReceipt {
  readonly amount: number;
  readonly paidAtMs: number;
}

export interface PaperCompensation {
  readonly compensationId: string;
  readonly saleId: string;
  readonly eventId: string;
  readonly amount: number;
  readonly status: PaperCompensationStatus;
  /** 표와 영수증을 확인한 관리 계정 */
  readonly receivedBy: string;
  readonly accountLast4?: string;
}

/** 배상 대상 회차 취소(주최 측 귀책·공연 내용 변경) */
export interface CompensableCancellation {
  readonly requestId: string;
  readonly fault: 'ORGANIZER' | 'CONTENT_CHANGE';
}

export function receiptMatches(sale: Pick<WalkupSale, 'amount' | 'soldAtMs'>, receipt: CardReceipt): boolean {
  return sale.soldAtMs !== undefined && sale.amount === receipt.amount && Math.abs(receipt.paidAtMs - sale.soldAtMs) <= RECEIPT_TIME_TOLERANCE_MS;
}

/** 지금 접수할 수 있는 일. 배상은 회차 취소로 표값을 돌려준 판매만이다. 그 전에 스스로 취소한 표는 배상 대상이 아니다 */
export function availableClaims(q: { sale: WalkupSale; postponement?: EventPostponement; cancellation?: CompensableCancellation; compensation?: PaperCompensation; nowMs: number }): PaperClaim[] {
  const { sale } = q;
  if (sale.status === 'SOLD') return canRefundForPostponement(sale, q.postponement, q.nowMs) ? ['POSTPONEMENT_REFUND'] : [];
  const isCancelledEventSale = sale.cancellation?.reason === 'EVENT_CANCELLED';
  return isCancelledEventSale && q.cancellation !== undefined && q.compensation === undefined ? ['CANCELLATION_COMPENSATION'] : [];
}
