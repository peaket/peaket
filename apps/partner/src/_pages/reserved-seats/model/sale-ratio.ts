// 등급마다 일반 판매 좌석의 비율(docs/features/reserved-seats.md §3.4). 유보하기 전에 고른 좌석을 넣어 미리 계산한다. 계산은 서버와 같다.
import type { ReservableSeat, ReservedSeatTier } from '@peaket/api-client/model';

/** 이보다 낮으면 알린다 [가정] */
export const SALE_GUIDE_PERCENT = 30;

/** 고른 좌석을 유보했을 때의 비율. 바뀌는 등급만 돌려준다 */
export function ratiosAfter(tiers: readonly ReservedSeatTier[], picked: readonly ReservableSeat[]): ReservedSeatTier[] {
  const added = new Map<string, number>();
  for (const seat of picked) added.set(seat.tierId, (added.get(seat.tierId) ?? 0) + 1);
  return tiers.flatMap((tier) => {
    const more = added.get(tier.tierId);
    if (more === undefined || tier.totalSeats === 0) return [];
    const reservedSeats = tier.reservedSeats + more;
    const saleSeats = tier.totalSeats - reservedSeats;
    return [{ ...tier, reservedSeats, salePercent: Math.floor((saleSeats * 100) / tier.totalSeats), belowGuide: saleSeats * 100 < tier.totalSeats * SALE_GUIDE_PERCENT }];
  });
}
