// 전송 기록 DB 어댑터(kopis_report, 정비 역할 core_maintenance 연결, ADR-0433 결정 4, 마이그레이션 0076).
// 시도 하나는 upsert 한 문장이라 두 복제가 겹쳐 돌아도 시도 수를 잃지 않는다(정비 일은 Lease 리더만 돌지만 그래도 원자적으로 쓴다).
import type { Database } from '@peaket/platform';
import { and, asc, between, desc, eq, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import type { KopisAttempt, KopisReportRow, KopisReportStatus, KopisReportStore } from '../../domain/ports.js';
import { kopisReport } from './schema.js';

/** 연속 실패 일수를 셀 때 거슬러 보는 날 수의 상한 [가정] */
const UNSENT_DATES_LIMIT = 400;

const columns = {
  reportDate: kopisReport.reportDate,
  eventId: kopisReport.eventId,
  payloadHash: kopisReport.payloadHash,
  status: kopisReport.status,
  attempts: kopisReport.attempts,
  sentAt: kopisReport.sentAt,
  firstFailedAt: kopisReport.firstFailedAt,
  lastError: kopisReport.lastError,
  overdueRaisedAt: kopisReport.overdueRaisedAt,
  onsaleDeferredSince: kopisReport.onsaleDeferredSince,
};

type Selected = Pick<typeof kopisReport.$inferSelect, keyof typeof columns>;

const rowOf = (r: Selected): KopisReportRow => ({ ...r, status: r.status as KopisReportStatus });

export class DrizzleKopisReportStore implements KopisReportStore {
  constructor(private readonly database: Database) {}

  async rowsBetween(from: string, to: string): Promise<KopisReportRow[]> {
    const rows = await this.database.db
      .select(columns)
      .from(kopisReport)
      .where(between(kopisReport.reportDate, from, to))
      .orderBy(asc(kopisReport.reportDate), asc(kopisReport.eventId));
    return rows.map(rowOf);
  }

  async recordAttempt(a: KopisAttempt): Promise<KopisReportRow> {
    const ok = a.failure === undefined;
    const [row] = await this.database.db
      .insert(kopisReport)
      .values({
        reportDate: a.reportDate,
        eventId: a.eventId,
        payloadHash: a.payloadHash,
        status: ok ? 'SENT' : 'RETRYING',
        attempts: 1,
        sentAt: ok ? a.at : null,
        firstFailedAt: ok ? null : a.at,
        lastError: a.failure ?? null,
        createdAt: a.at,
        updatedAt: a.at,
      })
      .onConflictDoUpdate({
        target: [kopisReport.reportDate, kopisReport.eventId],
        set: ok
          ? { payloadHash: a.payloadHash, attempts: sql`${kopisReport.attempts} + 1`, status: 'SENT', sentAt: a.at, updatedAt: a.at }
          : {
              payloadHash: a.payloadHash,
              attempts: sql`${kopisReport.attempts} + 1`,
              // 하루 넘김 표시(FAILED)는 실패를 다시 해도 그대로 둔다
              status: sql`case when ${kopisReport.status} = 'FAILED' then 'FAILED' else 'RETRYING' end`,
              firstFailedAt: sql`coalesce(${kopisReport.firstFailedAt}, ${a.at})`,
              lastError: a.failure,
              updatedAt: a.at,
            },
      })
      .returning(columns);
    return rowOf(row!);
  }

  async markOverdue(reportDate: string, eventId: string, at: Date): Promise<void> {
    await this.database.db
      .update(kopisReport)
      .set({ status: 'FAILED', overdueRaisedAt: at, updatedAt: at })
      .where(and(eq(kopisReport.reportDate, reportDate), eq(kopisReport.eventId, eventId), ne(kopisReport.status, 'SENT'), isNull(kopisReport.overdueRaisedAt)));
  }

  async markDeferred(reportDate: string, eventIds: readonly string[], since: Date): Promise<void> {
    if (eventIds.length === 0) return;
    await this.database.db
      .update(kopisReport)
      .set({ onsaleDeferredSince: since, updatedAt: since })
      .where(and(eq(kopisReport.reportDate, reportDate), inArray(kopisReport.eventId, [...eventIds]), ne(kopisReport.status, 'SENT')));
  }

  async unsentDatesThrough(through: string): Promise<string[]> {
    // kopis_report_unsent_idx(부분 인덱스, status <> 'SENT')를 탄다
    const rows = await this.database.db
      .selectDistinct({ reportDate: kopisReport.reportDate })
      .from(kopisReport)
      .where(and(ne(kopisReport.status, 'SENT'), lte(kopisReport.reportDate, through)))
      .orderBy(desc(kopisReport.reportDate))
      .limit(UNSENT_DATES_LIMIT);
    return rows.map((r) => r.reportDate);
  }
}
