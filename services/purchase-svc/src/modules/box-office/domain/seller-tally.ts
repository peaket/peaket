// 담당자마다의 판매 기록과 살펴볼 만한지의 판정(ADR-0692, docs/features/box-office.md §8.3).

/** 회차 취소·연기로 돌려준 것은 취소에 넣지 않는다 */
export interface SellerTally {
  readonly sellerAccountId: string;
  /** 판 건수(취소한 것 포함) */
  readonly saleCount: number;
  readonly canceledCount: number;
  readonly reissueCount: number;
}

/** 취소가 이보다 적으면 비율이 높아도 표시하지 않는다 [가정]. 한두 번의 실수까지 의심하지 않는다 */
const REVIEW_MIN_CANCELS = 3;
/** 취소 비율 20% [가정] */
const REVIEW_CANCEL_RATE = 0.2;
const REVIEW_MIN_REISSUES = 3;

export function sellerNeedsReview({ saleCount, canceledCount, reissueCount }: SellerTally): boolean {
  const cancelsOften = canceledCount >= REVIEW_MIN_CANCELS && canceledCount / saleCount >= REVIEW_CANCEL_RATE;
  return cancelsOften || reissueCount >= REVIEW_MIN_REISSUES;
}
