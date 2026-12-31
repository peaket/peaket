// 부정 예매 기록의 보존 끝 파기(docs/data.md §6, FR-044, ADR-0173 결정 7, ADR-0089, ADR-0555, ops 0091).
// - 사건: 닫힌 뒤 3년. 지울 수 있는지는 DB 함수가 정한다(증거 묶음이 남았거나 이의·승인·제한이 끝나지 않으면 남긴다)
// - 예매 제한: 끝나거나 풀렸거나 회원이 탈퇴한 뒤 3년(가장 이른 때부터 센다). 그 사건의 증거 묶음이 아직 남아 있으면 함께 남긴다
// - 회차 기록: 사건에 이어지지 않은 후보 묶음과, 사건이 없는 회차의 계산·고정 기록. 조사 원천과 같은 때(나눠 두면 공연일 + 1년, 아니면 + 30일)
// - 규칙 돌려 보기: 걸린 목록은 시험한 날 + 90일, 수는 2년(ADR-0701)
// 사건·예매 제한과 시험의 수는 릴레이의 정비 역할(ops_maintenance)이, 회차 기록과 걸린 목록은 ops-svc 프로세스(ops_app)가 지운다.
import { type Clock, type Database, type DbTransaction, deleteInBatches, eraseAndRecord, type MaintenanceTask } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { bookingRestrictionLockKey } from '../../domain/ports.js';
import { RULE_TRIAL_LIST_KEEP_MS } from '../../domain/rule-trial.js';

/** 한 트랜잭션에서 지우는 수 500 [가정] */
export const FRAUD_RETENTION_BATCH = 500;
/** 규칙 돌려 보기의 수를 두는 기간 [가정]. 골드 집계와 같다 */
const RULE_TRIAL_KEEP = '2 years';

const idsOf = (r: unknown): string[] => (r as { rows: { id: string }[] }).rows.map((x) => x.id);

export class FraudRetention {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
  ) {}

  purgeCases(limit: number): Promise<number> {
    return this.database.transaction(async (tx) => {
      const refs = idsOf(await tx.execute(sql`select id::text as id from public.peaket_fraud_case_due(${limit}::int) as d(id)`));
      if (refs.length === 0) return 0;
      const purged = await eraseAndRecord(tx, this.clock, { service: 'ops-svc', target: 'fraud-case', basis: 'RETENTION_EXPIRED', refs, erasedAt: this.clock.now() }, 'function');
      // 고른 뒤에 증거 보전이 다시 시작됐을 수 있다. 지우지 않은 것을 지웠다고 적지 않게 되돌리고 다음에 다시 한다
      if (purged !== refs.length) throw new Error(`사건 ${refs.length}건 가운데 ${purged}건만 지울 수 있어 되돌렸다`);
      return purged;
    });
  }

  purgeRestrictions(limit: number): Promise<number> {
    const now = new Date(this.clock.now());
    const due = sql`(least(coalesce(r.ended_at, r.ends_at), r.ends_at, r.account_withdrawn_at) at time zone 'UTC' + interval '3 years') at time zone 'UTC' <= ${now}::timestamptz
      and not exists (select 1 from evidence_bundle b where b.case_id = r.fraud_case_id and b.status <> 'DISPOSED')
      and not exists (select 1 from booking_restriction_dispatch d where d.restriction_id = r.id and d.state <> 'APPLIED')`;
    return this.database.transaction(async (tx) => {
      const accounts = (await tx.execute(sql`select distinct r.account_id::text as id from booking_restriction r where ${due} order by 1 limit ${limit}`)).rows as { id: string }[];
      if (accounts.length === 0) return 0;
      // 제한을 걸고 푸는 트랜잭션과 같은 계정 잠금. 잠근 뒤 조건을 다시 본다
      for (const a of accounts) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${bookingRestrictionLockKey(a.id)}, 0))`);
      const refs = idsOf(await tx.execute(sql`select r.id::text as id from booking_restriction r where r.account_id = any(${sql.param(accounts.map((a) => a.id))}::uuid[]) and ${due} order by r.id`));
      if (refs.length > 0) await eraseAndRecord(tx, this.clock, { service: 'ops-svc', target: 'booking-restriction', basis: 'RETENTION_EXPIRED', refs, erasedAt: this.clock.now() }, 'function');
      return refs.length === 0 ? 0 : accounts.length;
    });
  }

  /** 탈퇴한 계정의 예매 제한 기록에 탈퇴한 때를 적는다. 같은 사건을 다시 받아도 처음 적은 때가 남는다 */
  async markWithdrawn(accountId: string, withdrawnAt: Date): Promise<void> {
    await this.database.db.execute(sql`update booking_restriction set account_withdrawn_at = ${withdrawnAt}::timestamptz where account_id = ${accountId}::uuid and account_withdrawn_at is null`);
  }

  /** 지울 기록이 남은 회차 */
  async eventsWithRecords(): Promise<string[]> {
    return idsOf(
      await this.database.db.execute(sql`
        select k.event_id::text as id from fraud_cluster k where not exists (select 1 from fraud_case c where c.cluster_id = k.id)
        union select r.event_id::text from fraud_cluster_run r where not exists (select 1 from fraud_case c where c.event_id = r.event_id)
        union select s.event_id::text from fraud_snapshot s where not exists (select 1 from fraud_case c where c.event_id = s.event_id)
        union select b.event_id::text from fraud_step_baseline b
        union select t.event_id::text from fraud_rule_trial t where exists (select 1 from fraud_rule_trial_cluster l where l.trial_id = t.id)
        order by 1`),
    );
  }

  /** 90일이 지난 걸린 목록. 사람을 가리키는 줄이라 파기 기록을 남긴다. 시험의 수는 남는다 */
  purgeTrialLists(limit: number): Promise<number> {
    const before = new Date(this.clock.now() - RULE_TRIAL_LIST_KEEP_MS);
    return this.database.transaction(async (tx) => {
      const refs = idsOf(
        await tx.execute(sql`select t.id::text as id from fraud_rule_trial t where t.requested_at <= ${before}::timestamptz and exists (select 1 from fraud_rule_trial_cluster l where l.trial_id = t.id) order by t.id limit ${limit}`),
      );
      if (refs.length > 0) await eraseAndRecord(tx, this.clock, { service: 'ops-svc', target: 'fraud-rule-trial-list', basis: 'RETENTION_EXPIRED', refs, erasedAt: this.clock.now() });
      return refs.length;
    });
  }

  /** 2년이 지난 시험의 수. 사람을 가리키는 값이 없어 파기 기록을 남기지 않는다 */
  async purgeTrials(limit: number): Promise<number> {
    const rows = await this.database.db.execute(sql`
      delete from fraud_rule_trial where id in (
        select id from fraud_rule_trial where requested_at < ${new Date(this.clock.now())}::timestamptz - ${RULE_TRIAL_KEEP}::interval order by requested_at limit ${limit}
      ) returning id::text as id`);
    return idsOf(rows).length;
  }

  purgeEvents(refs: readonly string[]): Promise<number> {
    return this.database.transaction((tx: DbTransaction) => eraseAndRecord(tx, this.clock, { service: 'ops-svc', target: 'fraud-event-record', basis: 'RETENTION_EXPIRED', refs, erasedAt: this.clock.now() }));
  }
}

/** 릴레이 정비 리더의 일. 실패와 26시간 넘은 멈춤은 정비 공통 경보(maintenance_task_failures·maintenance_task_stale)가 알린다 */
export function fraudRetentionTasks(database: Database, clock: Clock): MaintenanceTask[] {
  const store = new FraudRetention(database, clock);
  const task = (name: string, run: (limit: number) => Promise<number>): MaintenanceTask => ({
    name,
    when: 'daily',
    run: (signal) => deleteInBatches(clock, run, { batchSize: FRAUD_RETENTION_BATCH, ignoreWindow: true, ...(signal ? { signal } : {}) }),
  });
  return [task('fraud-case-retention', (n) => store.purgeCases(n)), task('booking-restriction-retention', (n) => store.purgeRestrictions(n)), task('fraud-rule-trial-retention', (n) => store.purgeTrials(n))];
}
