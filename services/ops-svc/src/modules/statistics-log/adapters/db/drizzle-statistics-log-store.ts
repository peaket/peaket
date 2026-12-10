// PostgreSQL 통계작성 가명정보 처리 기록 저장소(OPS-210, ops DB, 마이그레이션 0052).
// 같은 eventKey는 pseudonymization_log_intake가 한 번만 받는다. 접수와 기록 쓰기는 한 트랜잭션이다.
import { randomUUID } from 'node:crypto';
import { Inject } from '@nestjs/common';
import { DATABASE, type Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { StatisticsLogRow } from '../../domain/statistics-log.js';
import type { StatisticsLogStore } from '../../domain/ports.js';

export class DrizzleStatisticsLogStore implements StatisticsLogStore {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async accept(eventKey: string, row: StatisticsLogRow): Promise<{ duplicate: boolean }> {
    return this.database.transaction(async (tx) => {
      const id = randomUUID();
      const claimed = await tx.execute(sql`
        insert into pseudonymization_log_intake (event_key, log_id, received_at)
        values (${eventKey}, ${id}::uuid, ${new Date(row.processedFromMs)}::timestamptz)
        on conflict (event_key) do nothing
        returning 1 as claimed`);
      if (claimed.rows.length === 0) return { duplicate: true };
      await tx.execute(sql`
        insert into pseudonymization_log
          (id, event_id, purpose, items, key_version, usage, processed_from, destroy_due_at)
        values
          (${id}::uuid, ${row.eventId}::uuid, ${row.purpose}, ${row.items}, ${row.keyVersion},
           ${JSON.stringify(row.usage)}::jsonb, ${new Date(row.processedFromMs)}::timestamptz,
           ${new Date(row.destroyDueAtMs)}::timestamptz)`);
      return { duplicate: false };
    });
  }
}
