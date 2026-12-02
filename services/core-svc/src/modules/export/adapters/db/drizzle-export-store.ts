// export Drizzle 저장소. 파트너 경로는 core_partner(RLS)로 읽고 쓴다.
// 접속기록은 core Outbox 사건 `audit.data-accessed`로 낸다(소유자 결정 2026-11-16 OPEN[43], ADR-0278).
// 사건 만들기(검사)는 트랜잭션을 열기 전에 하고, Outbox는 같은 트랜잭션의 마지막 문장으로 쓴다(ADR-0116 결정 3).
import { and, desc, eq } from 'drizzle-orm';
import { type Clock, type Database, writeOutbox } from '@peaket/platform';
import type { AttendeeExportStore, AttendeeViewRecord } from '../../domain/ports.js';
import type { AttendeeExportRecord, ExportFormat, ExportResult } from '../../domain/export.js';
import { DATA_ACCESSED_TOPIC, downloadAccessEvent, listAccessEvent } from '../../domain/data-accessed.js';
import { jsonDataAccessedCodec } from '../data-accessed-outbox.js';
import { attendeeExport } from './schema.js';

const toRecord = (row: typeof attendeeExport.$inferSelect): AttendeeExportRecord => ({
  exportId: row.id,
  promoterId: row.promoterId,
  eventId: row.eventId,
  actorAccountId: row.actorAccountId,
  actorDisplayName: row.actorDisplayName,
  actorRole: row.actorRole,
  reason: row.reason,
  format: row.format as ExportFormat,
  count: row.count,
  result: row.result as ExportResult,
  createdAt: row.createdAt,
  expiresAt: row.expiresAt,
});

export class DrizzleAttendeeExportStore implements AttendeeExportStore {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
  ) {}

  /** 내려받기 이력과 DOWNLOAD 사건 Outbox 행을 한 트랜잭션에 쓴다. 하나라도 실패하면 둘 다 되돌리고 오류를 던진다 */
  // 접속지(둘째 인자)는 DOWNLOAD 사건에만 싣는다. attendee_export(이력)에는 없다(리뷰 R2)
  async recordExport(record: AttendeeExportRecord, access: { clientIp: string }): Promise<void> {
    const event = downloadAccessEvent(record, access);
    const payload = jsonDataAccessedCodec.encode(event);
    await this.db.transaction(
      async (tx) => {
        await tx.insert(attendeeExport).values({
          id: record.exportId,
          promoterId: record.promoterId,
          eventId: record.eventId,
          actorAccountId: record.actorAccountId,
          actorDisplayName: record.actorDisplayName,
          actorRole: record.actorRole,
          reason: record.reason,
          format: record.format,
          count: record.count,
          result: record.result,
          createdAt: record.createdAt,
          expiresAt: record.expiresAt,
        });
        await writeOutbox(tx, this.clock, [{ topic: DATA_ACCESSED_TOPIC, key: event.actorAccountId, payload }]);
      },
      { tenantId: record.promoterId, accessMode: 'read write' },
    );
  }

  /** 명단 보기 LIST 사건 Outbox 행 하나. export_id·reason·format은 사건에 없다(W7-audit A2-19) */
  async recordView(view: AttendeeViewRecord): Promise<void> {
    const event = listAccessEvent(view);
    const payload = jsonDataAccessedCodec.encode(event);
    await this.db.transaction(
      async (tx) => {
        await writeOutbox(tx, this.clock, [{ topic: DATA_ACCESSED_TOPIC, key: event.actorAccountId, payload }]);
      },
      { tenantId: view.promoterId, accessMode: 'read write' },
    );
  }

  async list(promoterId: string, eventId: string, limit: number): Promise<AttendeeExportRecord[]> {
    return this.db.transaction(
      async (tx) => {
        const rows = await tx
          .select()
          .from(attendeeExport)
          .where(and(eq(attendeeExport.promoterId, promoterId), eq(attendeeExport.eventId, eventId)))
          .orderBy(desc(attendeeExport.createdAt), desc(attendeeExport.id))
          .limit(limit);
        return rows.map(toRecord);
      },
      { tenantId: promoterId, accessMode: 'read only' },
    );
  }
}
