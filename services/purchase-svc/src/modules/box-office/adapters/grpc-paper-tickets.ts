// ticket-svc의 종이 표 클라이언트(ticket.proto IssueTickets paper·VoidTickets only_if_not_entered, ADR-0648). QR 글자는 로그·오류 글에 싣지 않는다.
import { ticketV1Ticket } from '@peaket/contracts/proto';
import type { GrpcLbProfile } from '@peaket/platform';
import { type PaperTicket, type PaperTickets, PaperTicketsUnavailable } from '../domain/ports.js';
import type { WalkupSeat } from '../domain/walkup-sale.js';
import { ServiceClient } from './grpc-client.js';

const DEADLINE_MS = 2_000;

export class GrpcPaperTickets implements PaperTickets {
  readonly #client: ServiceClient;

  constructor(o: { address: string; profile?: GrpcLbProfile }) {
    this.#client = new ServiceClient({ ...o, descriptor: ticketV1Ticket, service: 'peaket.ticket.v1.TicketService', dependency: 'ticket-svc', timeoutCapMs: DEADLINE_MS });
  }

  async issue(q: { saleId: string; eventId: string; generation: number; seats: readonly WalkupSeat[]; eventStartsAtMs: number }): Promise<PaperTicket[]> {
    const r = await this.#call('IssueTickets', {
      order_id: q.saleId,
      event_id: q.eventId,
      payer_account_id: '',
      seat_ids: q.seats.map((s) => s.seatId),
      issue_generation: q.generation,
      event_starts_at: { seconds: Math.floor(q.eventStartsAtMs / 1000), nanos: (q.eventStartsAtMs % 1000) * 1_000_000 },
      seat_labels: q.seats.map((s) => s.label),
      gate_zones: q.seats.map((s) => s.gateZone),
      paper: true,
    });
    const rows = Array.isArray(r.tickets) ? (r.tickets as { seat_id?: unknown; ticket_id?: unknown; status?: unknown; paper_qr?: unknown }[]) : [];
    const tickets = rows.flatMap((t) =>
      typeof t.seat_id === 'string' && typeof t.ticket_id === 'string' && typeof t.paper_qr === 'string' && t.paper_qr !== '' && (t.status === 'TICKET_STATUS_ISSUED' || t.status === 'TICKET_STATUS_ACTIVE')
        ? [{ seatId: t.seat_id, ticketId: t.ticket_id, qr: t.paper_qr }]
        : [],
    );
    if (tickets.length !== q.seats.length || !q.seats.every((s) => tickets.some((t) => t.seatId === s.seatId))) throw new PaperTicketsUnavailable(new Error('발권 답이 요청한 좌석과 다르다'));
    return tickets;
  }

  async voidUnlessEntered(q: { saleId: string; eventId: string; generation: number }): Promise<'VOIDED' | 'ENTERED'> {
    const r = await this.#call('VoidTickets', { order_id: q.saleId, event_id: q.eventId, issue_generation: q.generation, only_if_not_entered: true });
    return typeof r.already_entered === 'number' && r.already_entered > 0 ? 'ENTERED' : 'VOIDED';
  }

  close(): void {
    this.#client.close();
  }

  async #call(method: string, request: object): Promise<Record<string, unknown>> {
    try {
      return await this.#client.call(method, request);
    } catch (e) {
      throw new PaperTicketsUnavailable(e);
    }
  }
}
