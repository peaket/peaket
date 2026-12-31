// 계정 ID가 든 기록 셋의 보존 기한 정비(docs/data.md §6, FR-044). 서비스 역할(identity_app)로 돈다: 정비 역할에는 계정·세션 표를 열지 않는다.
// - 끝난 로그인 세션: 끝난 때부터 90일 [가정]. 끝내지 않고 만료된 세션은 유휴·절대 만료 가운데 이른 때를 끝난 때로 본다.
// - 현장 스태프 배정(그 배정의 스캐너 세션까지): 회차가 끝난 뒤 1년. 회차 시각은 다른 DB에 있어 배정의 유효 끝(valid_until)으로 센다 [가정].
// - 부스 본인확인 대조: 회차가 끝난 뒤 1년 [가정]. 대조는 공연 당일 현장에서만 하므로 대조한 때에 하루를 더해 센다 [가정].
// 이의 제기·소명이 열려 있는 계정(account_hold OPEN)의 기록은 닫힐 때까지 셋 다 남긴다.
import { type Clock, type Database, type DbTransaction, deleteInBatches, eraseAndRecord, type MaintenanceTask, uuidLowerBound } from '@peaket/platform';
import { type SQL, sql } from 'drizzle-orm';

const DAY_MS = 24 * 60 * 60_000;
/** 한 트랜잭션에 지우는 행 수. 파기 기록 하나에 싣는 ID 수와 같다 */
const BATCH = 1_000;
const SESSION_KEEP_MS = 90 * DAY_MS;

const noOpenHold = (accountId: SQL): SQL => sql`not exists (select 1 from account_hold h where h.account_id = ${accountId} and h.state = 'OPEN')`;
const idsOf = async (tx: DbTransaction, query: SQL): Promise<string[]> => ((await tx.execute(query)).rows as { id: string }[]).map((r) => r.id);
const at = (ms: number): SQL => sql`${new Date(ms).toISOString()}::timestamptz`;

/**
 * 세션 ID는 만든 때가 앞에 든 UUIDv7이라 기본 키를 90일 앞까지만 훑는다. 세션은 수가 많고 시각만으로 다시 지울 수 있어
 * 파기 기록은 남기지 않는다(tools/ci/erasure-coverage.json)
 */
const purgeSessions = (database: Database, clock: Clock, limit: number): Promise<number> =>
  database.transaction(async (tx) => {
    const before = clock.now() - SESSION_KEEP_MS;
    const ids = await idsOf(
      tx,
      sql`select s.id::text as id from session s
          where s.id < ${uuidLowerBound(before)}::uuid and least(s.terminated_at, s.idle_expires_at, s.absolute_expires_at) <= ${at(before)} and ${noOpenHold(sql`s.account_id`)}
          order by s.id limit ${limit} for update of s skip locked`,
    );
    if (ids.length === 0) return 0;
    for (const child of [sql`refresh_token_hash`, sql`session_create_key`]) await tx.execute(sql`delete from ${child} where session_id = any(${sql.param(ids)}::uuid[])`);
    await tx.execute(sql`delete from session where id = any(${sql.param(ids)}::uuid[])`);
    return ids.length;
  });

const purgeStaffAssignments = (database: Database, clock: Clock, limit: number): Promise<number> =>
  database.transaction(async (tx) => {
    const ids = await idsOf(
      tx,
      sql`select a.id::text as id from staff_assignment a
          where a.status in ('REVOKED', 'ENDED', 'EXPIRED') and a.valid_until + interval '1 year' <= ${at(clock.now())} and ${noOpenHold(sql`a.account_id`)}
          order by a.id limit ${limit} for update of a skip locked`,
    );
    if (ids.length > 0) await eraseAndRecord(tx, clock, { service: 'identity-svc', target: 'staff-assignment', basis: 'RETENTION_EXPIRED', refs: ids, erasedAt: clock.now() });
    return ids.length;
  });

const purgeBoothReverifications = (database: Database, clock: Clock, limit: number): Promise<number> =>
  database.transaction(async (tx) => {
    const ids = await idsOf(
      tx,
      sql`select b.id::text as id from booth_reverification b
          where b.created_at + interval '1 year 1 day' <= ${at(clock.now())} and ${noOpenHold(sql`b.account_id`)}
          order by b.id limit ${limit}`,
    );
    if (ids.length > 0) await eraseAndRecord(tx, clock, { service: 'identity-svc', target: 'booth-reverification', basis: 'RETENTION_EXPIRED', refs: ids, erasedAt: clock.now() });
    return ids.length;
  });

export function accountRecordRetentionTasks(database: Database, clock: Clock): MaintenanceTask[] {
  const daily = (name: string, purge: typeof purgeSessions): MaintenanceTask => ({
    name,
    when: 'daily',
    run: (signal) => deleteInBatches(clock, (limit) => purge(database, clock, limit), { batchSize: BATCH, ignoreWindow: true, ...(signal ? { signal } : {}) }),
  });
  return [daily('session-ended-purge', purgeSessions), daily('staff-assignment-purge', purgeStaffAssignments), daily('booth-reverification-purge', purgeBoothReverifications)];
}
