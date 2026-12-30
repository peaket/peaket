// 취소 시점별 공제율 표의 줄(POL-032, 소비자분쟁해결기준 공연업, ADR-0695).
// 판매자가 기본보다 낮게 정한 공연이면 그 공제율이다. 계산은 구매 서버의 환불과 같은 함수를 쓴다.
import { refundFeeTable, type RefundFeeBand, type RefundFeeRow } from '@peaket/validation/refund-fee';

export interface CancelFeeRow {
  when: string;
  /** 데스크톱 가로 표의 열 이름 */
  short: string;
  fee: string;
}

const WITHIN_24_HOURS: CancelFeeRow = { when: '예매 후 24시간 안', short: '예매 후 24시간', fee: '없음' };

function whenOf({ from, to }: RefundFeeRow): Pick<CancelFeeRow, 'when' | 'short'> {
  if (from === null) return { when: `관람일 ${to}일 전까지`, short: `${to}일 전까지` };
  if (to === 0) return { when: '공연 당일 시작 전까지', short: '당일' };
  if (from === to) return { when: `관람일 ${to}일 전`, short: `${to}일 전` };
  return { when: `관람일 ${from}~${to}일 전`, short: `${from}~${to}일 전` };
}

/** 판매자의 공제율 구간 → 표의 줄. 빈 목록이면 기본 공제표다 */
export function cancelFeeRows(refundFees: readonly RefundFeeBand[]): CancelFeeRow[] {
  return [WITHIN_24_HOURS, ...refundFeeTable(refundFees).map((row) => ({ ...whenOf(row), fee: row.rate === 0 ? '없음' : `${row.rate}%` }))];
}
