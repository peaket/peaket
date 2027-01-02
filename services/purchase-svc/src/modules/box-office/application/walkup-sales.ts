// 매표 담당과 현장 책임자가 하는 일: 좌석 잡기, 결제 시작, 그만두기, 표 뽑기, 다시 뽑기, 취소(ADR-0648, docs/features/box-office.md §5~§8).
import { type Clock, uuidv7 } from '@peaket/platform';
import type { WalkupSeats } from '../../inventory/index.js';
import { BoxOfficeProblem } from '../domain/problems.js';
import { type AuditActor, type BoxOfficeCatalog, type BoxOfficeEvent, OnsitePaymentUnavailable, type OnsitePayments, type PaperTicket, type PaperTickets, PaperTicketsUnavailable, toSeatRef, type WalkupSaleStore, type WalkupSignals } from '../domain/ports.js';
import { canCancel, canRefundForPostponement, canSee, type CustomerRefundQuote, type EventPostponement, fullRefundOf, maxSeatsOf, refundTotalOf, resalableAfterCancel, type SeatRefunds, ticketsReady, WALKUP_HOLD_MS, type WalkupCancelReason, type WalkupActor, type WalkupSale, type WalkupSaleStatus, type WalkupSeat } from '../domain/walkup-sale.js';
import type { BoxOffice } from './box-office.js';
import type { SettleWalkupSale } from './settle-walkup-sale.js';

/** 판매 목록에서 한 번에 주는 수 [가정] */
const LIST_LIMIT = 200;

/** 고객 사정 취소의 환불액(POL-032와 같은 공제). 공연 시작 전에만 부른다 */
export type CustomerRefund = (q: { seats: readonly WalkupSeat[]; soldAtMs: number; eventStartsAtMs: number; nowMs: number; refundFees: WalkupSale['refundFees'] }) => SeatRefunds;

export interface WalkupSalesDeps {
  readonly boxOffice: BoxOffice;
  readonly settle: SettleWalkupSale;
  readonly store: WalkupSaleStore;
  readonly seats: Pick<WalkupSeats, 'hold'>;
  readonly catalog: Pick<BoxOfficeCatalog, 'seats' | 'restrictedViewSeatIds'>;
  readonly payments: Pick<OnsitePayments, 'start'>;
  readonly tickets: PaperTickets;
  readonly customerRefund: CustomerRefund;
  readonly signals: Pick<WalkupSignals, 'seatConflict'>;
  readonly clock: Clock;
}

export type PaperTicketPrint = PaperTicket & Pick<WalkupSeat, 'label' | 'tierName' | 'price' | 'gateZone' | 'restrictedView'>;

export class WalkupSales {
  constructor(private readonly d: WalkupSalesDeps) {}

  /** 좌석을 5분 [가정] 잡는다. 같은 멱등 키의 되풀이는 처음 판매를 준다 */
  async hold(q: { actor: WalkupActor; seatIds: readonly string[]; idempotencyKey: string }): Promise<WalkupSale> {
    const { actor } = q;
    const { eventId } = actor;
    const byKey = { eventId, sellerAccountId: actor.accountId, idempotencyKey: q.idempotencyKey };
    const before = await this.d.store.findByIdempotencyKey(byKey);
    if (before) return sameSeats(before, q.seatIds);

    const event = await this.d.boxOffice.event(eventId);
    const nowMs = this.d.clock.now();
    if ((await this.d.store.window(eventId))?.status !== 'OPEN' || nowMs >= event.eventStartsAtMs) throw new BoxOfficeProblem('box-office-closed');
    if (q.seatIds.length > maxSeatsOf(event.perAccountLimit)) throw new BoxOfficeProblem('purchase-limit-exceeded', { detail: `한 번에 ${maxSeatsOf(event.perAccountLimit)}장까지 살 수 있습니다` });
    const seats = await this.d.catalog.seats(eventId, q.seatIds);
    const blocked = await this.d.store.blockedSeatIds({ eventId, entryOpensAtMs: event.entryOpensAtMs });
    if (!seats || seats.some((s) => blocked.has(s.seatId))) throw new BoxOfficeProblem('walkup-seat-unavailable');

    const saleId = uuidv7(this.d.clock);
    // 공연이 시작되면 좌석 저장소의 키도 사라진다. 그 뒤까지 잡아 두지 않는다
    const holdExpiresAtMs = Math.min(nowMs + WALKUP_HOLD_MS, event.eventStartsAtMs);
    const held = await this.d.seats.hold({ eventId, saleId, sellerAccountId: actor.accountId, seats: seats.map(toSeatRef), expiresAtMs: holdExpiresAtMs, keepUntilMs: event.eventStartsAtMs });
    if (held === 'CONFLICT') {
      this.d.signals.seatConflict('hold');
      throw new BoxOfficeProblem('walkup-seat-unavailable');
    }
    if (held === 'PAUSED' || held === 'EXPIRED') throw new BoxOfficeProblem('box-office-closed');
    if (held === 'NOT_READY') throw new BoxOfficeProblem('seat-store-unavailable');

    const sale: Parameters<WalkupSaleStore['create']>[0] = { saleId, ...byKey, deviceId: actor.deviceId, seats, amount: seats.reduce((sum, s) => sum + s.price, 0), refundFees: event.refundFees, holdExpiresAtMs, nowMs };
    let created: Awaited<ReturnType<WalkupSaleStore['create']>>;
    try {
      created = await this.d.store.create(sale);
    } catch (err) {
      await this.d.settle.freeSeats(this.#draft(sale), false);
      throw err;
    }
    if (created === 'CREATED') return this.#mustFind(saleId);
    await this.d.settle.freeSeats(this.#draft(sale), false);
    if (created === 'WINDOW_NOT_OPEN') throw new BoxOfficeProblem('box-office-closed');
    // 같은 키의 요청이 겹쳤으면 먼저 만든 판매가 답이다
    const winner = await this.d.store.findByIdempotencyKey(byKey);
    if (winner) return sameSeats(winner, q.seatIds);
    throw new BoxOfficeProblem('walkup-sale-in-progress');
  }

  /** 좌석을 판매 표에 적고 커밋한 뒤에만 단말기로 금액을 보낸다. 결과는 실행기가 결제사에 물어 정한다 */
  async startPayment(saleId: string, actor: WalkupActor): Promise<WalkupSale> {
    const sale = await this.#own(saleId, actor);
    if (sale.status === 'HELD') {
      const started = await this.d.store.startCollecting({ saleId, actor, nowMs: this.d.clock.now() });
      if (started === 'SEAT_TAKEN') {
        this.d.signals.seatConflict('payment');
        await this.d.settle.release(sale, 'SEAT_TAKEN', actor);
        throw new BoxOfficeProblem('walkup-seat-unavailable');
      }
      if (started === 'CONFLICT') throw new BoxOfficeProblem('walkup-sale-state-conflict', { detail: '잡아 둔 시간이 끝났습니다' });
    } else if (sale.status !== 'COLLECTING' || sale.stopRequestedAtMs !== undefined) {
      throw new BoxOfficeProblem('walkup-sale-state-conflict');
    }
    const event = await this.d.boxOffice.event(sale.eventId);
    try {
      await this.d.payments.start({ saleId, eventId: sale.eventId, amount: sale.amount, orderName: orderNameOf(event.title, sale.seats.length), terminalId: actor.deviceId });
    } catch (err) {
      // 단말기에 닿았는지 모른다. 좌석은 묶어 두고, 담당자가 다시 누르거나 그만두면 이어 간다
      if (err instanceof OnsitePaymentUnavailable) throw new BoxOfficeProblem('onsite-payment-unavailable');
      throw err;
    }
    return this.#mustFind(saleId);
  }

  /** 결제 전이면 바로 놓고, 결제 중이면 단말기 요청을 닫고 결제사의 확인을 기다린다 */
  async abandon(saleId: string, actor: WalkupActor): Promise<WalkupSale> {
    const sale = await this.get(saleId, actor);
    if (sale.status === 'HELD') await this.d.settle.release(sale, 'ABANDONED', actor);
    else if (sale.status === 'COLLECTING') {
      await this.d.store.requestStop({ saleId, actor, nowMs: this.d.clock.now() });
      await this.d.settle.step(await this.#mustFind(saleId));
    } else if (sale.status !== 'RELEASED') throw new BoxOfficeProblem('walkup-sale-state-conflict');
    return this.#mustFind(saleId);
  }

  /** 볼 수 없는 판매와 없는 판매는 같은 not-found다 */
  async get(saleId: string, actor: WalkupActor): Promise<WalkupSale> {
    const sale = await this.d.store.find(saleId);
    if (!sale || !canSee(sale, actor)) throw new BoxOfficeProblem('not-found');
    return sale;
  }

  async list(actor: WalkupActor, status?: WalkupSaleStatus): Promise<WalkupSale[]> {
    return this.d.store.list({ eventId: actor.eventId, limit: LIST_LIMIT, ...(actor.role === 'box_office' ? { sellerAccountId: actor.accountId } : {}), ...(status ? { status } : {}) });
  }

  /** 화면에 보일 판매. 판매 기록에 없는 시야 제한 표시를 지금 좌석맵에서 채운다. 모두 같은 회차여야 한다 */
  async withViewMarks(eventId: string, sales: readonly WalkupSale[]): Promise<WalkupSale[]> {
    const restricted = await this.d.catalog.restrictedViewSeatIds(eventId, sales.flatMap((sale) => sale.seats.map((s) => s.seatId)));
    return sales.map((sale) => ({ ...sale, seats: sale.seats.map((s) => (restricted.has(s.seatId) ? { ...s, restrictedView: true } : s)) }));
  }

  /** 처음 인쇄를 마치기 전까지 표에 찍을 값을 준다(부를 때마다 새로 서명한다) */
  async tickets(saleId: string, actor: WalkupActor): Promise<PaperTicketPrint[]> {
    const sale = await this.get(saleId, actor);
    if (sale.status !== 'SOLD' || !ticketsReady(sale) || sale.printedAtMs !== undefined) throw new BoxOfficeProblem('walkup-sale-state-conflict');
    return this.#prints(sale);
  }

  async confirmPrint(saleId: string, actor: WalkupActor): Promise<WalkupSale> {
    await this.get(saleId, actor);
    if (!(await this.d.store.confirmPrint({ saleId, actor, nowMs: this.d.clock.now() }))) throw new BoxOfficeProblem('walkup-sale-state-conflict');
    return this.#mustFind(saleId);
  }

  /** 앞 표를 무효로 하고 새 표를 만든다(현장 책임자). 새 표의 인쇄 확인은 다시 받는다 */
  async reissue(saleId: string, actor: WalkupActor, reason: string): Promise<PaperTicketPrint[]> {
    const sale = await this.get(saleId, actor);
    if (sale.status !== 'SOLD') throw new BoxOfficeProblem('walkup-sale-state-conflict');
    // 앞 다시 뽑기가 발권에서 멈췄으면 표 번호가 비어 있다. 세대를 또 올리지 않고 그 발권을 잇는다
    if (ticketsReady(sale)) {
      if (sale.printedAtMs === undefined) return this.#prints(sale);
      await this.#voidTickets(sale, 'walkup-sale-state-conflict');
      if (!(await this.d.store.nextGeneration({ saleId, from: sale.issueGeneration, detail: reason, actor, nowMs: this.d.clock.now() }))) throw new BoxOfficeProblem('walkup-sale-state-conflict');
    }
    await this.d.settle.step(await this.#mustFind(saleId));
    const reissued = await this.#mustFind(saleId);
    if (!ticketsReady(reissued)) throw new BoxOfficeProblem('dependency-unavailable');
    return this.#prints(reissued);
  }

  /** 판 표 취소. 표를 무효로 한 뒤 판매를 끝내고, 환불은 실행기가 산 카드로 한다 */
  async cancel(q: { saleId: string; actor: WalkupActor; reason: 'MISTAKE' | 'CUSTOMER'; note?: string }): Promise<WalkupSale> {
    const { actor } = q;
    const sale = await this.get(q.saleId, actor);
    if (sale.status === 'CANCELED') return sale;
    const event = await this.d.boxOffice.event(sale.eventId);
    const nowMs = this.d.clock.now();
    if (!canCancel(sale, actor, q.reason, nowMs, event.eventStartsAtMs)) throw new BoxOfficeProblem('walkup-sale-not-cancellable');
    const { reason, refunds } = q.reason === 'CUSTOMER' ? this.#customerRefund(sale, event, await this.d.store.postponement(sale.eventId), nowMs) : { reason: q.reason, refunds: fullRefundOf(sale) };
    return this.#endSale({ sale, reason, refunds, actor, nowMs, entryOpensAtMs: event.entryOpensAtMs, ...(q.note ? { note: q.note } : {}) });
  }

  /** 고객 사정으로 지금 취소하면 돌려줄 금액. 요청자가 그렇게 취소할 수 있는 판매만 담는다 */
  async customerRefundQuotes(sales: readonly WalkupSale[], actor: WalkupActor): Promise<ReadonlyMap<string, CustomerRefundQuote>> {
    if (sales.length === 0) return new Map();
    const nowMs = this.d.clock.now();
    const event = await this.d.boxOffice.event(actor.eventId);
    const cancellable = sales.filter((s) => canCancel(s, actor, 'CUSTOMER', nowMs, event.eventStartsAtMs));
    if (cancellable.length === 0) return new Map();
    const postponement = await this.d.store.postponement(actor.eventId);
    return new Map(
      cancellable.map((sale) => {
        const { reason, refunds } = this.#customerRefund(sale, event, postponement, nowMs);
        return [sale.saleId, { amount: refundTotalOf(refunds), postponed: reason === 'EVENT_POSTPONED' }];
      }),
    );
  }

  /** 고객 사정의 환불. 바뀐 날짜의 매표소로 온 관객도 신청 기간 안이면 공제하지 않는다 */
  #customerRefund(sale: WalkupSale, event: BoxOfficeEvent, postponement: EventPostponement | undefined, nowMs: number): { reason: 'CUSTOMER' | 'EVENT_POSTPONED'; refunds: SeatRefunds } {
    if (canRefundForPostponement(sale, postponement, nowMs)) return { reason: 'EVENT_POSTPONED', refunds: fullRefundOf(sale) };
    return { reason: 'CUSTOMER', refunds: this.d.customerRefund({ seats: sale.seats, soldAtMs: sale.soldAtMs ?? nowMs, eventStartsAtMs: event.eventStartsAtMs, nowMs, refundFees: sale.refundFees }) };
  }

  /** 연기된 회차의 표를 산 카드로 전액 돌려준다(CS 접수, ADR-0691). 부르는 쪽이 신청 기간과 영수증을 확인했다 */
  async refundPostponed(sale: WalkupSale, receivedBy: string): Promise<WalkupSale> {
    const event = await this.d.boxOffice.event(sale.eventId);
    return this.#endSale({ sale, reason: 'EVENT_POSTPONED', refunds: fullRefundOf(sale), actor: { accountId: receivedBy }, nowMs: this.d.clock.now(), entryOpensAtMs: event.entryOpensAtMs, note: 'CS 접수' });
  }

  async #endSale(q: { sale: WalkupSale; reason: WalkupCancelReason; refunds: SeatRefunds; actor: AuditActor; nowMs: number; entryOpensAtMs: number; note?: string }): Promise<WalkupSale> {
    const { sale, reason, nowMs } = q;
    // 표를 먼저 무효로 한다. 여기서 멈추면 판매는 SOLD로 남고, 다시 취소하면 이어진다(무효는 되풀이해도 같다)
    await this.#voidTickets(sale, 'walkup-sale-not-cancellable');
    const canceled = await this.d.store.cancel({ saleId: sale.saleId, cancellationId: uuidv7(this.d.clock), reason, refunds: q.refunds, actor: q.actor, nowMs, ...(q.note ? { note: q.note } : {}) });
    if (canceled) {
      if (resalableAfterCancel(sale, reason, nowMs, q.entryOpensAtMs)) await this.d.settle.freeSeats(sale, true);
      await this.d.settle.step(await this.#mustFind(sale.saleId));
    }
    return this.#mustFind(sale.saleId);
  }

  async #voidTickets(sale: WalkupSale, ifEntered: 'walkup-sale-not-cancellable' | 'walkup-sale-state-conflict'): Promise<void> {
    try {
      const voided = await this.d.tickets.voidUnlessEntered({ saleId: sale.saleId, eventId: sale.eventId, generation: sale.issueGeneration });
      if (voided === 'ENTERED') throw new BoxOfficeProblem(ifEntered, { detail: '이미 입장한 표입니다' });
    } catch (err) {
      if (err instanceof PaperTicketsUnavailable) throw new BoxOfficeProblem('dependency-unavailable');
      throw err;
    }
  }

  async #prints(sale: WalkupSale): Promise<PaperTicketPrint[]> {
    const event = await this.d.boxOffice.event(sale.eventId);
    const restricted = await this.d.catalog.restrictedViewSeatIds(sale.eventId, sale.seats.map((s) => s.seatId));
    try {
      const issued = await this.d.tickets.issue({ saleId: sale.saleId, eventId: sale.eventId, generation: sale.issueGeneration, seats: sale.seats, eventStartsAtMs: event.eventStartsAtMs });
      const seatOf = new Map(sale.seats.map((s) => [s.seatId, s]));
      return issued.map((t) => {
        const seat = seatOf.get(t.seatId);
        if (!seat) throw new PaperTicketsUnavailable(new Error('판매에 없는 좌석의 표가 왔다'));
        return { ...t, label: seat.label, tierName: seat.tierName, price: seat.price, gateZone: seat.gateZone, ...(restricted.has(t.seatId) ? { restrictedView: true } : {}) };
      });
    } catch (err) {
      if (err instanceof PaperTicketsUnavailable) throw new BoxOfficeProblem('dependency-unavailable');
      throw err;
    }
  }

  /** 결제 시작은 그 판매의 담당자만 한다 */
  async #own(saleId: string, actor: WalkupActor): Promise<WalkupSale> {
    const sale = await this.get(saleId, actor);
    if (sale.sellerAccountId !== actor.accountId) throw new BoxOfficeProblem('not-found');
    return sale;
  }

  async #mustFind(saleId: string): Promise<WalkupSale> {
    const sale = await this.d.store.find(saleId);
    if (!sale) throw new Error('방금 쓴 매표소 판매를 읽지 못했다');
    return sale;
  }

  /** 저장하지 못한 판매의 좌석을 풀 때 쓰는 값 */
  #draft(s: Parameters<WalkupSaleStore['create']>[0]): WalkupSale {
    return { saleId: s.saleId, eventId: s.eventId, sellerAccountId: s.sellerAccountId, deviceId: s.deviceId, status: 'HELD', seats: s.seats, amount: s.amount, createdAtMs: s.nowMs, holdExpiresAtMs: s.holdExpiresAtMs, issueGeneration: 1, checkAttempts: 0 };
  }
}

/** 같은 멱등 키에 다른 좌석이 오면 거절한다 */
function sameSeats(sale: WalkupSale, seatIds: readonly string[]): WalkupSale {
  const asked = new Set(seatIds);
  if (asked.size !== sale.seats.length || !sale.seats.every((s) => asked.has(s.seatId))) throw new BoxOfficeProblem('idempotency-key-reused');
  return sale;
}

/** 단말기와 영수증에 보일 이름(100자까지) */
const orderNameOf = (title: string | undefined, count: number): string => `${(title ?? '공연 입장권').slice(0, 80)} ${count}매`;
