// 온라인 표를 종이 표로 바꾸는 쓰임새(ADR-0708, paper_exchange.proto). 예매자 확인은 부르는 purchase-svc가 끝냈다.
import type { Clock } from '@peaket/platform';
import {
  assertPaperExchangeIds,
  type ExchangeableTicket,
  exchangedPaperOf,
  type PaperExchangeActor,
  type PaperExchangeStore,
  paperReissueReasonOf,
} from '../domain/paper-exchange.js';
import type { PaperTicketSigner } from '../domain/ports.js';
import { type AccountTicketRecord, PaperTicketKeyMissingError } from '../domain/ticket.js';

export interface PaperExchangeDeps {
  readonly store: PaperExchangeStore;
  /** 종이 표 QR 서명. 없으면 바꾸지 않는다: 키를 폐기한 뒤에 서명하지 못하면 표를 쓸 길이 없다 */
  readonly signer?: PaperTicketSigner;
  readonly clock: Clock;
}

export interface ExchangedPaper {
  readonly ticketId: string;
  readonly seatId: string;
  readonly seatLabel: string;
  readonly gateZone: string;
  /** QR v2 글자. 저장하거나 로그에 남기지 않는다 */
  readonly paperQr: string;
}

export type ExchangeForPaperResult = { readonly tickets: readonly ExchangedPaper[]; readonly blocked: readonly ExchangeableTicket[] };

export class PaperExchange {
  constructor(private readonly d: PaperExchangeDeps) {}

  /** @throws TicketInputError */
  async list(q: { orderId: string; eventId: string }): Promise<readonly ExchangeableTicket[]> {
    assertPaperExchangeIds({ orderId: q.orderId }, [q.eventId]);
    return this.d.store.exchangeable(q);
  }

  /** @throws TicketInputError·PaperTicketKeyMissingError */
  async exchange(q: { orderId: string; eventId: string; ticketIds: readonly string[]; actor: PaperExchangeActor; reissueReason: string }): Promise<ExchangeForPaperResult> {
    const { signer } = this.d;
    if (!signer) throw new PaperTicketKeyMissingError();
    const reissueReason = paperReissueReasonOf(q.reissueReason);
    assertPaperExchangeIds({ orderId: q.orderId, eventId: q.eventId, staffAccountId: q.actor.staffAccountId, scannerDeviceId: q.actor.deviceId }, q.ticketIds);
    const { orderId, eventId, ticketIds, actor } = q;
    const outcome = await this.d.store.exchange({ orderId, eventId, ticketIds, actor, ...(reissueReason ? { reissueReason } : {}), nowMs: this.d.clock.now() });
    if (outcome.kind === 'BLOCKED') return { tickets: [], blocked: outcome.tickets };
    return { tickets: outcome.tickets.map((t) => printableOf(t, signer)), blocked: [] };
  }

  /** @throws TicketInputError */
  async confirmPrint(q: { eventId: string; ticketIds: readonly string[]; actor: PaperExchangeActor }): Promise<number> {
    assertPaperExchangeIds({ eventId: q.eventId, staffAccountId: q.actor.staffAccountId, scannerDeviceId: q.actor.deviceId }, q.ticketIds);
    return this.d.store.confirmPrint({ ...q, nowMs: this.d.clock.now() });
  }
}

const printableOf = (t: AccountTicketRecord, signer: PaperTicketSigner): ExchangedPaper => ({
  ticketId: t.ticketId,
  seatId: t.seatId,
  seatLabel: t.seatLabel ?? t.seatId,
  gateZone: t.gateZone,
  paperQr: signer.sign(exchangedPaperOf(t)),
});
