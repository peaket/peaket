// POL-032 취소 공제율 상한(ADR-0261 결정 3). 날마다의 상한은 ../refund-fee의 기본 공제율이다.
import { defaultRefundFeeRate } from '../refund-fee/index.js';

/** 구간 안 모든 날의 상한 가운데 가장 작은 값(구간은 0~365일이라 날마다 본다) */
export function bandCap(gte: number, lte: number): number {
  let cap = Number.POSITIVE_INFINITY;
  for (let d = gte; d <= lte; d++) cap = Math.min(cap, defaultRefundFeeRate(d));
  return cap;
}
