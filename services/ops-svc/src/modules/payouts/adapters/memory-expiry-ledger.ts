// 지급 만료 시도 원장의 메모리 구현(단위 시험·개발). Drizzle 원장과 같은 조건을 쓰고, 같은 계약 사례(test/payout-expiry-ledger-contract.ts)를 돈다.
import { EXPIRY_DELIVERY_CLAIM_MS, isUndelivered, type ExpiryBacklogSide, type ExpiryDeliveryFailure, type ExpiryUnknownReason } from '../domain/payout-expiry.js';
import type { PayoutExpiryAttempt, PayoutExpiryBacklog, PayoutExpiryLedger } from '../domain/ports.js';

const sideOf = (times: readonly number[]): ExpiryBacklogSide => ({ count: times.length, oldestAtMs: times.length === 0 ? null : Math.min(...times) });

export class MemoryExpiryLedger implements PayoutExpiryLedger {
  readonly #rows = new Map<string, PayoutExpiryAttempt>();

  async open(i: { batchId: string; approvalId: string | null; pg: 'TOSS' | 'PORTONE'; payoutDate: string }, nowMs: number): Promise<PayoutExpiryAttempt> {
    const current = this.#rows.get(i.batchId);
    const next = current ? this.#again(current, i.approvalId, nowMs) : this.#first(i, nowMs);
    this.#rows.set(i.batchId, next);
    return { ...next };
  }

  #first(i: { batchId: string; approvalId: string | null; pg: 'TOSS' | 'PORTONE'; payoutDate: string }, nowMs: number): PayoutExpiryAttempt {
    return {
      batchId: i.batchId,
      approvalId: i.approvalId,
      pg: i.pg,
      payoutDate: i.payoutDate,
      status: 'REQUESTED',
      attempts: 1,
      requestedAtMs: nowMs,
      lastAttemptAtMs: nowMs,
      lastError: null,
      confirmedAtMs: null,
      postponedPayoutDate: null,
      promoterIds: null,
      notifyRequired: false,
      notifyClaimedUntilMs: null,
      deliveredPromoterIds: [],
      alertedAtMs: null,
      notifiedAtMs: null,
    };
  }

  #again(current: PayoutExpiryAttempt, approvalId: string | null, nowMs: number): PayoutExpiryAttempt {
    const again = { ...current, approvalId: approvalId ?? current.approvalId, lastAttemptAtMs: nowMs };
    if (current.status === 'REQUESTED') return { ...again, attempts: current.attempts + 1 };
    if (current.status === 'REFUSED') return { ...again, status: 'REQUESTED', attempts: 1, requestedAtMs: nowMs, lastError: null };
    return again;
  }

  async unknown(batchId: string, failure: ExpiryUnknownReason, _nowMs: number): Promise<void> {
    this.#change(batchId, (r) => (r.status === 'REQUESTED' ? { ...r, lastError: failure } : undefined));
  }

  async refuse(batchId: string, _nowMs: number): Promise<void> {
    this.#change(batchId, (r) => (r.status === 'REQUESTED' ? { ...r, status: 'REFUSED' } : undefined));
  }

  async confirm(batchId: string, i: { postponedPayoutDate: string; promoterIds: readonly string[]; notifyRequired: boolean }, nowMs: number): Promise<void> {
    const changed = this.#change(batchId, (r) => ({
      ...r,
      status: 'CONFIRMED',
      lastError: null,
      confirmedAtMs: r.confirmedAtMs ?? nowMs,
      postponedPayoutDate: r.postponedPayoutDate ?? i.postponedPayoutDate,
      promoterIds: r.promoterIds ?? [...i.promoterIds],
      notifyRequired: r.notifyRequired || i.notifyRequired,
    }));
    if (!changed) throw new Error(`확인할 만료 시도가 없다: ${batchId}`);
  }

  async listOpen(limit: number): Promise<readonly PayoutExpiryAttempt[]> {
    return [...this.#rows.values()]
      .filter((r) => r.status === 'REQUESTED' || isUndelivered(r))
      .sort((a, b) => a.requestedAtMs - b.requestedAtMs || (a.batchId < b.batchId ? -1 : 1))
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }

  async claimDelivery(batchId: string, nowMs: number): Promise<PayoutExpiryAttempt | undefined> {
    return this.#change(batchId, (r) =>
      isUndelivered(r) && (r.notifyClaimedUntilMs === null || r.notifyClaimedUntilMs <= nowMs) ? { ...r, notifyClaimedUntilMs: nowMs + EXPIRY_DELIVERY_CLAIM_MS } : undefined,
    );
  }

  async recordDelivered(batchId: string, promoterId: string): Promise<void> {
    this.#change(batchId, (r) => ({ ...r, deliveredPromoterIds: [...new Set([...r.deliveredPromoterIds, promoterId])] }));
  }

  async recordAlerted(batchId: string, nowMs: number): Promise<void> {
    this.#change(batchId, (r) => ({ ...r, alertedAtMs: r.alertedAtMs ?? nowMs }));
  }

  async recordDeliveryFailure(batchId: string, failure: ExpiryDeliveryFailure): Promise<void> {
    this.#change(batchId, (r) => ({ ...r, lastError: failure }));
  }

  async finishDelivery(batchId: string, nowMs: number): Promise<boolean> {
    const finished = this.#change(batchId, (r) =>
      isUndelivered(r) && r.alertedAtMs !== null && (r.promoterIds ?? []).every((id) => r.deliveredPromoterIds.includes(id)) ? { ...r, notifiedAtMs: nowMs } : undefined,
    );
    return finished !== undefined;
  }

  async backlog(): Promise<PayoutExpiryBacklog> {
    const rows = [...this.#rows.values()];
    return {
      unconfirmed: sideOf(rows.filter((r) => r.status === 'REQUESTED').map((r) => r.requestedAtMs)),
      undelivered: sideOf(rows.filter(isUndelivered).map((r) => r.confirmedAtMs ?? r.requestedAtMs)),
    };
  }

  async listUnapproved(todayKst: string): Promise<readonly PayoutExpiryAttempt[]> {
    return [...this.#rows.values()]
      .filter((r) => r.status === 'CONFIRMED' && r.notifyRequired && r.postponedPayoutDate !== null && r.postponedPayoutDate >= todayKst)
      .sort((a, b) => (a.batchId < b.batchId ? -1 : a.batchId > b.batchId ? 1 : 0))
      .map((r) => ({ ...r }));
  }

  /** 조건이 맞으면(바뀐 행을 주면) 바꾸고 바뀐 행을, 아니면 undefined를 준다(조건부 UPDATE … RETURNING과 같은 답) */
  #change(batchId: string, next: (row: PayoutExpiryAttempt) => PayoutExpiryAttempt | undefined): PayoutExpiryAttempt | undefined {
    const row = this.#rows.get(batchId);
    const changed = row && next(row);
    if (!changed) return undefined;
    this.#rows.set(batchId, changed);
    return { ...changed };
  }
}
