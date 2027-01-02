// 매표소 판매 저장소의 메모리 구현(시험용). Drizzle 구현과 같은 계약을 따르고, 같은 시험 묶음(test/walkup-sale-store-contract.ts)이 둘을 본다.
import type { AuditActor, CreateSaleResult, NewWalkupSale, RefundOpRequest, RefusedRefund, SalesPageKey, UnsettledEvent, WalkupBacklog, WalkupSaleStore, WalkupTotals, WalkupWindow } from '../domain/ports.js';
import type { SellerTally } from '../domain/seller-tally.js';
import { type EventPostponement, REFUND_MAX_ATTEMPT, refundTotalOf, type SeatRefunds, type WalkupCancelReason, type WalkupRefundStatus, type WalkupSale, type WalkupSaleStatus, type WindowStatus } from '../domain/walkup-sale.js';

type Entry = { sale: WalkupSale; idempotencyKey: string; nextCheckAtMs?: number; isRefusalReported?: boolean; refundOpApprovalId?: string };
type Window = { enabled: boolean; status: WindowStatus; updatedAtMs: number; isUnsettledReported?: boolean };
type Cancellation = NonNullable<WalkupSale['cancellation']>;

export interface MemoryAudit {
  readonly kind: string;
  readonly eventId: string;
  readonly saleId?: string;
  readonly actor: AuditActor;
  readonly detail?: string;
}

export class MemoryWalkupSaleStore implements WalkupSaleStore {
  readonly audits: MemoryAudit[] = [];
  /** 활성 판매 행: 회차/좌석 → 판매나 온라인 주문 ID */
  readonly activeSeats = new Map<string, string>();
  /** 입장 시작 뒤 취소돼 팔면 안 되는 좌석: 회차/좌석 */
  readonly cancelledAfterEntry = new Set<string>();
  readonly cancelledEvents = new Set<string>();
  readonly openOrders = new Map<string, number>();
  /** 확정된 연기: 회차 → 신청 기간 */
  readonly postponements = new Map<string, EventPostponement>();
  readonly #windows = new Map<string, Window>();
  readonly #sales = new Map<string, Entry>();

  async window(eventId: string): Promise<WalkupWindow | undefined> {
    const w = this.#windows.get(eventId);
    return w && { eventId, enabled: w.enabled, status: w.status };
  }

  async setEnabled(q: { eventId: string; enabled: boolean; actor: AuditActor; nowMs: number }): Promise<boolean> {
    const status = this.#windows.get(q.eventId)?.status ?? 'READY';
    if (status !== 'READY') return false;
    this.#windows.set(q.eventId, { enabled: q.enabled, status, updatedAtMs: q.nowMs });
    this.audits.push({ kind: q.enabled ? 'ENABLED' : 'DISABLED', eventId: q.eventId, actor: q.actor });
    return true;
  }

  async open(q: { eventId: string; actor: AuditActor; nowMs: number }): Promise<boolean> {
    return this.#move(q, 'OPEN', (w) => w.enabled);
  }

  async close(q: { eventId: string; actor: AuditActor; nowMs: number; force?: boolean }): Promise<boolean> {
    const unsettled = await this.unsettledCount(q.eventId);
    return this.#move(q, 'CLOSED', () => q.force === true || unsettled === 0);
  }

  #move(q: { eventId: string; actor: AuditActor; nowMs: number }, to: 'OPEN' | 'CLOSED', when: (w: { enabled: boolean }) => boolean): boolean {
    const w = this.#windows.get(q.eventId);
    if (!w) return false;
    if (w.status === to) return true;
    if (!when(w)) return false;
    w.status = to;
    w.updatedAtMs = q.nowMs;
    this.audits.push({ kind: to === 'OPEN' ? 'OPENED' : 'CLOSED', eventId: q.eventId, actor: q.actor });
    return true;
  }

  async unsettledCount(eventId: string): Promise<number> {
    return this.#of(eventId).filter((s) => s.status === 'HELD' || s.status === 'COLLECTING').length;
  }

  async totals(eventId: string): Promise<WalkupTotals> {
    const seatsIn = (status: WalkupSaleStatus): number => this.#of(eventId).filter((s) => s.status === status).reduce((n, s) => n + s.seats.length, 0);
    const soldAmount = this.#of(eventId)
      .filter((s) => s.status === 'SOLD' || s.status === 'CANCELED')
      .reduce((sum, s) => sum + s.amount - (s.cancellation?.refundAmount ?? 0), 0);
    return { soldCount: seatsIn('SOLD'), canceledCount: seatsIn('CANCELED'), soldAmount };
  }

  async onlineOrdersInProgress(eventId: string): Promise<number> {
    return this.openOrders.get(eventId) ?? 0;
  }

  async eventCancelled(eventId: string): Promise<boolean> {
    return this.cancelledEvents.has(eventId);
  }

  async postponement(eventId: string): Promise<EventPostponement | undefined> {
    return this.postponements.get(eventId);
  }

  async blockedSeatIds(q: { eventId: string }): Promise<ReadonlySet<string>> {
    const prefix = `${q.eventId}/`;
    return new Set([...this.activeSeats.keys(), ...this.cancelledAfterEntry].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)));
  }

  async create(n: NewWalkupSale): Promise<CreateSaleResult> {
    const w = this.#windows.get(n.eventId);
    if (!w?.enabled || w.status !== 'OPEN') return 'WINDOW_NOT_OPEN';
    const clash = [...this.#sales.values()].some(({ sale: s, idempotencyKey }) => s.eventId === n.eventId && s.sellerAccountId === n.sellerAccountId && (s.status === 'HELD' || idempotencyKey === n.idempotencyKey));
    if (clash) return 'HELD_SALE_EXISTS';
    const { idempotencyKey, nowMs, ...rest } = n;
    this.#sales.set(n.saleId, { idempotencyKey, nextCheckAtMs: n.holdExpiresAtMs, sale: { ...rest, status: 'HELD', createdAtMs: nowMs, issueGeneration: 1, checkAttempts: 0 } });
    this.#audit(n.saleId, 'HELD', { accountId: n.sellerAccountId, deviceId: n.deviceId });
    return 'CREATED';
  }

  async find(saleId: string): Promise<WalkupSale | undefined> {
    return this.#sales.get(saleId)?.sale;
  }

  async findByIdempotencyKey(q: { eventId: string; sellerAccountId: string; idempotencyKey: string }): Promise<WalkupSale | undefined> {
    return [...this.#sales.values()].find((e) => e.idempotencyKey === q.idempotencyKey && e.sale.eventId === q.eventId && e.sale.sellerAccountId === q.sellerAccountId)?.sale;
  }

  async list(q: { eventId: string; sellerAccountId?: string; status?: WalkupSaleStatus; limit: number }): Promise<WalkupSale[]> {
    return this.#of(q.eventId)
      .filter((s) => (q.sellerAccountId === undefined || s.sellerAccountId === q.sellerAccountId) && (q.status === undefined || s.status === q.status))
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .slice(0, q.limit);
  }

  async startCollecting(q: { saleId: string; actor: AuditActor; nowMs: number }): Promise<'STARTED' | 'SEAT_TAKEN' | 'CONFLICT'> {
    const s = this.#sales.get(q.saleId)?.sale;
    if (!s || s.status !== 'HELD' || s.holdExpiresAtMs <= q.nowMs) return 'CONFLICT';
    if (s.seats.some((x) => this.activeSeats.has(`${s.eventId}/${x.seatId}`))) return 'SEAT_TAKEN';
    for (const x of s.seats) this.activeSeats.set(`${s.eventId}/${x.seatId}`, s.saleId);
    this.#change(q.saleId, { status: 'COLLECTING', collectingAtMs: q.nowMs, checkAttempts: 0 }, q.nowMs + 1_000);
    this.#audit(q.saleId, 'COLLECTING', q.actor);
    return 'STARTED';
  }

  async requestStop(q: { saleId: string; actor: AuditActor; nowMs: number }): Promise<boolean> {
    const s = this.#sales.get(q.saleId)?.sale;
    if (s?.status !== 'COLLECTING') return false;
    this.#change(q.saleId, { stopRequestedAtMs: s.stopRequestedAtMs ?? q.nowMs }, q.nowMs);
    this.#audit(q.saleId, 'STOP_REQUESTED', q.actor);
    return true;
  }

  async markSold(q: { saleId: string; nowMs: number }): Promise<boolean> {
    if (this.#sales.get(q.saleId)?.sale.status !== 'COLLECTING') return false;
    this.#change(q.saleId, { status: 'SOLD', soldAtMs: q.nowMs, checkAttempts: 0 }, q.nowMs);
    this.#audit(q.saleId, 'SOLD', {});
    return true;
  }

  async releaseSale(q: { saleId: string; from: 'HELD' | 'COLLECTING'; detail: string; actor: AuditActor }): Promise<boolean> {
    const s = this.#sales.get(q.saleId)?.sale;
    if (s?.status !== q.from) return false;
    this.#dropSeats(s);
    this.#change(q.saleId, { status: 'RELEASED' }, undefined);
    this.#audit(q.saleId, 'RELEASED', q.actor, q.detail);
    return true;
  }

  async saveTickets(q: { saleId: string; generation: number; tickets: ReadonlyMap<string, string> }): Promise<boolean> {
    const s = this.#sales.get(q.saleId)?.sale;
    if (s?.status !== 'SOLD' || s.issueGeneration !== q.generation) return false;
    this.#change(q.saleId, { checkAttempts: 0, seats: s.seats.map((x) => ({ ...x, ...(q.tickets.has(x.seatId) ? { ticketId: q.tickets.get(x.seatId)! } : {}) })) }, undefined);
    this.#audit(q.saleId, 'TICKETS_ISSUED', {});
    return true;
  }

  async nextGeneration(q: { saleId: string; from: number; detail: string; actor: AuditActor; nowMs: number }): Promise<boolean> {
    const entry = this.#sales.get(q.saleId);
    const s = entry?.sale;
    if (!entry || s?.status !== 'SOLD' || s.issueGeneration !== q.from) return false;
    const { printedAtMs: _printed, ...rest } = s;
    entry.sale = { ...rest, issueGeneration: q.from + 1, checkAttempts: 0, seats: s.seats.map(({ ticketId: _old, ...x }) => x) };
    entry.nextCheckAtMs = q.nowMs;
    this.#audit(q.saleId, 'REISSUED', q.actor, q.detail);
    return true;
  }

  async confirmPrint(q: { saleId: string; actor: AuditActor; nowMs: number }): Promise<boolean> {
    const s = this.#sales.get(q.saleId)?.sale;
    if (s?.status !== 'SOLD' || s.seats.some((x) => x.ticketId === undefined)) return false;
    if (s.printedAtMs === undefined) {
      this.#change(q.saleId, { printedAtMs: q.nowMs }, this.#sales.get(q.saleId)?.nextCheckAtMs);
      this.#audit(q.saleId, 'PRINTED', q.actor);
    }
    return true;
  }

  async cancel(q: { saleId: string; cancellationId: string; reason: WalkupCancelReason; refunds: SeatRefunds; note?: string; actor: AuditActor; nowMs: number }): Promise<boolean> {
    const s = this.#sales.get(q.saleId)?.sale;
    if (s?.status !== 'SOLD') return false;
    const refundAmount = refundTotalOf(q.refunds);
    const refundStatus: WalkupRefundStatus = refundAmount === 0 ? 'DONE' : 'PENDING';
    this.#dropSeats(s);
    this.#change(q.saleId, { status: 'CANCELED', checkAttempts: 0, cancellation: { cancellationId: q.cancellationId, reason: q.reason, refundAmount, refundStatus, refundAttempt: 0, canceledAtMs: q.nowMs } }, refundStatus === 'PENDING' ? q.nowMs : undefined);
    this.#audit(q.saleId, 'CANCELED', q.actor, q.note ? `${q.reason}: ${q.note}` : q.reason);
    return true;
  }

  async setRefundStatus(q: { saleId: string; status: 'DONE' | 'FAILED' }): Promise<void> {
    const c = this.#sales.get(q.saleId)?.sale.cancellation;
    if (c?.refundStatus !== 'PENDING') return;
    this.#change(q.saleId, { cancellation: { ...c, refundStatus: q.status } }, undefined);
    this.#sales.get(q.saleId)!.isRefusalReported = false;
    this.#audit(q.saleId, q.status === 'DONE' ? 'REFUND_DONE' : 'REFUND_FAILED', {});
  }

  async findByCancellation(cancellationId: string): Promise<WalkupSale | undefined> {
    return this.#entryOfCancellation(cancellationId)?.sale;
  }

  async findByTicket(ticketId: string): Promise<WalkupSale | undefined> {
    return [...this.#sales.values()].find((e) => e.sale.seats.some((s) => s.ticketId === ticketId))?.sale;
  }

  async resendRefund(q: RefundOpRequest): Promise<boolean> {
    return this.#runRefundOp(q, 'REFUND_RESENT', (c) => c.refundAttempt < REFUND_MAX_ATTEMPT, (c) => ({ ...c, refundStatus: 'PENDING', refundAttempt: c.refundAttempt + 1 }));
  }

  async confirmRefund(q: RefundOpRequest): Promise<boolean> {
    return this.#runRefundOp(q, 'REFUND_CONFIRMED', () => true, (c) => ({ ...c, refundStatus: 'DONE' }));
  }

  #runRefundOp(q: RefundOpRequest, kind: string, when: (c: Cancellation) => boolean, change: (c: Cancellation) => Cancellation): boolean {
    const entry = this.#entryOfCancellation(q.cancellationId);
    const c = entry?.sale.cancellation;
    if (!entry || !c) return false;
    if (c.refundStatus !== 'FAILED' || !when(c)) return entry.refundOpApprovalId === q.approvalId;
    const cancellation = change(c);
    entry.refundOpApprovalId = q.approvalId;
    this.#change(entry.sale.saleId, { checkAttempts: 0, cancellation }, cancellation.refundStatus === 'PENDING' ? q.nowMs : undefined);
    this.#audit(entry.sale.saleId, kind, {}, q.approvalId);
    return true;
  }

  async claimDue(q: { nowMs: number; holdMs: number; limit: number }): Promise<WalkupSale[]> {
    const due = [...this.#sales.values()].filter((e) => e.nextCheckAtMs !== undefined && e.nextCheckAtMs <= q.nowMs).slice(0, q.limit);
    return due.map((e) => {
      e.nextCheckAtMs = q.nowMs + q.holdMs;
      e.sale = { ...e.sale, checkAttempts: e.sale.checkAttempts + 1 };
      return e.sale;
    });
  }

  async scheduleCheck(q: { saleId: string; atMs: number | undefined; cardDeclinedAtMs?: number }): Promise<void> {
    this.#change(q.saleId, q.cardDeclinedAtMs === undefined ? {} : { cardDeclinedAtMs: q.cardDeclinedAtMs }, q.atMs);
  }

  async salesOfCancelledEvents(limit: number): Promise<WalkupSale[]> {
    return [...this.#sales.values()].map((e) => e.sale).filter((s) => this.cancelledEvents.has(s.eventId) && s.status !== 'RELEASED' && s.status !== 'CANCELED').slice(0, limit);
  }

  async windowsOpenThroughPostponement(limit: number): Promise<string[]> {
    return [...this.postponements].filter(([eventId, p]) => {
      const w = this.#windows.get(eventId);
      return w?.status === 'OPEN' && p.confirmedAtMs > w.updatedAtMs;
    }).map(([eventId]) => eventId).slice(0, limit);
  }

  async unfinishedSales(eventId: string): Promise<WalkupSale[]> {
    return this.#of(eventId).filter((s) => s.status === 'HELD' || s.status === 'COLLECTING');
  }

  async refusedRefundsToReport(limit: number): Promise<RefusedRefund[]> {
    return [...this.#sales.values()]
      .filter((e) => !e.isRefusalReported)
      .flatMap(({ sale: { saleId, eventId, cancellation: c } }) => (c?.refundStatus === 'FAILED' ? [{ saleId, eventId, cancellationId: c.cancellationId, refundAttempt: c.refundAttempt, amount: c.refundAmount }] : []))
      .slice(0, limit);
  }

  async markRefusalReported(q: { saleId: string; refundAttempt: number }): Promise<void> {
    const entry = this.#sales.get(q.saleId);
    if (entry?.sale.cancellation?.refundAttempt === q.refundAttempt) entry.isRefusalReported = true;
  }

  async unsettledEventsToReport(limit: number): Promise<UnsettledEvent[]> {
    const counts = new Map<string, number>();
    for (const { sale: s, nextCheckAtMs } of this.#sales.values()) {
      if (nextCheckAtMs !== undefined && (s.status === 'COLLECTING' || s.status === 'SOLD')) counts.set(s.eventId, (counts.get(s.eventId) ?? 0) + 1);
    }
    return [...counts].filter(([eventId]) => !this.#windows.get(eventId)?.isUnsettledReported).map(([eventId, saleCount]) => ({ eventId, saleCount })).slice(0, limit);
  }

  async markUnsettledReported(q: { eventId: string }): Promise<void> {
    const w = this.#windows.get(q.eventId);
    if (w) w.isUnsettledReported = true;
  }

  async backlog(): Promise<WalkupBacklog> {
    const entries = [...this.#sales.values()];
    const collecting = entries.flatMap(({ sale: s }) => (s.status === 'COLLECTING' && s.collectingAtMs !== undefined ? [s.collectingAtMs] : []));
    const refunding = entries.flatMap(({ sale: { cancellation: c } }) => (c?.refundStatus === 'PENDING' ? [c.canceledAtMs] : []));
    return {
      ...(collecting.length > 0 ? { oldestCollectingAtMs: Math.min(...collecting) } : {}),
      ...(refunding.length > 0 ? { oldestRefundAtMs: Math.min(...refunding) } : {}),
      refusedRefunds: entries.filter(({ sale }) => sale.cancellation?.refundStatus === 'FAILED').length,
    };
  }

  async enabledUnopenedEvents(limit: number): Promise<string[]> {
    return [...this.#windows].filter(([, w]) => w.enabled && w.status === 'READY').sort(([, a], [, b]) => b.updatedAtMs - a.updatedAtMs).map(([eventId]) => eventId).slice(0, limit);
  }

  async sellerTallies(eventId: string): Promise<SellerTally[]> {
    const ended = this.#of(eventId).filter((s) => s.status === 'SOLD' || s.status === 'CANCELED');
    return [...new Set(ended.flatMap((s) => s.sellerAccountId ?? []))].sort().map((sellerAccountId) => {
      const own = ended.filter((s) => s.sellerAccountId === sellerAccountId);
      return {
        sellerAccountId,
        saleCount: own.length,
        canceledCount: own.filter((s) => s.cancellation?.reason === 'MISTAKE' || s.cancellation?.reason === 'CUSTOMER').length,
        reissueCount: own.reduce((n, s) => n + s.issueGeneration - 1, 0),
      };
    });
  }

  async soldSales(q: { eventId: string; after?: SalesPageKey; limit: number }): Promise<WalkupSale[]> {
    const { after } = q;
    return this.#of(q.eventId)
      .filter((s) => s.status === 'SOLD' || s.status === 'CANCELED')
      .filter((s) => after === undefined || s.createdAtMs > after.createdAtMs || (s.createdAtMs === after.createdAtMs && s.saleId > after.saleId))
      .sort((a, b) => a.createdAtMs - b.createdAtMs || (a.saleId < b.saleId ? -1 : 1))
      .slice(0, q.limit);
  }

  #entryOfCancellation(cancellationId: string): Entry | undefined {
    return [...this.#sales.values()].find((e) => e.sale.cancellation?.cancellationId === cancellationId);
  }

  #of(eventId: string): WalkupSale[] {
    return [...this.#sales.values()].map((e) => e.sale).filter((s) => s.eventId === eventId);
  }

  #change(saleId: string, change: Partial<WalkupSale>, nextCheckAtMs: number | undefined): void {
    const entry = this.#sales.get(saleId);
    if (!entry) return;
    entry.sale = { ...entry.sale, ...change };
    if (nextCheckAtMs === undefined) delete entry.nextCheckAtMs;
    else entry.nextCheckAtMs = nextCheckAtMs;
  }

  #dropSeats(s: WalkupSale): void {
    for (const x of s.seats) if (this.activeSeats.get(`${s.eventId}/${x.seatId}`) === s.saleId) this.activeSeats.delete(`${s.eventId}/${x.seatId}`);
  }

  #audit(saleId: string, kind: string, actor: AuditActor, detail?: string): void {
    const eventId = this.#sales.get(saleId)?.sale.eventId ?? '';
    this.audits.push({ kind, eventId, saleId, actor, ...(detail !== undefined ? { detail } : {}) });
  }
}
