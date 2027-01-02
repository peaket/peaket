// 매표소 열기·닫기·좌석 보기와 파트너의 켜기(ADR-0648, docs/features/box-office.md §2·§3).
import type { Clock } from '@peaket/platform';
import type { WalkupSeats } from '../../inventory/index.js';
import { BoxOfficeProblem } from '../domain/problems.js';
import type { BoxOfficeCatalog, BoxOfficeEvent, EventOwners, OnsitePayments, SalesPageKey, WalkupSaleStore, WalkupSignals, WalkupTotals } from '../domain/ports.js';
import { type BoxOfficeStatus, maxSeatsOf, OPEN_BEFORE_ENTRY_MS, openBlockers, type OpenBlocker, type WalkupActor, type WalkupSale, type WalkupSeat } from '../domain/walkup-sale.js';

export interface BoxOfficeDeps {
  readonly store: WalkupSaleStore;
  readonly catalog: BoxOfficeCatalog;
  readonly seats: Pick<WalkupSeats, 'onlineHolds'>;
  readonly payments: Pick<OnsitePayments, 'available'>;
  readonly owners: EventOwners;
  /** 판매 일시정지·판매 중지 */
  readonly saleStopped: (eventId: string) => boolean;
  readonly signals: Pick<WalkupSignals, 'opened'>;
  readonly clock: Clock;
}

export interface BoxOfficeView {
  readonly eventId: string;
  readonly status: BoxOfficeStatus;
  readonly eventTitle?: string;
  /** 종이 표에 찍을 판매자 상호 */
  readonly sellerName?: string;
  readonly opensAtMs: number;
  readonly closesAtMs: number;
  readonly maxSeatsPerSale: number;
  readonly unsettledCount: number;
  readonly blockers?: readonly OpenBlocker[];
}

export interface PartnerBoxOfficeView extends WalkupTotals {
  readonly eventId: string;
  readonly enabled: boolean;
  readonly status: BoxOfficeStatus;
}

export class BoxOffice {
  constructor(private readonly d: BoxOfficeDeps) {}

  async view(eventId: string): Promise<BoxOfficeView> {
    const event = await this.event(eventId);
    const [status, unsettledCount, sellerName] = await Promise.all([this.#status(eventId), this.d.store.unsettledCount(eventId), this.d.owners.sellerNameOf(eventId)]);
    return {
      eventId,
      status,
      ...(event.title !== undefined ? { eventTitle: event.title } : {}),
      ...(sellerName !== undefined ? { sellerName } : {}),
      opensAtMs: event.entryOpensAtMs - OPEN_BEFORE_ENTRY_MS,
      closesAtMs: event.eventStartsAtMs,
      maxSeatsPerSale: maxSeatsOf(event.perAccountLimit),
      unsettledCount,
      // 열기 확인은 주문 표를 읽으므로 지금 열 수 있는 때만 한다. 닫은 매표소도 다시 열 수 있다(연기된 회차, 잘못 닫은 매표소)
      ...(status === 'READY' || status === 'CLOSED' ? { blockers: await this.#blockers(event) } : {}),
    };
  }

  /** @throws BoxOfficeProblem box-office-disabled·box-office-not-ready */
  async open(actor: WalkupActor): Promise<BoxOfficeView> {
    const status = await this.#status(actor.eventId);
    if (status === 'DISABLED') throw new BoxOfficeProblem('box-office-disabled');
    if (status !== 'OPEN') {
      const blockers = await this.#blockers(await this.event(actor.eventId));
      if (blockers.length > 0) {
        this.d.signals.opened('blocked');
        throw new BoxOfficeProblem('box-office-not-ready', { detail: blockers.join(', ') });
      }
      // 확인과 열기 사이에 파트너가 껐으면 열리지 않는다
      if (!(await this.d.store.open({ eventId: actor.eventId, actor, nowMs: this.d.clock.now() }))) throw new BoxOfficeProblem('box-office-disabled');
      this.d.signals.opened('opened');
    }
    return this.view(actor.eventId);
  }

  /** @throws BoxOfficeProblem box-office-unsettled(결과를 모르는 판매가 남음)·box-office-closed(연 적이 없음) */
  async close(actor: WalkupActor): Promise<BoxOfficeView> {
    const status = await this.#status(actor.eventId);
    if (status === 'DISABLED' || status === 'READY') throw new BoxOfficeProblem('box-office-closed');
    if (!(await this.d.store.close({ eventId: actor.eventId, actor, nowMs: this.d.clock.now() }))) throw new BoxOfficeProblem('box-office-unsettled');
    return this.view(actor.eventId);
  }

  /** 지금 팔 수 있는 좌석. 보여 주기용이고 잡을 때 다시 본다 */
  async freeSeats(eventId: string): Promise<WalkupSeat[]> {
    if ((await this.#status(eventId)) !== 'OPEN') throw new BoxOfficeProblem('box-office-closed');
    const event = await this.event(eventId);
    const free = await this.d.catalog.freeSeats(eventId);
    if (!free) throw new BoxOfficeProblem('seat-store-unavailable');
    const blocked = await this.d.store.blockedSeatIds({ eventId, entryOpensAtMs: event.entryOpensAtMs });
    return free.filter((s) => !blocked.has(s.seatId));
  }

  async partnerView(eventId: string, tenantId: string): Promise<PartnerBoxOfficeView> {
    await this.#assertOwner(eventId, tenantId);
    const [window, totals] = await Promise.all([this.d.store.window(eventId), this.d.store.totals(eventId)]);
    return { eventId, enabled: window?.enabled ?? false, status: window?.enabled ? window.status : 'DISABLED', ...totals };
  }

  /** 파트너가 내려받는 판매 기록. 오래된 것부터 한 쪽씩 준다 */
  async partnerSales(q: { eventId: string; tenantId: string; after?: SalesPageKey; limit: number }): Promise<WalkupSale[]> {
    await this.#assertOwner(q.eventId, q.tenantId);
    return this.d.store.soldSales(q);
  }

  async setEnabled(q: { eventId: string; tenantId: string; enabled: boolean; accountId: string }): Promise<PartnerBoxOfficeView> {
    await this.#assertOwner(q.eventId, q.tenantId);
    if (q.enabled && !(await this.d.payments.available())) throw new BoxOfficeProblem('onsite-payment-unavailable');
    const changed = await this.d.store.setEnabled({ eventId: q.eventId, enabled: q.enabled, actor: { accountId: q.accountId }, nowMs: this.d.clock.now() });
    if (!changed) throw new BoxOfficeProblem('walkup-sale-state-conflict', { detail: '이미 매표소를 연 회차입니다' });
    return this.partnerView(q.eventId, q.tenantId);
  }

  /** @throws BoxOfficeProblem seat-store-unavailable(좌석맵 판이 없는 회차) */
  async event(eventId: string): Promise<BoxOfficeEvent> {
    const event = await this.d.catalog.event(eventId);
    if (!event) throw new BoxOfficeProblem('seat-store-unavailable');
    return event;
  }

  async #status(eventId: string): Promise<BoxOfficeStatus> {
    const window = await this.d.store.window(eventId);
    return window?.enabled ? window.status : 'DISABLED';
  }

  async #blockers(event: BoxOfficeEvent): Promise<OpenBlocker[]> {
    const { eventId } = event;
    const [fanHolds, ordersInProgress, cancelled, postponement, paymentAvailable] = await Promise.all([
      this.d.seats.onlineHolds(eventId),
      this.d.store.onlineOrdersInProgress(eventId),
      this.d.store.eventCancelled(eventId),
      this.d.store.postponement(eventId),
      this.d.payments.available(),
    ]);
    // 연기가 확정됐지만 바뀐 일시가 판매 설정에 아직 닿지 않은 사이에 옛 날짜로 열지 않게 한다
    const isDateStale = postponement !== undefined && event.eventStartsAtMs < postponement.postponedToMs;
    return openBlockers({ ...event, nowMs: this.d.clock.now(), fanHolds, ordersInProgress, saleStopped: cancelled || isDateStale || this.d.saleStopped(eventId), paymentAvailable });
  }

  /** 없는 회차와 남의 회차를 가르지 않는다 */
  async #assertOwner(eventId: string, tenantId: string): Promise<void> {
    if ((await this.d.owners.promoterOf(eventId)) !== tenantId) throw new BoxOfficeProblem('not-found');
  }
}
