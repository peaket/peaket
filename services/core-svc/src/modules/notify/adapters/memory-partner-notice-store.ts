// F-06-3-notice 파트너 알림 원장의 메모리 구현(단위 시험·개발). Drizzle 구현과 같은 계약을 지킨다.
import type { PartnerInboxEntry } from '../domain/partner-inbox.js';
import type { PartnerNotice, PartnerNoticeBacklog, PartnerNoticeInput, PartnerNoticeResult, PartnerNoticeStore } from '../domain/partner-notice.js';
import { MemoryPartnerInboxStore } from './memory-partner-inbox-store.js';

const OPEN: ReadonlySet<PartnerNotice['status']> = new Set(['PENDING', 'RETRYING']);
const DAY_MS = 24 * 60 * 60 * 1000;
const copy = (r: PartnerNotice): PartnerNotice => ({ ...r, vars: { ...r.vars } });

export class MemoryPartnerNoticeStore implements PartnerNoticeStore {
  readonly rows = new Map<string, PartnerNotice>();
  /** 판매자 표의 이메일. 시험이 넣고 고친다. 없는 키는 없는 판매자다 */
  readonly emails = new Map<string, string | null>();
  /** 알림을 넣는 알림함. 모듈 조립이 모든 원천이 함께 쓰는 것으로 바꾼다 */
  inbox = new MemoryPartnerInboxStore();

  async insert(input: PartnerNoticeInput, now: Date, inbox?: PartnerInboxEntry): Promise<boolean> {
    if (this.rows.has(input.dedupKey)) return false;
    this.rows.set(input.dedupKey, {
      ...input,
      vars: { ...input.vars },
      status: 'PENDING',
      attempts: 0,
      nextAttemptAt: now,
      leaseUntil: null,
      lastError: null,
      providerMessageId: null,
      createdAt: now,
      finishedAt: null,
    });
    if (inbox) this.inbox.insert(inbox);
    return true;
  }

  async find(dedupKey: string): Promise<PartnerNotice | undefined> {
    const row = this.rows.get(dedupKey);
    return row ? copy(row) : undefined;
  }

  async promoterEmail(promoterId: string): Promise<{ email: string | null } | undefined> {
    if (!this.emails.has(promoterId)) return undefined;
    return { email: this.emails.get(promoterId) ?? null };
  }

  async leaseDue(now: Date, limit: number, leaseMs: number): Promise<PartnerNotice[]> {
    const due = [...this.rows.values()]
      .filter((r) => OPEN.has(r.status) && r.nextAttemptAt.getTime() <= now.getTime() && (r.leaseUntil === null || r.leaseUntil.getTime() <= now.getTime()))
      .sort((a, b) => a.nextAttemptAt.getTime() - b.nextAttemptAt.getTime() || a.createdAt.getTime() - b.createdAt.getTime() || a.dedupKey.localeCompare(b.dedupKey))
      .slice(0, Math.max(0, limit));
    const lease = new Date(now.getTime() + leaseMs);
    return due.map((r) => {
      const leased = { ...r, leaseUntil: lease };
      this.rows.set(r.dedupKey, leased);
      return copy(leased);
    });
  }

  async record(row: PartnerNotice, result: PartnerNoticeResult): Promise<boolean> {
    const current = this.rows.get(row.dedupKey);
    if (!current || !OPEN.has(current.status)) return false;
    if (row.leaseUntil === null || current.leaseUntil === null || current.leaseUntil.getTime() !== row.leaseUntil.getTime()) return false;
    this.rows.set(row.dedupKey, {
      ...current,
      status: result.status,
      attempts: result.attempts,
      nextAttemptAt: result.nextAttemptAt,
      leaseUntil: null,
      lastError: result.lastError,
      providerMessageId: result.providerMessageId,
      finishedAt: result.finishedAt,
    });
    return true;
  }

  async backlog(now: Date): Promise<PartnerNoticeBacklog> {
    const all = [...this.rows.values()];
    const open = all.filter((r) => OPEN.has(r.status));
    const oldest = open.length === 0 ? null : Math.min(...open.map((r) => r.createdAt.getTime()));
    const cutoff = now.getTime() - DAY_MS;
    return {
      oldestOpenAt: oldest === null ? null : new Date(oldest),
      undelivered: all.filter((r) => (r.status === 'DEAD' || r.status === 'EXPIRED') && r.finishedAt !== null && r.finishedAt.getTime() >= cutoff).length,
    };
  }
}
