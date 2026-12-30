// @peaket/validation/refund-fee: 티켓 취소 공제율(POL-032, ADR-0695). 구매 서버의 환불 계산과 팬 화면의 공제표가 같은 함수를 쓴다.
// 팬 화면의 첫 묶음에 실리므로 zod를 가져오지 않는다.
// 남은 날(daysLeft)은 공연일까지 남은 달력일(공연장 현지, docs/features/payment.md §4.1)이고 공연일 당일이 0이다.

/** 판매자가 정한 공제율 구간 하나. 양 끝 날을 넣고, rate는 정수 %다 */
export interface RefundFeeBand {
  readonly daysLeft: { readonly gte: number; readonly lte: number };
  readonly rate: number;
}

/** 공제율을 정하는 규칙에서 여기서 쓰는 칸 */
interface RefundFeeRule {
  readonly rounds: 'ALL' | readonly string[];
  readonly refundFee?: readonly RefundFeeBand[] | undefined;
}

/** 한 회차에 걸리는 구간 수 상한(공개 요약 refundFees의 maxItems). 저장 검사가 넘는 규칙을 막고 여기는 방어로 자른다 */
export const MAX_REFUND_FEE_BANDS = 20;

/** 이 날부터는 공제가 없다(POL-032 '관람일 10일 전까지') */
const FREE_FROM_DAYS = 10;

/** POL-032 기본 공제율(%). 판매자가 정하는 공제율의 상한이기도 하다 */
export function defaultRefundFeeRate(daysLeft: number): number {
  if (daysLeft >= FREE_FROM_DAYS) return 0;
  if (daysLeft >= 7) return 10;
  if (daysLeft >= 3) return 20;
  if (daysLeft >= 1) return 30;
  return 90;
}

/** 그날 취소할 때의 공제율(%). 구간에 없는 날은 기본 공제율이고, 구간의 값이 기본보다 높아도 기본을 넘지 않는다 */
export function refundFeeRate(bands: readonly RefundFeeBand[], daysLeft: number): number {
  const rates = bands.filter((b) => b.daysLeft.gte <= daysLeft && daysLeft <= b.daysLeft.lte).map((b) => b.rate);
  return Math.min(defaultRefundFeeRate(daysLeft), ...rates);
}

/** 이 회차에 걸리는 구간(남은 날이 많은 차례). 없으면 빈 목록 */
export function refundFeeBandsOf(rules: readonly RefundFeeRule[], eventId: string): RefundFeeBand[] {
  return rules
    .filter((r) => r.rounds === 'ALL' || r.rounds.includes(eventId))
    .flatMap((r) => r.refundFee ?? [])
    .map((b) => ({ daysLeft: { gte: b.daysLeft.gte, lte: b.daysLeft.lte }, rate: b.rate }))
    .sort((a, b) => b.daysLeft.gte - a.daysLeft.gte)
    .slice(0, MAX_REFUND_FEE_BANDS);
}

/** 공제표 한 줄: from일 전부터 to일 전까지(from ≥ to). from이 null이면 'to일 전까지'다 */
export interface RefundFeeRow {
  readonly from: number | null;
  readonly to: number;
  readonly rate: number;
}

/** 사람에게 보일 공제표(남은 날이 많은 차례). 공제율이 같은 이웃한 날은 한 줄로 묶고 공연 당일은 늘 따로 둔다 */
export function refundFeeTable(bands: readonly RefundFeeBand[]): RefundFeeRow[] {
  const rows: { from: number | null; to: number; rate: number }[] = [{ from: null, to: FREE_FROM_DAYS, rate: 0 }];
  for (let day = FREE_FROM_DAYS - 1; day >= 0; day--) {
    const rate = refundFeeRate(bands, day);
    const last = rows[rows.length - 1]!;
    if (day > 0 && last.rate === rate) last.to = day;
    else rows.push({ from: day, to: day, rate });
  }
  return rows;
}
