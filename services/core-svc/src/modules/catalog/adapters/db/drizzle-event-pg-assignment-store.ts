// 회차 결제사 지정 정본(event.pg_primary·pg_fallback)의 Drizzle 쓰기(F-07-4, ADR-0349 결정 5).
// core_ops 연결을 쓴다(0049가 event의 두 칸 UPDATE를 core_ops에 열었다). 회차가 없으면 undefined(404)이고,
// CHECK 제약(허용 결제사·기본≠대체)이 마지막 그물이다.
import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { EventPgAssignmentApplied, EventPgAssignmentStore, EventPgAssignmentWrite } from '../../domain/event-pg-assignment.js';

interface Row {
  production_id: string;
  pg_primary: 'TOSS' | 'PORTONE';
  pg_fallback: 'TOSS' | 'PORTONE' | null;
}

export class DrizzleEventPgAssignmentStore implements EventPgAssignmentStore {
  constructor(private readonly database: Pick<Database, 'db'>) {}

  async assign(write: EventPgAssignmentWrite, _now: Date): Promise<EventPgAssignmentApplied | undefined> {
    const r = await this.database.db.execute(sql`
      update event
         set pg_primary = ${write.primary},
             pg_fallback = ${write.fallback ?? null}
       where id = ${write.eventId}::uuid
       returning production_id::text as production_id, pg_primary, pg_fallback`);
    const row = r.rows[0] as unknown as Row | undefined;
    if (!row) return undefined;
    return { productionId: row.production_id, primary: row.pg_primary, fallback: row.pg_fallback };
  }
}
