// 게시물이 말하는 좌석과 맞는 표 찾기(FR-072, forensic-replay §6.7.8, ADR-0619). 표 원천은 ticket-svc ListFraudTickets다.
import { claimedSeatLabels } from '../domain/claimed-seats.js';
import type { FraudSeatDirectory } from '../domain/ports.js';
import type { FraudTicketRef } from '../domain/fraud-action.js';

/** 끝난 표. 환불·무효가 된 표의 옛 주인을 되팔이로 지목하지 않는다 */
const ENDED: ReadonlySet<string> = new Set(['REFUNDED', 'VOIDED']);

export interface SeatTickets {
  listBySeatLabels(i: { eventId: string; seatLabels: readonly string[] }): Promise<readonly (FraudTicketRef & { seatLabel: string })[]>;
}

export class TicketFraudSeats implements FraudSeatDirectory {
  constructor(private readonly tickets: SeatTickets) {}

  /** 사건의 계정은 산 사람이라, 양도한 표도 결제자를 돌려준다 */
  async match(i: { eventId: string; claimedSeats: string }): Promise<readonly { ticketId: string; accountId: string; seatLabel: string }[]> {
    const seatLabels = claimedSeatLabels(i.claimedSeats);
    if (seatLabels.length === 0) return [];
    const found = await this.tickets.listBySeatLabels({ eventId: i.eventId, seatLabels });
    return found.filter((t) => !ENDED.has(t.status)).map((t) => ({ ticketId: t.ticketId, accountId: t.payerAccountId, seatLabel: t.seatLabel }));
  }
}
