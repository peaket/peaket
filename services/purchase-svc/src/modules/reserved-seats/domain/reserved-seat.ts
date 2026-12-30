// 유보석의 규칙(ADR-0710·0711, docs/features/reserved-seats.md §2~§4). DB·네트워크를 모르는 순수 값과 함수다.
import type { SeatRef } from '../../inventory/index.js';

export const RESERVATION_REASONS = ['PROMOTER', 'ON_SITE', 'GUEST', 'GROUP', 'OBSTRUCTED_VIEW', 'EQUIPMENT', 'OTHER_OUTLET', 'OTHER'] as const;
export type ReservationReason = (typeof RESERVATION_REASONS)[number];

/** 매표소가 열리면 풀어서 파는 까닭 */
export const BOX_OFFICE_REASONS: readonly ReservationReason[] = ['PROMOTER', 'ON_SITE'];
/** 사람이 앉을 수 없거나 다른 곳에서 팔 수 있어 초대로 쓰지 못하는 까닭 */
const NOT_INVITABLE: readonly ReservationReason[] = ['EQUIPMENT', 'OTHER_OUTLET'];
export const canInvite = (reason: ReservationReason): boolean => !NOT_INVITABLE.includes(reason);

/** 일반 판매 비율의 경고선 [가정]. 예술의전당 대관규약 제18조④의 30%를 따랐다 */
const SALE_GUIDE_RATIO = 0.3;

/** 유보할 때의 자리. 뒤에 배치가 바뀌어도 이 값으로 푼다 */
export interface SeatSpot extends Pick<SeatRef, 'seatId' | 'index' | 'sectionId' | 'sectionIndex' | 'seatOffset' | 'tierId'> {
  readonly tierName: string;
  readonly label: string;
  readonly gateZone: string;
}

export interface ReservedSeat {
  readonly reservationId: string;
  readonly eventId: string;
  readonly spot: SeatSpot;
  readonly reason: ReservationReason;
  readonly note?: string;
  readonly releaseAtMs?: number;
  /** 살아 있는 초대권이 있는가 */
  readonly invited: boolean;
  readonly createdAtMs: number;
}

/** 풀린 까닭. NOT_PLACED는 유보를 끝까지 하지 못하고 되돌린 것이다 */
export type ReleaseCause = 'PARTNER' | 'SCHEDULED' | 'BOX_OFFICE' | 'NOT_PLACED';

/** 바꾼 사람. 실행기가 한 일은 비어 있다 */
export interface ReservationActor {
  readonly accountId?: string;
  readonly deviceId?: string;
}

/** 유보석이 쓰는 회차의 시각 */
export interface ReservedSeatEvent {
  readonly eventId: string;
  readonly onlineSaleEndsAtMs: number;
  readonly entryOpensAtMs: number;
  readonly eventStartsAtMs: number;
}

export interface TierSeats {
  readonly tierId: string;
  readonly tierName: string;
  readonly totalSeats: number;
}

export interface TierShare extends TierSeats {
  readonly reservedSeats: number;
  readonly salePercent: number;
  readonly belowGuide: boolean;
}

/** 등급마다의 일반 판매 비율. 경고는 버림한 비율이 아니라 좌석 수로 정한다 */
export function tierSharesOf(tiers: readonly TierSeats[], reserved: readonly Pick<ReservedSeat, 'spot'>[]): TierShare[] {
  const countOf = new Map<string, number>();
  for (const { spot } of reserved) countOf.set(spot.tierId, (countOf.get(spot.tierId) ?? 0) + 1);
  return tiers.map((tier) => {
    // 배치를 다시 승인해 판매 제외로 바뀐 유보석이 있으면 유보가 더 많을 수 있다
    const reservedSeats = Math.min(countOf.get(tier.tierId) ?? 0, tier.totalSeats);
    const onSale = tier.totalSeats - reservedSeats;
    return {
      ...tier,
      reservedSeats,
      salePercent: tier.totalSeats === 0 ? 0 : Math.floor((onSale * 100) / tier.totalSeats),
      belowGuide: onSale < tier.totalSeats * SALE_GUIDE_RATIO,
    };
  });
}

/** 자동으로 풀 시각은 지금보다 뒤이고 공연 시작보다 앞이다 */
export const isValidReleaseTime = (releaseAtMs: number, nowMs: number, event: Pick<ReservedSeatEvent, 'eventStartsAtMs'>): boolean => releaseAtMs > nowMs && releaseAtMs < event.eventStartsAtMs;

/** 막힌 좌석을 알리는 글. 셋까지만 이름을 적는다 */
export function seatNamesOf(labels: readonly string[]): string {
  const named = labels.slice(0, 3).join(', ');
  return labels.length > 3 ? `${named} 등 ${labels.length}석` : named;
}
