// OPS-190 시험·로컬용 사람별 대기 원장. RedisQueueEntryLedger와 같은 계약(QueueEntryLedger)을 구현한다.
// 실제 Lua의 원자성·TTL은 Redis 통합 시험이 보고, 여기서는 기록기·스위퍼의 판단만 시험한다.
import type { QueueEntryMeta } from '../domain/queue-entry-record.js';
import type { QueueEntryLedger } from '../domain/ports.js';

export class MemoryQueueEntryLedger implements QueueEntryLedger {
  readonly entries = new Map<string, { meta: QueueEntryMeta; dueAtMs?: number }>();
  readonly locked = new Set<string>();
  #serving = new Map<string, number>();
  #turns = new Map<string, number>();
  #verify = new Map<string, string>();
  #soldOut = new Map<string, number>();
  readonly admittedPids = new Set<string>();

  seed(meta: QueueEntryMeta): void {
    this.entries.set(`${meta.eventId}/${meta.queueEntryId}`, { meta });
  }

  seedServing(eventId: string, serving: number): void {
    this.#serving.set(eventId, serving);
  }

  seedTurn(eventId: string, number: number, atMs: number): void {
    this.#turns.set(`${eventId}/${number}`, atMs);
  }

  seedVerify(eventId: string, tokenHash: string, state: string): void {
    this.#verify.set(`${eventId}/${tokenHash}`, state);
  }

  seedSoldOutLastSeq(eventId: string, seq: number): void {
    this.#soldOut.set(eventId, seq);
  }

  async claimOne(eventId: string, queueEntryId: string): Promise<QueueEntryMeta | null> {
    const k = `${eventId}/${queueEntryId}`;
    const e = this.entries.get(k);
    if (!e) return null;
    this.entries.delete(k);
    return e.meta;
  }

  async claimMany(i: { eventId: string; maxNumber: number | null; limit: number }): Promise<QueueEntryMeta[]> {
    const out: QueueEntryMeta[] = [];
    for (const [k, e] of this.entries) {
      if (e.meta.eventId !== i.eventId) continue;
      if (i.maxNumber !== null && e.meta.number !== null && e.meta.number > i.maxNumber) continue;
      out.push(e.meta);
      this.entries.delete(k);
      if (out.length >= i.limit) break;
    }
    return out;
  }

  async markDue(i: { eventId: string; queueEntryId: string; dueAtMs: number; expireAtMs: number }): Promise<void> {
    const e = this.entries.get(`${i.eventId}/${i.queueEntryId}`);
    if (e) e.dueAtMs = i.dueAtMs;
  }

  async claimDue(i: { eventId: string; nowMs: number; limit: number }): Promise<QueueEntryMeta[]> {
    const out: QueueEntryMeta[] = [];
    for (const [k, e] of this.entries) {
      if (e.meta.eventId !== i.eventId || e.dueAtMs === undefined || e.dueAtMs > i.nowMs) continue;
      out.push(e.meta);
      this.entries.delete(k);
      if (out.length >= i.limit) break;
    }
    return out;
  }

  async pastServing(i: { eventId: string; serving: number; limit: number }): Promise<QueueEntryMeta[]> {
    const out: QueueEntryMeta[] = [];
    for (const e of this.entries.values()) {
      if (e.meta.eventId !== i.eventId || e.meta.number === null || e.meta.number > i.serving) continue;
      out.push(e.meta);
      if (out.length >= i.limit) break;
    }
    return out;
  }

  async size(eventId: string): Promise<number> {
    return [...this.entries.values()].filter((e) => e.meta.eventId === eventId).length;
  }

  async lock(eventId: string, _ttlMs: number): Promise<boolean> {
    if (this.locked.has(eventId)) return false;
    this.locked.add(eventId);
    return true;
  }

  async serving(eventId: string): Promise<number> {
    return this.#serving.get(eventId) ?? 0;
  }

  async soldOutLastSeq(eventId: string): Promise<number | undefined> {
    return this.#soldOut.get(eventId);
  }

  async turnAt(eventId: string, number: number): Promise<number | undefined> {
    return this.#turns.get(`${eventId}/${number}`);
  }

  async verifyState(eventId: string, tokenHash: string): Promise<string | undefined> {
    return this.#verify.get(`${eventId}/${tokenHash}`);
  }

  seedAdmitted(eventId: string, pid: string): void {
    this.admittedPids.add(`${eventId}/${pid}`);
  }

  async admitted(eventId: string, pid: string): Promise<boolean> {
    return this.admittedPids.has(`${eventId}/${pid}`);
  }
}
