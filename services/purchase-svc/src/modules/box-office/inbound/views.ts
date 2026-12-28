// 매표소 도메인 값 → openapi 응답 모양. 담당자 계정·멱등 키·취소 ID·공제 계산은 싣지 않는다.
import type { BoxOfficeView } from '../application/box-office.js';
import type { PaperTicketPrint } from '../application/walkup-sales.js';
import { canCancel, ticketsReady, type WalkupActor, type WalkupSale, type WalkupSeat } from '../domain/walkup-sale.js';

const iso = (atMs: number): string => new Date(atMs).toISOString();

export const seatView = (s: WalkupSeat) => ({ seatId: s.seatId, label: s.label, tierName: s.tierName, price: s.price });

export const boxOfficeView = (v: BoxOfficeView) => ({
  eventId: v.eventId,
  status: v.status,
  ...(v.eventTitle !== undefined ? { eventTitle: v.eventTitle } : {}),
  opensAt: iso(v.opensAtMs),
  closesAt: iso(v.closesAtMs),
  maxSeatsPerSale: v.maxSeatsPerSale,
  unsettledCount: v.unsettledCount,
  ...(v.blockers ? { blockers: [...v.blockers] } : {}),
});

/** @param eventStartsAtMs 취소할 수 있는지 가르는 공연 시작 */
export function saleView(sale: WalkupSale, actor: WalkupActor, nowMs: number, eventStartsAtMs: number) {
  return {
    saleId: sale.saleId,
    eventId: sale.eventId,
    status: sale.status,
    seats: sale.seats.map(seatView),
    amount: sale.amount,
    createdAt: iso(sale.createdAtMs),
    ...(sale.status === 'HELD' ? { holdExpiresAt: iso(sale.holdExpiresAtMs) } : {}),
    ...(sale.soldAtMs !== undefined ? { soldAt: iso(sale.soldAtMs) } : {}),
    ...(sale.printedAtMs !== undefined ? { printedAt: iso(sale.printedAtMs) } : {}),
    ...(sale.status === 'SOLD' ? { ticketsReady: ticketsReady(sale) } : {}),
    mine: sale.sellerAccountId === actor.accountId,
    stopRequested: sale.stopRequestedAtMs !== undefined,
    ...(sale.status === 'COLLECTING' && sale.cardDeclinedAtMs !== undefined ? { cardDeclinedAt: iso(sale.cardDeclinedAtMs) } : {}),
    cancellable: canCancel(sale, actor, 'MISTAKE', nowMs, eventStartsAtMs),
    ...(sale.cancellation ? { refundAmount: sale.cancellation.refundAmount, refundStatus: sale.cancellation.refundStatus } : {}),
  };
}

export const printView = (t: PaperTicketPrint) => ({ ticketId: t.ticketId, seatLabel: t.label, tierName: t.tierName, price: t.price, gateZone: t.gateZone, qr: t.qr });
