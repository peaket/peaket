// 운영 명령(ops_command·command_event)과 CS 건(cs_case)을 회차마다 읽는다(ADR-0703, ADR-0726).
// CS 건은 회차를 아는 것만 읽는다: 보낸 쪽이 회차를 실은 건과, 팬이 낸 사본에서 회차를 아는 추가 검증 이의다.
import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { CaseRecordRow, CommandRecordRow, OpsRecordSource } from '../domain/ops-record.js';

const isoOf = (v: Date | string): string => new Date(v).toISOString();
const isoOrNull = (v: Date | string | null): string | null => (v === null ? null : isoOf(v));

export class DrizzleOpsRecordSource implements OpsRecordSource {
  constructor(private readonly database: Database) {}

  async changedEvents(sinceMs: number): Promise<readonly string[]> {
    const since = new Date(sinceMs);
    const rows = await this.#rows<{ event_id: string }>(sql`
      select event_id::text as event_id from ops_command where event_id is not null and created_at >= ${since}::timestamptz
      union
      select lower(e.id) from ops_command c, jsonb_array_elements_text(case when jsonb_typeof(c.params -> 'eventIds') = 'array' then c.params -> 'eventIds' else '[]'::jsonb end) as e(id) where c.created_at >= ${since}::timestamptz
      union
      select event_id::text from verification_case where event_id is not null and updated_at >= ${since}::timestamptz
      union
      select event_id::text from cs_case where event_id is not null and updated_at >= ${since}::timestamptz
      order by event_id`);
    return rows.map((r) => r.event_id);
  }

  /** 회차를 여럿 고른 명령은 event_id에 첫 회차만 있어 params.eventIds도 본다 */
  async commands(eventId: string): Promise<readonly CommandRecordRow[]> {
    const rows = await this.#rows<{ command_id: string; seq: number; kind: string; type: string; actor_role: string; at: Date | string; state: string }>(sql`
      select c.id::text as command_id, e.seq, c.type as kind, e.type, e.actor_role, e.created_at as at, c.state
      from ops_command c join command_event e on e.command_id = c.id
      where c.event_id = ${eventId}::uuid or strpos(lower(c.params ->> 'eventIds'), ${eventId}) > 0
      order by c.created_at, c.id, e.seq`);
    return rows.map((r) => ({ command_id: r.command_id, seq: Number(r.seq), command_kind: r.kind, type: r.type, actor_role: r.actor_role, event_id: eventId, reason_code: '', occurred_at: isoOf(r.at), result: r.state, dry_run: 0 }));
  }

  async cases(eventId: string): Promise<readonly CaseRecordRow[]> {
    const rows = await this.#rows<{ case_id: string; kind: string; status: string; category: string; opened_at: Date | string; due_at: Date | string | null; closed_at: Date | string | null; outcome: string | null }>(sql`
      select c.id::text as case_id, c.kind, c.status, c.category, c.created_at as opened_at, c.result_due_at as due_at, c.resolved_at as closed_at, v.appeal_result as outcome
      from cs_case c left join verification_case v on v.case_id = c.id
      where c.event_id = ${eventId}::uuid or v.event_id = ${eventId}::uuid
      order by c.created_at, c.id`);
    return rows.map((r) => ({ case_id: r.case_id, kind: r.kind, status: r.status, event_id: eventId, reason_code: r.category, opened_at: isoOf(r.opened_at), due_at: isoOrNull(r.due_at), closed_at: isoOrNull(r.closed_at), outcome: r.outcome ?? '' }));
  }

  async #rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
    return (await this.database.db.execute(query)).rows as unknown as T[];
  }
}
