// F-06-3-notice 파트너 알림 원장(0084 partner_notification)의 PostgreSQL 구현.
// 발송기(core_notify)로 붙는다. 받는 주소는 promoter.email에서 보내는 순간에만 읽는다.
// 임대는 짧은 트랜잭션에서 FOR UPDATE SKIP LOCKED로 걸고, 결과 쓰기는 임대를 쥔 열린 행만 고치는 조건부 갱신 하나다.
import { and, asc, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { Database, DbTransaction } from '@peaket/platform';
import type { PartnerInboxEntry, PartnerInboxSignals } from '../../domain/partner-inbox.js';
import type { PartnerNotice, PartnerNoticeBacklog, PartnerNoticeInput, PartnerNoticeResult, PartnerNoticeStore } from '../../domain/partner-notice.js';
import { insertPartnerInbox } from './partner-inbox-insert.js';
import { partnerNotification as t } from './schema.js';

const OPEN = ['PENDING', 'RETRYING'] as const;
const DAY_MS = 24 * 60 * 60 * 1000;

const toNotice = (r: typeof t.$inferSelect): PartnerNotice => ({
  dedupKey: r.dedupKey,
  kind: r.kind as PartnerNotice['kind'],
  promoterId: r.promoterId,
  vars: { payoutDate: r.vars.payoutDate },
  expiresAt: r.expiresAt,
  status: r.status as PartnerNotice['status'],
  attempts: r.attempts,
  nextAttemptAt: r.nextAttemptAt,
  leaseUntil: r.leaseUntil,
  lastError: r.lastError,
  providerMessageId: r.providerMessageId,
  createdAt: r.createdAt,
  finishedAt: r.finishedAt,
});

export class DrizzlePartnerNoticeStore implements PartnerNoticeStore {
  constructor(
    private readonly db: Database,
    /** 없으면(지표만 읽는 조립·직접 조립한 시험) 새 알림을 세지 않는다 */
    private readonly inboxSignals?: PartnerInboxSignals,
  ) {}

  async insert(input: PartnerNoticeInput, now: Date, inbox?: PartnerInboxEntry): Promise<boolean> {
    const done = await this.db.transaction(async (tx) => {
      const created = await this.#insertNotice(tx, input, now);
      return { created, noticed: created && inbox !== undefined && (await insertPartnerInbox(tx, inbox)) };
    });
    if (inbox && done.noticed) this.inboxSignals?.created(inbox.kind);
    return done.created;
  }

  async #insertNotice(tx: DbTransaction, input: PartnerNoticeInput, now: Date): Promise<boolean> {
    const rows = await tx
      .insert(t)
      .values({
        dedupKey: input.dedupKey,
        kind: input.kind,
        promoterId: input.promoterId,
        vars: { ...input.vars },
        status: 'PENDING',
        attempts: 0,
        nextAttemptAt: now,
        leaseUntil: null,
        expiresAt: input.expiresAt,
        lastError: null,
        providerMessageId: null,
        createdAt: now,
        finishedAt: null,
      })
      .onConflictDoNothing({ target: t.dedupKey })
      .returning({ dedupKey: t.dedupKey });
    return rows.length > 0;
  }

  async find(dedupKey: string): Promise<PartnerNotice | undefined> {
    const rows = await this.db.db.select().from(t).where(eq(t.dedupKey, dedupKey)).limit(1);
    return rows[0] ? toNotice(rows[0]) : undefined;
  }

  async promoterEmail(promoterId: string): Promise<{ email: string | null } | undefined> {
    const r = await this.db.pool.query<{ email: string | null }>('select email from promoter where id = $1', [promoterId]);
    if (r.rows.length === 0) return undefined;
    return { email: r.rows[0]!.email ?? null };
  }

  async leaseDue(now: Date, limit: number, leaseMs: number): Promise<PartnerNotice[]> {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(t)
        .where(
          and(
            inArray(t.status, [...OPEN]),
            lte(t.nextAttemptAt, now),
            or(isNull(t.leaseUntil), lte(t.leaseUntil, now)),
          ),
        )
        .orderBy(asc(t.nextAttemptAt), asc(t.createdAt), asc(t.dedupKey))
        .limit(Math.max(0, limit))
        .for('update', { skipLocked: true });
      const leaseUntil = new Date(now.getTime() + leaseMs);
      for (const r of rows) await tx.update(t).set({ leaseUntil }).where(eq(t.dedupKey, r.dedupKey));
      return rows.map((r) => toNotice({ ...r, leaseUntil }));
    });
  }

  async record(row: PartnerNotice, result: PartnerNoticeResult): Promise<boolean> {
    const rows = await this.db.db
      .update(t)
      .set({
        status: result.status,
        attempts: result.attempts,
        nextAttemptAt: result.nextAttemptAt,
        leaseUntil: null,
        lastError: result.lastError,
        providerMessageId: result.providerMessageId,
        finishedAt: result.finishedAt,
      })
      .where(
        and(
          eq(t.dedupKey, row.dedupKey),
          inArray(t.status, [...OPEN]),
          row.leaseUntil === null ? isNull(t.leaseUntil) : eq(t.leaseUntil, row.leaseUntil),
        ),
      )
      .returning({ dedupKey: t.dedupKey });
    return rows.length === 1;
  }

  async backlog(now: Date): Promise<PartnerNoticeBacklog> {
    const cutoff = new Date(now.getTime() - DAY_MS);
    const rows = await this.db.db
      .select({
        oldestOpenAt: sql<Date | string | null>`min(${t.createdAt}) filter (where ${t.status} in ('PENDING', 'RETRYING'))`,
        undelivered: sql<number>`(count(*) filter (where ${t.status} in ('DEAD', 'EXPIRED') and ${t.finishedAt} >= ${cutoff}))::int`,
      })
      .from(t);
    const row = rows[0];
    const oldest = row?.oldestOpenAt ?? null;
    return {
      oldestOpenAt: oldest === null ? null : new Date(oldest),
      undelivered: Number(row?.undelivered ?? 0),
    };
  }
}
