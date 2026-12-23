// 메모리 계정 병합 읽기(단위 시험·계약 짝 전용). 운영 start()는 adapters/db/drizzle-account-merge-reads.ts만 쓴다.
// 같은 계약(test/account-merge-reads-contract.ts)을 두 짝이 통과한다.
import { type AccountMergeReads, MERGE_WINDOW_EXCLUDED_STATUSES, type MergeEntryCandidate } from '../domain/account-merge.js';
import { ownershipFreezeAtMs } from '../domain/entry-time.js';
import type { TicketStatus } from '../domain/ticket.js';

interface MemoryMergeTicket {
  readonly ticketId: string;
  readonly accountId: string;
  readonly payerAccountId: string;
  readonly eventId: string;
  readonly status: TicketStatus;
  readonly eventStartsAtMs?: number;
  readonly entryOpensAtMs?: number;
}

export class MemoryAccountMergeReads implements AccountMergeReads {
  readonly #tickets = new Map<string, MemoryMergeTicket>();
  readonly #entryClose = new Map<string, number>();

  putTicket(t: { ticketId: string; accountId: string; payerAccountId: string; eventId: string; status: TicketStatus; eventStartsAtMs?: number; entryOpensAtMs?: number }): void {
    this.#tickets.set(t.ticketId, { ...t });
  }

  putEntryClose(eventId: string, closedAtMs: number): void {
    this.#entryClose.set(eventId, closedAtMs);
  }

  async absorbedTicketIds(i: { readonly accountId: string; readonly limit: number }): Promise<readonly string[]> {
    const ids = [...this.#tickets.values()].filter((t) => t.accountId === i.accountId || t.payerAccountId === i.accountId).map((t) => t.ticketId);
    return [...new Set(ids)].sort().slice(0, i.limit);
  }

  async entryCandidates(i: { readonly accountIds: readonly string[]; readonly nowMs: number }): Promise<readonly MergeEntryCandidate[]> {
    const byKey = new Map<string, MergeEntryCandidate>();
    for (const t of this.#tickets.values()) {
      if (!i.accountIds.includes(t.accountId) || MERGE_WINDOW_EXCLUDED_STATUSES.has(t.status)) continue;
      const freezeAt = ownershipFreezeAtMs(t);
      if (freezeAt > i.nowMs) continue;
      const closesAt = this.#entryClose.get(t.eventId);
      if (closesAt !== undefined && closesAt <= i.nowMs && closesAt > freezeAt) continue;
      const key = `${t.accountId}/${t.eventId}`;
      const seen = byKey.get(key);
      // 같은 (보유자, 회차)는 한 줄. 시작 시각이 표마다 다르면 가장 이른 값을 싣는다(Drizzle 짝의 min과 같다)
      if (seen !== undefined && (seen.eventStartsAtMs ?? Infinity) <= (t.eventStartsAtMs ?? Infinity)) continue;
      byKey.set(key, {
        accountId: t.accountId,
        eventId: t.eventId,
        ...(t.eventStartsAtMs === undefined ? {} : { eventStartsAtMs: t.eventStartsAtMs }),
        ...(t.entryOpensAtMs === undefined ? {} : { entryOpensAtMs: t.entryOpensAtMs }),
        ...(closesAt === undefined ? {} : { entryClosesAtMs: closesAt }),
      });
    }
    return [...byKey.values()];
  }
}
