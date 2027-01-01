// 매표소 도메인 값 → openapi 응답 모양. 담당자 계정·멱등 키·취소 ID·공제 계산은 싣지 않는다.
import type { BoxOfficeView } from '../application/box-office.js';
import type { PaperTicketPrint } from '../application/walkup-sales.js';
import type { PaperTicketRecord } from '../application/paper-ticket-claims.js';
import type { ExchangeTicket } from '../domain/paper-exchange.js';
import type { PaperCompensation } from '../domain/paper-claim.js';
import { canCancel, type CustomerRefundQuote, ticketsReady, type WalkupActor, type WalkupSale, type WalkupSeat } from '../domain/walkup-sale.js';

const iso = (atMs: number): string => new Date(atMs).toISOString();

export const seatView = (s: WalkupSeat) => ({ seatId: s.seatId, label: s.label, tierName: s.tierName, price: s.price, ...(s.restrictedView ? { restrictedView: true } : {}) });

export const boxOfficeView = (v: BoxOfficeView) => ({
  eventId: v.eventId,
  status: v.status,
  ...(v.eventTitle !== undefined ? { eventTitle: v.eventTitle } : {}),
  ...(v.sellerName !== undefined ? { sellerName: v.sellerName } : {}),
  opensAt: iso(v.opensAtMs),
  closesAt: iso(v.closesAtMs),
  maxSeatsPerSale: v.maxSeatsPerSale,
  unsettledCount: v.unsettledCount,
  ...(v.blockers ? { blockers: [...v.blockers] } : {}),
});

/** @param eventStartsAtMs 취소할 수 있는지 가르는 공연 시작 */
export function saleView(sale: WalkupSale, actor: WalkupActor, nowMs: number, eventStartsAtMs: number, customerRefund?: CustomerRefundQuote) {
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
    ...(customerRefund ? { customerRefund: { ...customerRefund } } : {}),
    ...(sale.cancellation ? { refundAmount: sale.cancellation.refundAmount, refundStatus: sale.cancellation.refundStatus } : {}),
  };
}

/** 파트너가 내려받는 판매 기록. 담당자 계정은 싣지 않는다(파트너용 명단과 같은 규칙, openapi StaffAssignment) */
export function partnerSaleView(sale: WalkupSale) {
  const c = sale.cancellation;
  return {
    saleId: sale.saleId,
    soldAt: iso(sale.soldAtMs ?? sale.createdAtMs),
    seats: sale.seats.map((s) => ({ label: s.label, tierName: s.tierName, price: s.price })),
    amount: sale.amount,
    reissueCount: sale.issueGeneration - 1,
    ...(c ? { cancellation: { canceledAt: iso(c.canceledAtMs), reason: c.reason, refundAmount: c.refundAmount, refundStatus: c.refundStatus } } : {}),
  };
}

export const compensationView = (c: PaperCompensation) => ({ compensationId: c.compensationId, amount: c.amount, status: c.status, ...(c.accountLast4 !== undefined ? { accountLast4: c.accountLast4 } : {}) });

/** CS가 보는 종이 표. 판매·환불 금액과 결제 시각은 싣지 않는다. 영수증에서 읽은 값과 서버가 견준다(ADR-0691) */
export function paperTicketView(r: PaperTicketRecord) {
  const c = r.sale.cancellation;
  return {
    eventId: r.sale.eventId,
    seatLabel: r.seat.label,
    tierName: r.seat.tierName,
    ticketsInSale: r.sale.seats.length,
    saleStatus: r.sale.status,
    ...(c ? { cancellation: { reason: c.reason, refundStatus: c.refundStatus } } : {}),
    ...(r.postponement ? { refundWindowClosesAt: iso(r.postponement.refundWindowClosesAtMs) } : {}),
    ...(r.compensation ? { compensation: compensationView(r.compensation) } : {}),
    claims: [...r.claims],
  };
}

/** 종이로 바꿀 표(ADR-0708). 예매자 정보는 싣지 않는다 */
export const exchangeTicketView = (t: ExchangeTicket) => ({ ticketId: t.ticketId, seatLabel: t.seatLabel, gateZone: t.gateZone, state: t.state });

export const printView = (t: PaperTicketPrint) => ({ ticketId: t.ticketId, seatLabel: t.label, tierName: t.tierName, price: t.price, gateZone: t.gateZone, ...(t.restrictedView ? { restrictedView: true } : {}), qr: t.qr });
