// 시험·local용 메모리 저장소. 규칙은 DrizzleRetentionHoldStore와 같다(짝 시험이 둘 다 돈다).
import type { AuditChain, AuditRecord } from '../../audit/index.js';
import type { RetentionHoldQuery, RetentionHoldStore } from '../domain/ports.js';
import { RETENTION_HOLD_OPEN, type RetentionHoldRecord } from '../domain/retention-hold.js';

export class MemoryRetentionHoldStore implements RetentionHoldStore {
  readonly #rows = new Map<string, { hold: RetentionHoldRecord; key: string; requestHash: string }>();

  constructor(private readonly chain: Pick<AuditChain, 'append'>) {}

  async insert(h: RetentionHoldRecord, idempotencyKey: string, requestHash: string, audit: AuditRecord): Promise<'inserted' | 'exists'> {
    const rows = [...this.#rows.values()];
    if (rows.some((r) => r.hold.createdBy === h.createdBy && r.key === idempotencyKey)) return 'exists';
    if (rows.some((r) => r.hold.targetKind === h.targetKind && r.hold.targetId === h.targetId && RETENTION_HOLD_OPEN.includes(r.hold.status))) return 'exists';
    this.#rows.set(h.holdId, { hold: h, key: idempotencyKey, requestHash });
    await this.chain.append(audit);
    return 'inserted';
  }

  async findByIdempotency(createdBy: string, idempotencyKey: string): Promise<{ hold: RetentionHoldRecord; requestHash: string } | undefined> {
    const r = [...this.#rows.values()].find((x) => x.hold.createdBy === createdBy && x.key === idempotencyKey);
    return r ? { hold: r.hold, requestHash: r.requestHash } : undefined;
  }

  async find(holdId: string): Promise<RetentionHoldRecord | undefined> {
    return this.#rows.get(holdId)?.hold;
  }

  async update(next: RetentionHoldRecord, expectedVersion: number, audit?: AuditRecord): Promise<boolean> {
    const cur = this.#rows.get(next.holdId);
    if (!cur || cur.hold.version !== expectedVersion) return false;
    this.#rows.set(next.holdId, { ...cur, hold: next });
    if (audit) await this.chain.append(audit);
    return true;
  }

  async list(q: RetentionHoldQuery): Promise<{ items: readonly RetentionHoldRecord[]; nextCursor: string | null }> {
    // ID가 시간순이라 ID 거꾸로가 최근에 건 순서다
    const all = [...this.#rows.values()]
      .map((r) => r.hold)
      .filter((h) => q.statuses.includes(h.status) && (!q.targetKind || h.targetKind === q.targetKind) && (!q.targetId || h.targetId === q.targetId) && (!q.cursor || h.holdId < q.cursor))
      .sort((a, b) => (a.holdId < b.holdId ? 1 : -1));
    const items = all.slice(0, q.limit);
    return { items, nextCursor: all.length > q.limit ? items.at(-1)!.holdId : null };
  }
}
