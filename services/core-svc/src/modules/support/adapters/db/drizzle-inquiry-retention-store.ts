// 보관 기간이 지난 문의 지우기(정비 역할 core_maintenance의 연결, ADR-0551, 정비 일 inquiry-retention).
// 정비 역할은 지울지 판단하는 칸만 읽는다(0110). 그래서 본문·제목·계정은 읽지 않고, 기록은 외래 키(on delete cascade)가 함께 지운다.
import { type Database, type DbTransaction, recordErasure, systemClock } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { DISPUTE_INQUIRY_CATEGORIES, INQUIRY_RETENTION_YEARS } from '../../domain/inquiry.js';
import type { InquiryRetentionStore } from '../../domain/ports.js';

/** 지운 문의의 파기 기록을 같은 트랜잭션에 적는다(FR-044, ADR-0555). 실패하면 지우기도 되돌린다 */
export type RecordInquiryErasure = (tx: DbTransaction, inquiryIds: readonly string[], erasedAtMs: number) => Promise<void>;
const recordInquiryErasure: RecordInquiryErasure = (tx, refs, erasedAt) => recordErasure(tx, systemClock, { service: 'core-svc', target: 'inquiry', basis: 'RETENTION_EXPIRED', refs, erasedAt }, 'function');

export class DrizzleInquiryRetentionStore implements InquiryRetentionStore {
  constructor(
    private readonly db: Database,
    private readonly recordErased: RecordInquiryErasure = recordInquiryErasure,
  ) {}

  async purgeExpired(nowMs: number, limit: number): Promise<readonly string[]> {
    if (!Number.isSafeInteger(limit) || limit < 1) return [];
    const now = sql`${new Date(nowMs)}::timestamptz`;
    // domain inquiryPurgeable과 같은 규칙. purge_at만 믿지 않고 닫힌 시각에서 법정 햇수를 다시 센다
    const years = sql`case when order_ref is not null then ${INQUIRY_RETENTION_YEARS.CONTRACT}::int
      when category = any(${sql.param([...DISPUTE_INQUIRY_CATEGORIES])}::text[]) then ${INQUIRY_RETENTION_YEARS.DISPUTE}::int
      else ${INQUIRY_RETENTION_YEARS.GENERAL}::int end`;
    const due = sql`status = 'CLOSED' and retention_hold is null and purge_at <= ${now}
      and (closed_at at time zone 'UTC' + make_interval(years => ${years})) at time zone 'UTC' <= ${now}`;
    return this.db.transaction(async (tx) => {
      // 바깥 조건을 다시 본다: 고르는 사이에 보전 표시가 붙은 문의는 지우지 않는다
      const r = await tx.execute(sql`
        delete from inquiry
         where id in (select id from inquiry where ${due} order by purge_at, id limit ${limit})
           and ${due}
        returning id::text as id`);
      const ids = (r.rows as { id: string }[]).map((x) => x.id);
      if (ids.length > 0) await this.recordErased(tx, ids, nowMs);
      return ids;
    });
  }
}
