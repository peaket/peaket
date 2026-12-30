// SCR-037 매표소 판매 기록을 CSV로 바꾼다(ADR-0692, docs/features/box-office.md §8.1). 한 줄이 판매 한 건이다.
import type { PartnerWalkupSale } from '@peaket/api-client/model';
import { csvText } from '../../../shared/lib/csv.ts';
import { kstFull } from '../../../shared/lib/kst.ts';

type Cancellation = NonNullable<PartnerWalkupSale['cancellation']>;

const HEAD = ['판매 시각', '판매 번호', '좌석', '장수', '판매 금액', '다시 뽑은 횟수', '상태', '취소 시각', '취소 까닭', '환불 금액', '환불 상태'];
const REASONS: Readonly<Record<Cancellation['reason'], string>> = { MISTAKE: '담당자 실수', CUSTOMER: '고객 사정', EVENT_CANCELLED: '회차 취소', EVENT_POSTPONED: '연기 환불' };
const REFUNDS: Readonly<Record<Cancellation['refundStatus'], string>> = { DONE: '돌려줌', PENDING: '돌려주는 중', FAILED: '결제사 거절(PEAKET 처리 중)' };

export function boxOfficeSalesCsv(sales: readonly PartnerWalkupSale[]): string {
  return csvText([HEAD, ...sales.map(rowOf)]);
}

function rowOf({ soldAt, saleId, seats, amount, reissueCount, cancellation: c }: PartnerWalkupSale): string[] {
  const sale = [kstFull(soldAt), saleId, seats.map((s) => `${s.label}(${s.tierName})`).join(' / '), String(seats.length), String(amount), String(reissueCount)];
  return c ? [...sale, '취소', kstFull(c.canceledAt), REASONS[c.reason], String(c.refundAmount), REFUNDS[c.refundStatus]] : [...sale, '판매', '', '', '', ''];
}
