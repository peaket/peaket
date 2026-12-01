// 문의 저장소(운영 core DB). 접수·추가 문의·Outbox·멱등 기록을 한 트랜잭션에 쓴다(ASVS 2.3.3).
// 접수 번호는 KST 월별 잠금(pg_advisory_xact_lock)과 유일 제약으로 겹치지 않게 만들고, 계정당 하루 10건 한도도 같은 트랜잭션에서 센다.
import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { type Clock, type Database, type DbTransaction, IdempotencyStore, kstDayStart, ProblemError, writeOutbox } from '@peaket/platform';
import {
  inquiryNumber,
  inquiryNumberPrefix,
  type InquiryListPage,
  type InquiryListQuery,
  type InquiryMessageRecord,
  type InquiryRecord,
} from '../../domain/inquiry.js';
import { InquiryClosedError, type IdempotentWrite, type InquiryAppendInput, type InquiryCreateInput, type InquiryStore } from '../../domain/ports.js';
import { caseRequestOutbox } from '../case-request-outbox.js';
import { inquiry, inquiryMessage } from './schema.js';

const DAY = 24 * 60 * 60 * 1000;
const DAILY_LIMIT = 10;

/** Drizzle select는 timestamp를 Date로 주지만 raw max()는 문자열로 준다. 둘 다 ms로 바꾼다. */
const ms = (d: unknown): number | null => {
  if (d === null || d === undefined) return null;
  if (d instanceof Date) return d.getTime();
  if (typeof d === 'number') return d;
  const n = Date.parse(String(d));
  return Number.isFinite(n) ? n : null;
};
const date = (v: number | null): Date | null => (v === null ? null : new Date(v));

type InquiryRow = typeof inquiry.$inferSelect;
type MessageRow = typeof inquiryMessage.$inferSelect;

const rowOf = (r: InquiryRow, lastAgentMessageAtMs: number | null = null): InquiryRecord => ({
  id: r.id,
  number: r.number,
  accountId: r.accountId,
  category: r.category as InquiryRecord['category'],
  orderRef: r.orderRef,
  title: r.title,
  status: r.status as InquiryRecord['status'],
  caseId: r.caseId,
  createdAtMs: r.createdAt.getTime(),
  answeredAtMs: ms(r.answeredAt),
  fanViewedAtMs: ms(r.fanViewedAt),
  closedAtMs: ms(r.closedAt),
  purgeAtMs: ms(r.purgeAt),
  lastAgentMessageAtMs,
});

const messageRowOf = (r: MessageRow): InquiryMessageRecord => ({
  id: r.id,
  inquiryId: r.inquiryId,
  authorKind: r.authorKind as InquiryMessageRecord['authorKind'],
  kind: r.kind as InquiryMessageRecord['kind'],
  body: r.body,
  createdAtMs: r.createdAt.getTime(),
});

export class DrizzleInquiryStore implements InquiryStore {
  private readonly idem: IdempotencyStore;

  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
  ) {
    this.idem = new IdempotencyStore({ clock });
  }

  async createInquiry(i: InquiryCreateInput, idem?: IdempotentWrite): Promise<{ inquiry: InquiryRecord; replayed: boolean }> {
    if (!idem) {
      const made = await this.db.transaction((tx) => this.#createInTx(tx, i));
      return { inquiry: made, replayed: false };
    }
    let replayed = false;
    const made = await this.db.transaction((tx) =>
      this.idem.run<InquiryRecord>(tx, idem, {
        execute: async () => {
          const record = await this.#createInTx(tx, i);
          return { resultRef: record.id, value: record };
        },
        replay: async (ref) => {
          const record = await this.#getInTx(tx, ref);
          if (!record) throw new Error('멱등 결과의 문의가 없다');
          replayed = true;
          return record;
        },
      }),
    );
    return { inquiry: made, replayed };
  }

  async appendMessage(i: InquiryAppendInput, idem?: IdempotentWrite): Promise<{ message: InquiryMessageRecord; replayed: boolean }> {
    if (!idem) {
      const made = await this.db.transaction((tx) => this.#appendInTx(tx, i));
      return { message: made, replayed: false };
    }
    let replayed = false;
    const made = await this.db.transaction((tx) =>
      this.idem.run<InquiryMessageRecord>(tx, idem, {
        execute: async () => {
          const record = await this.#appendInTx(tx, i);
          return { resultRef: record.id, value: record };
        },
        replay: async (ref) => {
          const row = await this.#getMessageInTx(tx, ref);
          if (!row) throw new Error('멱등 결과의 문의 기록이 없다');
          replayed = true;
          return row;
        },
      }),
    );
    return { message: made, replayed };
  }

  async #createInTx(tx: DbTransaction, i: InquiryCreateInput): Promise<InquiryRecord> {
    const day = kstDayStart(i.inquiry.createdAtMs);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`peaket.inquiry.daily:${i.inquiry.accountId}:${day}`}))`);
    const counts = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(inquiry)
      .where(and(eq(inquiry.accountId, i.inquiry.accountId), gte(inquiry.createdAt, new Date(day)), lt(inquiry.createdAt, new Date(day + DAY))));
    if ((counts[0]?.n ?? 0) >= DAILY_LIMIT) {
      const retryAfterSeconds = Math.max(1, Math.ceil((day + DAY - i.inquiry.createdAtMs) / 1000));
      throw new ProblemError({ type: 'inquiry-daily-limit', status: 429, title: '오늘은 더 문의할 수 없습니다', retryAfterSeconds });
    }

    const number = await this.#nextNumber(tx, i.inquiry.createdAtMs);
    const [row] = await tx
      .insert(inquiry)
      .values({
        id: i.inquiry.id,
        number,
        accountId: i.inquiry.accountId,
        category: i.inquiry.category,
        orderRef: i.inquiry.orderRef,
        title: i.inquiry.title,
        status: 'RECEIVED',
        caseId: null,
        createdAt: new Date(i.inquiry.createdAtMs),
        answeredAt: null,
        fanViewedAt: null,
        closedAt: null,
        purgeAt: null,
      })
      .returning();
    if (!row) throw new Error('문의를 넣지 못했다');

    await tx.insert(inquiryMessage).values({
      id: i.message.id,
      inquiryId: i.message.inquiryId,
      authorKind: i.message.authorKind,
      kind: i.message.kind,
      body: i.message.body,
      createdAt: new Date(i.message.createdAtMs),
    });
    await writeOutbox(tx, this.clock, [caseRequestOutbox(i.outbox)]);
    return rowOf(row);
  }

  async #appendInTx(tx: DbTransaction, i: InquiryAppendInput): Promise<InquiryMessageRecord> {
    const changed = await tx
      .update(inquiry)
      .set({
        status: i.inquiry.status,
        answeredAt: date(i.inquiry.answeredAtMs),
        closedAt: null,
        purgeAt: null,
        caseId: i.inquiry.caseId,
      })
      .where(and(eq(inquiry.id, i.inquiry.id), ne(inquiry.status, 'CLOSED')))
      .returning({ id: inquiry.id });
    if (changed.length === 0) throw new InquiryClosedError();

    await tx.insert(inquiryMessage).values({
      id: i.message.id,
      inquiryId: i.message.inquiryId,
      authorKind: i.message.authorKind,
      kind: i.message.kind,
      body: i.message.body,
      createdAt: new Date(i.message.createdAtMs),
    });
    await writeOutbox(tx, this.clock, [caseRequestOutbox(i.outbox)]);
    return i.message;
  }

  /** KST 월별 접수 번호. 같은 달 접수는 잠금으로 줄을 세우고, 마지막 번호 다음을 쓴다. */
  async #nextNumber(tx: DbTransaction, createdAtMs: number): Promise<string> {
    const prefix = inquiryNumberPrefix(createdAtMs);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`peaket.inquiry.number:${prefix}`}))`);
    const rows = (await tx.execute(sql`select number from inquiry where number like ${`${prefix}-%`} order by number desc limit 1`)).rows as { number: string }[];
    const seq = rows[0] ? Number(rows[0].number.slice(prefix.length + 1)) + 1 : 1;
    if (seq > 9_999) throw new ProblemError({ type: 'inquiry-number-exhausted', status: 503, title: '이번 달 접수 번호를 모두 썼습니다' });
    return inquiryNumber(prefix, seq);
  }

  async get(inquiryId: string): Promise<InquiryRecord | null> {
    const rows = await this.db.db.select().from(inquiry).where(eq(inquiry.id, inquiryId)).limit(1);
    const row = rows[0];
    if (!row) return null;
    return rowOf(row, await this.#lastAgentMessageAt(inquiryId));
  }

  async #getInTx(tx: DbTransaction, inquiryId: string): Promise<InquiryRecord | null> {
    const rows = await tx.select().from(inquiry).where(eq(inquiry.id, inquiryId)).limit(1);
    const row = rows[0];
    if (!row) return null;
    const last = await tx
      .select({ at: sql<unknown>`max(${inquiryMessage.createdAt})` })
      .from(inquiryMessage)
      .where(and(eq(inquiryMessage.inquiryId, inquiryId), eq(inquiryMessage.authorKind, 'AGENT')));
    return rowOf(row, ms(last[0]?.at));
  }

  async #getMessageInTx(tx: DbTransaction, messageId: string): Promise<InquiryMessageRecord | null> {
    const rows = await tx.select().from(inquiryMessage).where(eq(inquiryMessage.id, messageId)).limit(1);
    return rows[0] ? messageRowOf(rows[0]) : null;
  }

  async #lastAgentMessageAt(inquiryId: string): Promise<number | null> {
    const rows = await this.db.db
      .select({ at: sql<unknown>`max(${inquiryMessage.createdAt})` })
      .from(inquiryMessage)
      .where(and(eq(inquiryMessage.inquiryId, inquiryId), eq(inquiryMessage.authorKind, 'AGENT')));
    return ms(rows[0]?.at);
  }

  async listByAccount(accountId: string, q: InquiryListQuery): Promise<InquiryListPage> {
    const where = q.statuses && q.statuses.length > 0 ? and(eq(inquiry.accountId, accountId), inArray(inquiry.status, [...q.statuses])) : eq(inquiry.accountId, accountId);
    const offset = (q.page - 1) * q.limit;
    const [rows, totals] = await Promise.all([
      this.db.db.select().from(inquiry).where(where).orderBy(desc(inquiry.createdAt), desc(inquiry.id)).limit(q.limit).offset(offset),
      this.db.db.select({ n: sql<number>`count(*)::int` }).from(inquiry).where(where),
    ]);
    const ids = rows.map((r) => r.id);
    const agents = ids.length
      ? await this.db.db
          .select({ inquiryId: inquiryMessage.inquiryId, at: sql<unknown>`max(${inquiryMessage.createdAt})` })
          .from(inquiryMessage)
          .where(and(inArray(inquiryMessage.inquiryId, ids), eq(inquiryMessage.authorKind, 'AGENT')))
          .groupBy(inquiryMessage.inquiryId)
      : [];
    const lastByInquiry = new Map(agents.map((a) => [a.inquiryId, ms(a.at)]));
    return { items: rows.map((r) => rowOf(r, lastByInquiry.get(r.id) ?? null)), total: totals[0]?.n ?? 0 };
  }

  async messages(inquiryId: string): Promise<readonly InquiryMessageRecord[]> {
    const rows = await this.db.db.select().from(inquiryMessage).where(eq(inquiryMessage.inquiryId, inquiryId)).orderBy(asc(inquiryMessage.createdAt), asc(inquiryMessage.id));
    return rows.map(messageRowOf);
  }

  async markViewed(inquiryId: string, nowMs: number): Promise<void> {
    const now = new Date(nowMs);
    await this.db.db
      .update(inquiry)
      .set({ fanViewedAt: now })
      .where(and(eq(inquiry.id, inquiryId), or(isNull(inquiry.fanViewedAt), lt(inquiry.fanViewedAt, now))));
  }

  async countCreatedSince(accountId: string, sinceMs: number): Promise<number> {
    const rows = await this.db.db
      .select({ n: sql<number>`count(*)::int` })
      .from(inquiry)
      .where(and(eq(inquiry.accountId, accountId), gte(inquiry.createdAt, new Date(sinceMs))));
    return rows[0]?.n ?? 0;
  }

  async update(record: InquiryRecord): Promise<boolean> {
    const changed = await this.db.db
      .update(inquiry)
      .set({
        status: record.status,
        answeredAt: date(record.answeredAtMs),
        fanViewedAt: date(record.fanViewedAtMs),
        closedAt: date(record.closedAtMs),
        purgeAt: date(record.purgeAtMs),
        caseId: record.caseId,
      })
      .where(eq(inquiry.id, record.id))
      .returning({ id: inquiry.id });
    return changed.length > 0;
  }
}
