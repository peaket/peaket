// 회차의 판매율(%). 팔린 좌석 ÷ 판매할 수 있는 좌석(유보석 제외)이고 내림한다(ADR-0713 결정 6). 원본은 purchase-svc다.
export const SOLD_PERCENTS = Symbol('catalog.SoldPercents');

export interface SoldPercents {
  /** 모르는 회차는 빠진다. 던지지 않는다: 판매율 때문에 공연 개요가 막히지 않게 한다 */
  of(eventIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
}

export function soldPercentOf(q: { totalSeats: number; soldSeats: number; reservedSeats: number }): number | undefined {
  const sellable = q.totalSeats - q.reservedSeats;
  if (sellable <= 0) return undefined;
  return Math.min(100, Math.floor((q.soldSeats * 100) / sellable));
}
