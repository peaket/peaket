// 도메인 값 → 계약 응답(openapi ReservedSeat·ReservedSeatBoard·ReservableSeat·Invitation·ScannerInvitation).
import type { BoardView } from '../application/reserved-seat-board.js';
import { type Invitation, maskedName } from '../domain/invitation.js';
import type { SeatState } from '../domain/ports.js';
import type { ReservedSeat, SeatSpot } from '../domain/reserved-seat.js';

const iso = (ms: number): string => new Date(ms).toISOString();
const seatNames = (spot: SeatSpot) => ({ seatId: spot.seatId, seatLabel: spot.label, tierId: spot.tierId, tierName: spot.tierName });

export const reservedSeatView = (s: ReservedSeat) => ({
  reservationId: s.reservationId,
  ...seatNames(s.spot),
  reason: s.reason,
  ...(s.note !== undefined ? { note: s.note } : {}),
  ...(s.releaseAtMs !== undefined ? { releaseAt: iso(s.releaseAtMs) } : {}),
  invited: s.invited,
  createdAt: iso(s.createdAtMs),
});

export const boardView = (b: BoardView) => ({
  eventId: b.event.eventId,
  items: b.seats.map((s) => ({ ...reservedSeatView(s), restrictedView: !b.unmarkedViewSeatIds.has(s.spot.seatId) })),
  tiers: b.tiers.map((t) => ({ tierId: t.tierId, tierName: t.tierName, totalSeats: t.totalSeats, reservedSeats: t.reservedSeats, salePercent: t.salePercent, belowGuide: t.belowGuide })),
  sections: b.sections.map(({ sectionId, name }) => ({ sectionId, name })),
  invitationCount: b.invitationCount,
  invitationLimit: b.invitationLimit,
  onlineSaleEndsAt: iso(b.event.onlineSaleEndsAtMs),
  startsAt: iso(b.event.eventStartsAtMs),
});

export const reservableSeatView = ({ spot, state }: { spot: SeatSpot; state: SeatState }) => ({ ...seatNames(spot), state });

export const invitationView = (i: Invitation) => ({
  invitationId: i.invitationId,
  reservationId: i.reservationId,
  seatLabel: i.spot.label,
  tierName: i.spot.tierName,
  ...(i.recipient ? { recipientName: i.recipient.name } : {}),
  ...(i.recipient?.phoneLast4 !== undefined ? { recipientPhoneLast4: i.recipient.phoneLast4 } : {}),
  status: i.status,
  createdAt: iso(i.createdAtMs),
  ...(i.printedAtMs !== undefined ? { printedAt: iso(i.printedAtMs) } : {}),
  ...(i.endedAtMs !== undefined ? { endedAt: iso(i.endedAtMs) } : {}),
});

/** 현장에는 가린 이름만 준다 */
export const scannerInvitationView = (i: Invitation) => ({
  invitationId: i.invitationId,
  recipientMasked: i.recipient ? maskedName(i.recipient.name) : '',
  ...(i.recipient?.phoneLast4 !== undefined ? { recipientPhoneLast4: i.recipient.phoneLast4 } : {}),
  seatLabel: i.spot.label,
  tierName: i.spot.tierName,
  ready: i.status === 'ISSUED',
  ...(i.printedAtMs !== undefined ? { printedAt: iso(i.printedAtMs) } : {}),
});
