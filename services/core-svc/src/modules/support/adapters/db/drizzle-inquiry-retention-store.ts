// 보관 기간이 지난 문의 지우기(정비 역할 core_maintenance의 연결, ADR-0551, 정비 일 inquiry-retention).
// 정비 역할은 지울지 판단하는 칸만 읽는다(0110). 그래서 본문·제목·계정은 읽지 않고, 기록은 외래 키(on delete cascade)가 함께 지운다.
import type { Database, DbTransaction } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { DISPUTE_INQUIRY_CATEGORIES, INQUIRY_RETENTION_YEARS } from '../../domain/inquiry.js';
import type { InquiryRetentionStore } from '../../domain/ports.js';

/**
 * 지운 문의의 파기 기록을 같은 트랜잭션에 적는 자리(FR-044, ADR-0555). 실패하면 지우기도 되돌린다.
 * platform의 recordErasure가 들어오면 maintenance-tasks.ts가 { service: 'core-svc', target: 'inquiry', basis: 'RETENTION_EXPIRED' }로 넘긴다.
 */
export type RecordInquiryErasure = (tx: DbTransaction, inquiryIds: readonly string[], erasedAtMs: number) => Promise<void>;

export class DrizzleInquiryRetentionStore implements InquiryRetentionStore {
  constructor(
    private readonly db: Database,
    private readonly recordErased?: RecordInquiryErasure,
  ) {}

  async purgeExpired(nowMs: number, limit: number): Promise<readonly string[]> {
    if (!Number.isSafeInteger(limit) || limit < 1) return [];
    const now = sql`${new Date(nowMs)}::timestamptz`;
    // domain inquiryPurgeable과 같은 규칙. purge_at만 믿지 않고 닫힌 시각에서 법정 햇수를 다시 센다
    const due = (t: string) => {
      const c = (name: string) => sql.raw(`${t}.${name}`);
      return sql`${c('status')} = 'CLOSED' and ${c('retention_hold')} is null and ${c('purge_at')} <= ${now}
        and (${c('closed_at')} at time zone 'UTC' + make_interval(years => case
              when ${c('order_ref')} is not null then ${sql.raw(String(INQUIRY_RETENTION_YEARS.CONTRACT))}
              when ${c('category')} = any(${sql.param([...DISPUTE_INQUIRY_CATEGORIES])}::text[]) then ${sql.raw(String(INQUIRY_RETENTION_YEARS.DISPUTE))}
              else ${sql.raw(String(INQUIRY_RETENTION_YEARS.GENERAL))} end)) at time zone 'UTC' <= ${now}`;
    };
    return this.db.transaction(async (tx) => {
      // 바깥 조건을 다시 본다: 고르는 사이에 보전 표시가 붙은 문의는 지우지 않는다
      const r = await tx.execute(sql`
        delete from inquiry i
         where i.id in (select d.id from inquiry d where ${due('d')} order by d.purge_at, d.id limit ${limit})
           and ${due('i')}
        returning i.id::text as id`);
      const ids = (r.rows as { id: string }[]).map((x) => x.id);
      if (ids.length > 0) await this.recordErased?.(tx, ids, nowMs);
      return ids;
    });
  }
}
