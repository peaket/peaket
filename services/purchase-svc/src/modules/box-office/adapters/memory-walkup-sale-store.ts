// 매표소 판매 저장소의 메모리 구현(시험용). Drizzle 구현과 같은 계약을 따르고, 같은 시험 묶음(test/walkup-sale-store-contract.ts)이 둘을 본다.
import type { AuditActor, CreateSaleResult, NewWalkupSale, WalkupSaleStore, WalkupTotals, WalkupWindow } from '../domain/ports.js';
import { refundTotalOf, type SeatRefunds, type WalkupCancelReason, type WalkupRefundStatus, type WalkupSale, type WalkupSaleStatus, type WindowStatus } from '../domain/walkup-sale.js';

type Entry = { sale: WalkupSale; idempotencyKey: string; nextCheckAtMs?: number };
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
  readonly #windows = new Map<string, { enabled: boolean; status: WindowStatus }>();
  readonly #sales = new Map<string, Entry>();

  async window(eventId: string): Promise<WalkupWindow | undefined> {
    const w = this.#windows.get(eventId);
    return w && { eventId, ...w };
  }

  async setEnabled(q: { eventId: string; enabled: boolean; actor: AuditActor }): Promise<boolean> {
    const status = this.#windows.get(q.eventId)?.status ?? 'READY';
    if (status !== 'READY') return false;
    this.#windows.set(q.eventId, { enabled: q.enabled, status });
    this.audits.push({ kind: q.enabled ? 'ENABLED' : 'DISABLED', eventId: q.eventId, actor: q.actor });
    return true;
  }

  async open(q: { eventId: string; actor: AuditActor }): Promise<boolean> {
    return this.#move(q, 'OPEN', (w) => w.enabled);
  }

  async close(q: { eventId: string; actor: AuditActor; force?: boolean }): Promise<boolean> {
    const unsettled = await this.unsettledCount(q.eventId);
    return this.#move(q, 'CLOSED', () => q.force === true || unsettled === 0);
  }

  #move(q: { eventId: string; actor: AuditActor }, to: 'OPEN' | 'CLOSED', when: (w: { enabled: boolean }) => boolean): boolean {
    const w = this.#windows.get(q.eventId);
    if (!w) return false;
    if (w.status === to) return true;
    if (!when(w)) return false;
    w.status = to;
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
    this.#change(q.saleId, { status: 'CANCELED', checkAttempts: 0, cancellation: { cancellationId: q.cancellationId, reason: q.reason, refundAmount, refundStatus } }, refundStatus === 'PENDING' ? q.nowMs : undefined);
    this.#audit(q.saleId, 'CANCELED', q.actor, q.note ? `${q.reason}: ${q.note}` : q.reason);
    return true;
  }

  async setRefundStatus(q: { saleId: string; status: 'DONE' | 'FAILED' }): Promise<void> {
    const c = this.#sales.get(q.saleId)?.sale.cancellation;
    if (c?.refundStatus !== 'PENDING') return;
    this.#change(q.saleId, { cancellation: { ...c, refundStatus: q.status } }, undefined);
    this.#audit(q.saleId, q.status === 'DONE' ? 'REFUND_DONE' : 'REFUND_FAILED', {});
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
