// 메모리 계정 병합 읽기(단위 시험·계약 짝 전용). 운영 start()는 adapters/db/drizzle-account-merge-reads.ts만 쓴다.
// 같은 계약(test/account-merge-reads-contract.ts)을 두 짝이 통과한다.
import { type AccountMergeReads, MERGE_PAYMENT_PENDING_STATUSES, MERGE_SOLD_STATUSES, type MergeHeldHold, type MergePendingOrder, type MergeSessionCandidate } from '../domain/account-merge.js';
import type { OrderStatus } from '../domain/order.js';
import { historyVisible } from '../domain/order-history.js';

interface MemoryMergeHold {
  readonly accountId: string;
  readonly eventId: string;
  readonly status: 'HELD' | 'RELEASED' | 'EXPIRED';
  readonly kind: 'FAN' | 'PRIORITY';
  /** null이면 held_at이 빈 옛 행 */
  readonly heldAtMs: number | null;
  readonly expiresAtMs: number;
  readonly sessionId?: string;
  readonly holdId?: string;
}

interface MemoryMergeOrder {
  readonly orderId: string;
  readonly accountId: string;
  readonly status: OrderStatus;
  readonly holdId?: string;
}

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export class MemoryAccountMergeReads implements AccountMergeReads {
  readonly #holds: MemoryMergeHold[] = [];
  readonly #orders = new Map<string, MemoryMergeOrder>();

  /** 시험이 홀드 한 줄을 심는다(heldAtMs가 null이면 held_at이 빈 옛 행) */
  putHold(h: { accountId: string; eventId: string; status: 'HELD' | 'RELEASED' | 'EXPIRED'; kind: 'FAN' | 'PRIORITY'; heldAtMs: number | null; expiresAtMs: number; sessionId?: string; holdId?: string }): void {
    this.#holds.push({ ...h });
  }

  /** 시험이 주문 한 줄을 심는다(같은 주문 ID는 덮어쓴다) */
  putOrder(o: { orderId: string; accountId: string; status: OrderStatus; holdId?: string }): void {
    this.#orders.set(o.orderId, { ...o });
  }

  /** 창 안 행(held_at > since, 빈 held_at 제외)과 물은 계정만 */
  #windowed(accountIds: readonly string[], sinceMs: number): MemoryMergeHold[] {
    return this.#holds.filter((h) => accountIds.includes(h.accountId) && h.heldAtMs !== null && h.heldAtMs > sinceMs);
  }

  /** 계정·회차마다 아직 살아 있는(FAN·HELD) 홀드 가운데 가장 늦은 만료만 준다 */
  async heldHolds(i: { readonly accountIds: readonly string[]; readonly sinceMs: number }): Promise<readonly MergeHeldHold[]> {
    const latest = new Map<string, MergeHeldHold>();
    const soldHolds = new Set([...this.#orders.values()].filter((o) => MERGE_SOLD_STATUSES.includes(o.status)).flatMap((o) => o.holdId ?? []));
    for (const h of this.#windowed(i.accountIds, i.sinceMs)) {
      if (h.status !== 'HELD' || h.kind !== 'FAN' || (h.holdId !== undefined && soldHolds.has(h.holdId))) continue;
      const key = `${h.accountId}/${h.eventId}`;
      const seen = latest.get(key);
      if (seen === undefined || seen.latestExpiresAtMs < h.expiresAtMs) latest.set(key, { accountId: h.accountId, eventId: h.eventId, latestExpiresAtMs: h.expiresAtMs });
    }
    return [...latest.values()].sort((a, b) => byId(a.accountId, b.accountId) || byId(a.eventId, b.eventId));
  }

  /** 창 안에 홀드가 있었던 세션을 계정·회차·세션마다 하나로 접는다(이미 놓은 홀드도 세션을 알려 준다) */
  async sessionCandidates(i: { readonly accountIds: readonly string[]; readonly sinceMs: number }): Promise<readonly MergeSessionCandidate[]> {
    const byKey = new Map<string, MergeSessionCandidate>();
    for (const h of this.#windowed(i.accountIds, i.sinceMs)) {
      if (h.kind !== 'FAN' || h.sessionId === undefined) continue;
      byKey.set(`${h.accountId}/${h.eventId}/${h.sessionId}`, { accountId: h.accountId, eventId: h.eventId, sessionId: h.sessionId });
    }
    return [...byKey.values()];
  }

  /** 결제가 끝나지 않은 주문을 주문 ID 순으로 limit개까지 준다(계정 병합을 막는 주문) */
  async pendingOrders(i: { readonly accountId: string; readonly limit: number }): Promise<readonly MergePendingOrder[]> {
    return [...this.#orders.values()]
      .filter((o) => o.accountId === i.accountId && MERGE_PAYMENT_PENDING_STATUSES.includes(o.status))
      .map((o) => o.orderId)
      .sort(byId)
      .slice(0, i.limit)
      .map((orderId) => ({ accountId: i.accountId, orderId }));
  }

  /** 내역에 보이는 상태(historyVisible)의 주문만 센다. 병합 뒤 대표 계정의 '내 주문'에 함께 보일 흡수 계정 주문 수다 */
  async visibleOrderCount(i: { readonly accountIds: readonly string[] }): Promise<number> {
    return [...this.#orders.values()].filter((o) => i.accountIds.includes(o.accountId) && historyVisible(o.status)).length;
  }
}
