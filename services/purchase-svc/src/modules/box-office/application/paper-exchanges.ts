// 휴대폰을 못 쓰는 온라인 예매자에게 종이 표를 준다(ADR-0708, docs/features/box-office.md §7.4).
// 예매자 정보는 부를 때마다 다시 견준다. 찾기만 한 화면이 나중에 다른 표를 바꾸지 못하게 하고, 확인했다는 표시를 저장하지 않으려는 것이다.
import type { PaperTicketPrint } from './walkup-sales.js';
import type { BoxOfficeCatalog, WalkupSignals } from '../domain/ports.js';
import { PaperTicketsUnavailable } from '../domain/ports.js';
import { type BookedOrder, type BookedOrders, type BookerAttempts, type BookerClaim, type ExchangeTicket, type ExchangeTickets, isBooker, type PaperReissueReason } from '../domain/paper-exchange.js';
import { BoxOfficeProblem } from '../domain/problems.js';
import type { WalkupActor } from '../domain/walkup-sale.js';

export interface PaperExchangesDeps {
  readonly orders: BookedOrders;
  readonly exchangeTickets: ExchangeTickets;
  readonly attempts: BookerAttempts;
  readonly catalog: Pick<BoxOfficeCatalog, 'seats' | 'restrictedViewSeatIds'>;
  readonly signals: Pick<WalkupSignals, 'bookerChecked'>;
}

export class PaperExchanges {
  constructor(private readonly d: PaperExchangesDeps) {}

  /** @throws BoxOfficeProblem booker-not-matched·booker-check-limited·dependency-unavailable */
  async find(actor: WalkupActor, claim: BookerClaim): Promise<readonly ExchangeTicket[]> {
    const { orderId } = await this.#bookedBy(actor, claim);
    return reachable(this.d.exchangeTickets.list({ orderId, eventId: actor.eventId }));
  }

  /** 종이로 바꾸고 찍을 값을 준다. reissueReason이 있으면 이미 뽑은 종이를 무효로 하고 다시 뽑는다(현장 책임자). @throws BoxOfficeProblem */
  async exchange(q: { actor: WalkupActor; claim: BookerClaim; ticketIds: readonly string[]; reissueReason?: PaperReissueReason }): Promise<PaperTicketPrint[]> {
    const { actor, ticketIds, reissueReason } = q;
    const { eventId } = actor;
    const order = await this.#bookedBy(actor, q.claim);
    // 바꾸면 되돌릴 수 없으므로, 그 예매의 표가 아닌 것이 섞였으면 부르지 않는다
    const own = new Set((await reachable(this.d.exchangeTickets.list({ orderId: order.orderId, eventId }))).map((t) => t.ticketId));
    if (ticketIds.some((id) => !own.has(id))) throw new BoxOfficeProblem('paper-exchange-not-available');
    const exchanged = await reachable(this.d.exchangeTickets.exchange({ orderId: order.orderId, eventId, ticketIds, actor, ...(reissueReason ? { reissueReason } : {}) }));
    if (!exchanged) throw new BoxOfficeProblem('paper-exchange-not-available');
    const seatIds = exchanged.map((t) => t.seatId);
    const [tierNames, restricted] = await Promise.all([this.#tierNames(eventId, seatIds), this.#restrictedView(eventId, seatIds)]);
    return exchanged.map((t) => ({ seatId: t.seatId, ticketId: t.ticketId, qr: t.qr, label: t.seatLabel, gateZone: t.gateZone, tierName: tierNames.get(t.seatId) ?? '', price: order.prices.get(t.seatId) ?? 0, ...(restricted.has(t.seatId) ? { restrictedView: true } : {}) }));
  }

  async confirmPrint(actor: WalkupActor, ticketIds: readonly string[]): Promise<void> {
    await reachable(this.d.exchangeTickets.confirmPrint({ eventId: actor.eventId, ticketIds, actor }));
  }

  /** 없는 예매번호와 틀린 정보를 같은 답으로 돌려준다. 틀린 수는 스태프마다, 예매번호마다 센다 */
  async #bookedBy(actor: WalkupActor, claim: BookerClaim): Promise<BookedOrder> {
    const { attempts, signals } = this.d;
    const keys = [`staff:${actor.accountId}`, `booking:${actor.eventId}:${claim.bookingNumber}`];
    const allowed = await reachable(Promise.all(keys.map((key) => attempts.isAllowed(key))));
    if (allowed.includes(false)) {
      signals.bookerChecked('limited');
      throw new BoxOfficeProblem('booker-check-limited');
    }
    const order = await this.d.orders.find({ eventId: actor.eventId, bookingNumber: claim.bookingNumber });
    if (!order || !isBooker(order, claim)) {
      await reachable(Promise.all(keys.map((key) => attempts.failed(key))));
      signals.bookerChecked('mismatched');
      throw new BoxOfficeProblem('booker-not-matched');
    }
    await reachable(Promise.all(keys.map((key) => attempts.succeeded(key))));
    signals.bookerChecked('matched');
    return order;
  }

  /** 등급 이름은 종이에 찍기만 한다. 좌석맵을 읽지 못해도 이미 바꾼 표를 내준다 */
  async #tierNames(eventId: string, seatIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const seats = await this.d.catalog.seats(eventId, seatIds).catch(() => undefined);
    return new Map((seats ?? []).map((s) => [s.seatId, s.tierName]));
  }

  /** 예매자는 살 때 이미 알고 샀다. 좌석맵을 읽지 못해도 이미 바꾼 표를 내준다 */
  async #restrictedView(eventId: string, seatIds: readonly string[]): Promise<ReadonlySet<string>> {
    return this.d.catalog.restrictedViewSeatIds(eventId, seatIds).catch(() => new Set<string>());
  }
}

/** 티켓 서비스나 시도 수 저장소가 답하지 않으면 바꾸지 않는다 */
async function reachable<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (err) {
    if (err instanceof PaperTicketsUnavailable) throw new BoxOfficeProblem('dependency-unavailable');
    throw err;
  }
}
