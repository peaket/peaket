// ticket-svc의 '온라인 표를 종이로 바꾸기' 클라이언트(paper_exchange.proto, ADR-0708). QR 글자는 로그·오류 글에 싣지 않는다.
import { ticketV1Paperexchange } from '@peaket/contracts/proto';
import type { GrpcLbProfile } from '@peaket/platform';
import type { ExchangedTicket, ExchangeTicket, ExchangeTickets, ExchangeTicketState } from '../domain/paper-exchange.js';
import { PaperTicketsUnavailable } from '../domain/ports.js';
import { ServiceClient } from './grpc-client.js';

const DEADLINE_MS = 2_000;
const STATE_PREFIX = 'PAPER_EXCHANGE_STATE_';
const STATES: ReadonlySet<string> = new Set<ExchangeTicketState>(['READY', 'PRINTING', 'ON_PAPER', 'ENTERED', 'TRANSFER_PENDING', 'TRANSFERRED', 'ENDED']);

type Row = Record<string, unknown>;
const rowsOf = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : []);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

export class GrpcExchangeTickets implements ExchangeTickets {
  readonly #client: ServiceClient;

  constructor(o: { address: string; profile?: GrpcLbProfile }) {
    this.#client = new ServiceClient({ ...o, descriptor: ticketV1Paperexchange, service: 'peaket.ticket.v1.PaperExchangeService', dependency: 'ticket-svc', timeoutCapMs: DEADLINE_MS });
  }

  async list(q: Parameters<ExchangeTickets['list']>[0]): Promise<readonly ExchangeTicket[]> {
    const r = await this.#call('ListExchangeableTickets', { order_id: q.orderId, event_id: q.eventId });
    return rowsOf(r.tickets).map((t) => ({ ticketId: text(t.ticket_id), seatLabel: text(t.seat_label), gateZone: text(t.gate_zone), state: stateOf(t.state) }));
  }

  async exchange(q: Parameters<ExchangeTickets['exchange']>[0]): Promise<readonly ExchangedTicket[] | undefined> {
    const r = await this.#call('ExchangeForPaper', {
      order_id: q.orderId,
      event_id: q.eventId,
      ticket_ids: [...q.ticketIds],
      staff_account_id: q.actor.accountId,
      scanner_device_id: q.actor.deviceId,
      reissue_reason: q.reissueReason ?? '',
    });
    if (rowsOf(r.blocked).length > 0) return undefined;
    const tickets = rowsOf(r.tickets).map((t) => ({ ticketId: text(t.ticket_id), seatId: text(t.seat_id), seatLabel: text(t.seat_label), gateZone: text(t.gate_zone), qr: text(t.paper_qr) }));
    if (tickets.length !== q.ticketIds.length || tickets.some((t) => t.qr === '')) throw new PaperTicketsUnavailable(new Error('바꾼 표가 요청과 다르다'));
    return tickets;
  }

  async confirmPrint(q: Parameters<ExchangeTickets['confirmPrint']>[0]): Promise<void> {
    await this.#call('ConfirmPaperPrint', { event_id: q.eventId, ticket_ids: [...q.ticketIds], staff_account_id: q.actor.accountId, scanner_device_id: q.actor.deviceId });
  }

  close(): void {
    this.#client.close();
  }

  async #call(method: string, request: object): Promise<Row> {
    try {
      return await this.#client.call(method, request);
    } catch (e) {
      throw new PaperTicketsUnavailable(e);
    }
  }
}

/** 모르는 상태는 바꿀 수 없는 표로 보인다 */
function stateOf(raw: unknown): ExchangeTicketState {
  const state = text(raw).slice(STATE_PREFIX.length);
  return STATES.has(state) ? (state as ExchangeTicketState) : 'ENDED';
}
