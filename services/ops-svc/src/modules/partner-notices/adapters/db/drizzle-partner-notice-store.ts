// 운영 파트너 긴급 공지 저장소(F-03-5 OPS-410, ops 0045). 목록은 (sent_at, id) 키셋으로 최신순이다.
import type { Database } from '@peaket/platform';
import { and, desc, eq, lt, or, type SQL } from 'drizzle-orm';
import type { PartnerNoticeChannel, PartnerNoticePhase, PartnerNoticeRecord, PartnerNoticeTarget } from '../../domain/partner-notice.js';
import { PartnerNoticeInsertConflictError, type PartnerNoticeListQuery, type PartnerNoticeStore } from '../../domain/ports.js';
import { partnerNotice } from './schema.js';

type Row = typeof partnerNotice.$inferSelect;

const pgCode = (e: unknown): string | undefined => {
  const any = e as { code?: unknown; cause?: { code?: unknown } } | undefined;
  const code = any?.code ?? any?.cause?.code;
  return typeof code === 'string' ? code : undefined;
};

const recordOf = (r: Row): PartnerNoticeRecord => ({
  noticeId: r.id,
  targetKind: r.targetKind as PartnerNoticeTarget,
  eventId: r.eventId,
  phase: r.phase as PartnerNoticePhase,
  title: r.title,
  body: r.body,
  channels: [...r.channels] as PartnerNoticeChannel[],
  sentBy: r.sentBy,
  sentByRole: r.sentByRole,
  sentAtMs: r.sentAt.getTime(),
  recipientCount: r.recipientCount,
  version: r.version,
  idempotencyKey: r.idempotencyKey,
  requestHash: r.requestHash,
  createdAtMs: r.createdAt.getTime(),
});

export class DrizzlePartnerNoticeStore implements PartnerNoticeStore {
  constructor(private readonly database: Database) {}

  async insert(record: PartnerNoticeRecord): Promise<void> {
    try {
      await this.database.db.insert(partnerNotice).values({
        id: record.noticeId,
        targetKind: record.targetKind,
        eventId: record.eventId,
        phase: record.phase,
        title: record.title,
        body: record.body,
        channels: [...record.channels],
        sentBy: record.sentBy,
        sentByRole: record.sentByRole,
        sentAt: new Date(record.sentAtMs),
        recipientCount: record.recipientCount,
        version: record.version,
        idempotencyKey: record.idempotencyKey,
        requestHash: record.requestHash,
        createdAt: new Date(record.createdAtMs),
      });
    } catch (e) {
      // 23505는 (sent_by, idempotency_key) 유일 제약 위반이다. 다른 요청이 같은 키로 먼저 넣었다는 뜻이라
      // 부르는 쪽이 기존 공지를 찾아 같은 요청인지 견주도록 Conflict 오류로 바꾼다.
      if (pgCode(e) === '23505') throw new PartnerNoticeInsertConflictError(e);
      throw e;
    }
  }

  async findByIdempotency(sentBy: string, idempotencyKey: string): Promise<PartnerNoticeRecord | undefined> {
    const rows = await this.database.db
      .select()
      .from(partnerNotice)
      .where(and(eq(partnerNotice.sentBy, sentBy), eq(partnerNotice.idempotencyKey, idempotencyKey)))
      .limit(1);
    return rows[0] ? recordOf(rows[0]) : undefined;
  }

  async list(query: PartnerNoticeListQuery): Promise<readonly PartnerNoticeRecord[]> {
    const conditions: SQL[] = [];
    if (query.eventId) conditions.push(eq(partnerNotice.eventId, query.eventId));
    if (query.after) {
      // (sent_at, id) 키셋이다. 보낸 시각이 같아도 id로 이어 읽어 행을 건너뛰거나 겹쳐 읽지 않는다.
      const after = query.after;
      const older = or(
        lt(partnerNotice.sentAt, new Date(after.sentAtMs)),
        and(eq(partnerNotice.sentAt, new Date(after.sentAtMs)), lt(partnerNotice.id, after.id)),
      );
      if (older) conditions.push(older);
    }
    const rows = await this.database.db
      .select()
      .from(partnerNotice)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(partnerNotice.sentAt), desc(partnerNotice.id))
      .limit(query.limit);
    return rows.map(recordOf);
  }
}
