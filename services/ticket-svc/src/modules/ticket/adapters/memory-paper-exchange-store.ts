// 종이로 바꾸기의 메모리 저장소(시험·로컬 조립). 규칙은 domain/paper-exchange.ts가 갖고, 운영은 db/drizzle-paper-exchange-store.ts를 쓴다.
import {
  type ExchangeableTicket,
  exchangeableTicketOf,
  firstExchanged,
  latestAccountTickets,
  nextPaperIssuedAtMs,
  type PaperExchangeActor,
  type PaperExchangeOutcome,
  type PaperExchangeRequest,
  type PaperExchangeStore,
  paperExchangeStepOf,
} from '../domain/paper-exchange.js';
import { type AccountTicketRecord, isAccountTicket, TicketInputError } from '../domain/ticket.js';
import type { MemoryTicketStore } from './memory-ticket-store.js';

export interface PaperExchangeLogEntry {
  readonly ticketId: string;
  readonly action: 'EXCHANGED' | 'REISSUED' | 'PRINTED';
  readonly reason?: string;
  readonly actor: PaperExchangeActor;
  readonly atMs: number;
}

/** '종이로 바꿈'으로 낸 표 사건(Outbox의 대역) */
export interface PaperExchangeAnnouncement {
  readonly orderId: string;
  readonly ticketId: string;
  readonly accountId: string;
  readonly occurredAtMs: number;
}

export class MemoryPaperExchangeStore implements PaperExchangeStore {
  readonly log: PaperExchangeLogEntry[] = [];
  readonly announced: PaperExchangeAnnouncement[] = [];

  constructor(
    private readonly tickets: MemoryTicketStore,
    /** 표의 휴대폰 키를 폐기하는 자리(device_key의 대역) */
    private readonly revokeKeys: (ticketId: string, nowMs: number) => void = () => undefined,
  ) {}

  async exchangeable(q: { orderId: string; eventId: string }): Promise<readonly ExchangeableTicket[]> {
    return this.#ofOrder(q).map((t) => exchangeableTicketOf(t, this.tickets.entries.has(t.ticketId)));
  }

  async exchange(q: PaperExchangeRequest): Promise<PaperExchangeOutcome> {
    const chosen = this.#ofOrder(q).filter((t) => q.ticketIds.includes(t.ticketId));
    if (chosen.length !== q.ticketIds.length) throw new TicketInputError('그 주문의 표가 아니다');
    const steps = chosen.map((t) => {
      const view = exchangeableTicketOf(t, this.tickets.entries.has(t.ticketId));
      return { ticket: t, view, step: paperExchangeStepOf(view.state, q.reissueReason !== undefined) };
    });
    const blocked = steps.filter((x) => x.step === 'BLOCKED');
    if (blocked.length > 0) return { kind: 'BLOCKED', tickets: blocked.map((x) => x.view) };
    this.announced.push(...firstExchanged(steps, q).map(({ orderId, ticketId, accountId }) => ({ orderId, ticketId, accountId, occurredAtMs: q.nowMs })));
    return { kind: 'EXCHANGED', tickets: steps.map(({ ticket, step }) => (step === 'REPEAT' ? ticket : this.#issuePaper(ticket, q))) };
  }

  async confirmPrint(q: { eventId: string; ticketIds: readonly string[]; actor: PaperExchangeActor; nowMs: number }): Promise<number> {
    const waiting = q.ticketIds.map((id) => this.tickets.tickets.get(id)).filter((t) => t !== undefined && isAccountTicket(t) && t.eventId === q.eventId && t.paperIssuedAtMs !== undefined && t.paperPrintedAtMs === undefined);
    for (const t of waiting as AccountTicketRecord[]) {
      this.tickets.replace({ ...t, paperPrintedAtMs: q.nowMs });
      this.log.push({ ticketId: t.ticketId, action: 'PRINTED', actor: q.actor, atMs: q.nowMs });
    }
    return waiting.length;
  }

  #issuePaper(t: AccountTicketRecord, q: PaperExchangeRequest): AccountTicketRecord {
    this.revokeKeys(t.ticketId, q.nowMs);
    const { paperPrintedAtMs: _before, ...rest } = t;
    const next: AccountTicketRecord = { ...rest, version: t.version + 1, paperIssuedAtMs: nextPaperIssuedAtMs(t.paperIssuedAtMs, q.nowMs) };
    this.tickets.replace(next);
    this.log.push({ ticketId: t.ticketId, action: q.reissueReason === undefined ? 'EXCHANGED' : 'REISSUED', ...(q.reissueReason === undefined ? {} : { reason: q.reissueReason }), actor: q.actor, atMs: q.nowMs });
    return next;
  }

  #ofOrder(q: { orderId: string; eventId: string }): AccountTicketRecord[] {
    return latestAccountTickets([...this.tickets.tickets.values()].filter((t) => t.orderId === q.orderId && t.eventId === q.eventId));
  }
}
