// 회차의 입장 기록(scan_event·scanner_change) 보전 표시 entry_record_hold(ADR-0586·0588). 지우는 함수(0041)가 이 표시를 본다.
// 기록이 아직 없는 회차에도 걸린다: 공연 전에 온 수사 요청이면 앞으로 생길 기록을 남겨야 한다.
import { type Clock, type Database, type DbTransaction, type RetentionHoldReason, type RetentionHolds, type RetentionTarget, type RetentionTargetState } from '@peaket/platform';
import { sql } from 'drizzle-orm';

export const RETENTION_TARGET_KINDS = ['ENTRY_RECORD'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_FOUND: RetentionTarget = { state: 'NOT_FOUND', targetId: null, hold: null };

/** 표시를 거는 일과 회차의 행을 지우는 정비(scan-partitions.ts)가 서로 기다린다. 트랜잭션이 끝나면 풀린다 */
export const lockEntryRecordHolds = (tx: Pick<DbTransaction, 'execute'>) => tx.execute(sql`select pg_advisory_xact_lock(hashtext('entry-record-hold'))`);

export class DrizzleEntryRecordHolds implements RetentionHolds<'ENTRY_RECORD'> {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
  ) {}

  find(_kind: 'ENTRY_RECORD', ref: string): Promise<RetentionTarget> {
    return UUID.test(ref) ? this.#read(this.database.db as unknown as DbTransaction, ref) : Promise.resolve(NOT_FOUND);
  }

  set(_kind: 'ENTRY_RECORD', eventId: string, hold: RetentionHoldReason | null): Promise<RetentionTarget> {
    return this.database.transaction(async (tx) => {
      await lockEntryRecordHolds(tx);
      // 파티션을 통째로 떼는 함수와 부딪치는 가장 약한 잠금이다. 스캔 저장과 읽기는 막지 않는다. 떼는 일이 먼저면 끝난 뒤에 본다
      await tx.execute(sql`lock table scan_event, scanner_change in row exclusive mode`);
      const now = await this.#read(tx, eventId);
      if (hold === null) await tx.execute(sql`delete from entry_record_hold where event_id = ${eventId}::uuid`);
      else {
        if (now.state === 'NOT_FOUND' || now.state === 'ERASED') return now;
        await tx.execute(sql`
          insert into entry_record_hold (event_id, reason, held_at) values (${eventId}::uuid, ${hold}, ${new Date(this.clock.now()).toISOString()}::timestamptz)
          on conflict (event_id) do update set reason = excluded.reason`);
      }
      return { ...now, hold };
    });
  }

  /** 스캔 기록이 없고 마감(없으면 공연 시작)부터 5년이 지났으면 지운 회차다. 5년은 0041의 함수와 같다 */
  async #read(tx: Pick<DbTransaction, 'execute'>, eventId: string): Promise<RetentionTarget> {
    const { rows } = (await tx.execute(sql`
      select case
          when exists (select 1 from scan_event s where s.event_id = e.id) then 'PRESENT'
          when coalesce(c.closed_at, t.starts_at) is null then 'NOT_FOUND'
          when coalesce(c.closed_at, t.starts_at) at time zone 'Asia/Seoul' + interval '5 years' <= ${new Date(this.clock.now()).toISOString()}::timestamptz at time zone 'Asia/Seoul' then 'ERASED'
          else 'PRESENT' end as state,
        (select h.reason from entry_record_hold h where h.event_id = e.id) as hold
      from (select ${eventId}::uuid as id) e
      left join entry_close c on c.event_id = e.id
      left join ticket_event_start t on t.event_id = e.id`)) as unknown as { rows: { state: RetentionTargetState; hold: RetentionHoldReason | null }[] };
    const row = rows[0]!;
    return row.state === 'NOT_FOUND' ? NOT_FOUND : { state: row.state, targetId: eventId, hold: row.hold };
  }
}
