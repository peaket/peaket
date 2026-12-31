// 보존 기한이 지난 홀드 원장(seat_hold) 지우기의 purchase DB 구현(docs/data.md §6 '홀드 원장', FR-044). 서비스 역할로 돈다.
// 회차마다 지운다: 달 파티션 하나에 판매가 끝난 때가 다른 회차가 섞이고, 보전 표시가 걸린 주문의 홀드는 남겨야 해서 파티션째 떼지 못한다.
import { type Clock, type Database, recordErasure, uuidLowerBound } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { ExpiredSeatHolds } from '../../domain/seat-hold-retention.js';

/** 분쟁·수사 보전 표시(retention.order_hold, ADR-0586)가 걸린 주문의 홀드가 아니다 */
const NOT_KEPT = sql`not exists (select 1 from purchase_order o join retention.order_hold h on h.order_id = o.id where o.hold_id = s.hold_id)`;

export class DrizzleSeatHoldRetention implements ExpiredSeatHolds {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
  ) {}

  /** 회차 ID가 만든 때 차례(UUIDv7)라 앞에서부터 회차 하나에 한 번씩만 읽는다 */
  async eventsCreatedBefore(ms: number): Promise<string[]> {
    const before = uuidLowerBound(ms);
    const r = await this.database.db.execute<{ id: string }>(sql`
      with recursive e(id) as (
        (select event_id from seat_hold where event_id < ${before}::uuid order by event_id limit 1)
        union all
        select (select n.event_id from seat_hold n where n.event_id > e.id and n.event_id < ${before}::uuid order by n.event_id limit 1) from e where e.id is not null)
      select id::text as id from e where id is not null`);
    return r.rows.map((x) => x.id);
  }

  /** 파기 기록(ADR-0555)은 회차 ID 하나라 지운 행이 있는 첫 묶음에만 적는다. 되살린 뒤 다시 지울 때는 그 회차의 행을 모두 지운다 */
  deleteBatch(eventId: string, limit: number, first: boolean): Promise<number> {
    return this.database.transaction(async (tx) => {
      const r = await tx.execute(sql`
        delete from seat_hold where (event_id, seat_id, fencing_token) in (
          select s.event_id, s.seat_id, s.fencing_token from seat_hold s where s.event_id = ${eventId}::uuid and ${NOT_KEPT} limit ${limit})`);
      const deleted = r.rowCount ?? 0;
      if (first && deleted > 0) await recordErasure(tx, this.clock, { service: 'purchase-svc', target: 'seat-hold', basis: 'RETENTION_EXPIRED', refs: [eventId], erasedAt: this.clock.now() });
      return deleted;
    });
  }
}
