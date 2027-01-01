// SCR-075 미리보기의 목업 값. 실제 공연은 서버가 준 값만 쓴다.
import type { ReservedSeat, ReservedSeatTier } from '@peaket/api-client/model';

const seat = (n: number, seatLabel: string, over: Partial<ReservedSeat>): ReservedSeat => ({
  reservationId: `rs-${n}`,
  seatId: `seat-${n}`,
  seatLabel,
  tierId: 'r',
  tierName: 'R석',
  reason: 'PROMOTER',
  invited: false,
  createdAt: '2026-10-01T01:00:00Z',
  ...over,
});

const tiers: ReservedSeatTier[] = [
  { tierId: 'vip', tierName: 'VIP석', totalSeats: 40, reservedSeats: 30, salePercent: 25, belowGuide: true },
  { tierId: 'r', tierName: 'R석', totalSeats: 420, reservedSeats: 12, salePercent: 97, belowGuide: false },
];

export const PREVIEW_BOARD = {
  tiers,
  items: [
    seat(1, 'R구역 1열 1번', { note: '협찬사 자리', releaseAt: '2026-10-20T03:00:00Z' }),
    seat(2, 'R구역 1열 2번', { reason: 'GUEST', invited: true }),
    seat(3, 'R구역 9열 14번', { reason: 'OBSTRUCTED_VIEW', restrictedView: true, note: '왼쪽 기둥에 무대 일부가 가림' }),
  ],
};
