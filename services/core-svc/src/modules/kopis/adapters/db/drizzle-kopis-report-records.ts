// 파트너사 화면의 전송 기록 읽기(core_ops 연결, 마이그레이션 0180, ADR-0679).
import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { KopisReportStatus } from '../../domain/ports.js';
import type { KopisReportCursor, KopisReportRecord, KopisReportRecords } from '../../domain/report-records.js';

type Row = {
  report_date: string;
  event_id: string;
  title: string;
  starts_at: Date | string;
  status: KopisReportStatus;
  attempts: number;
  sent_at: Date | string | null;
  last_error: string | null;
  payload_hash: string;
};

export class DrizzleKopisReportRecords implements KopisReportRecords {
  constructor(private readonly database: Database) {}

  async ofPromoter(q: { promoterId: string; after?: KopisReportCursor; limit: number }): Promise<KopisReportRecord[]> {
    const after = q.after ? sql`and (k.report_date, k.event_id) < (${q.after.reportDate}::date, ${q.after.eventId}::uuid)` : sql``;
    const { rows } = await this.database.db.execute<Row>(sql`
      select k.report_date::text as report_date, k.event_id, p.title, e.starts_at, k.status, k.attempts, k.sent_at, k.last_error, k.payload_hash
        from kopis_report k
        join event e on e.id = k.event_id
        join production p on p.id = e.production_id
       where e.promoter_id = ${q.promoterId}::uuid ${after}
       order by k.report_date desc, k.event_id desc
       limit ${q.limit}`);
    return rows.map((r) => ({
      reportDate: r.report_date,
      eventId: r.event_id,
      title: r.title,
      startsAt: new Date(r.starts_at),
      status: r.status,
      attempts: r.attempts,
      sentAt: r.sent_at === null ? null : new Date(r.sent_at),
      lastError: r.last_error,
      payloadHash: r.payload_hash,
    }));
  }
}
