// 자료 요청 행에 적힌 대상자 값(계정·주문번호·전화·이메일)의 보존 끝 파기(ops 0109, ADR-0579, FR-034).
// - 요청 행은 남기고 subjects만 빈 목록으로 바꾼다. 기한·보류는 요청 파일(request-file-purge.ts)과 같다. 처리 중인 요청은 건드리지 않는다.
// - 파기 역할은 subjects를 읽지 못한다. 체인과 파기 기록에도 요청 ID와 시각만 남는다.
import { sql } from 'drizzle-orm';
import { type Clock, type Database, type DbTransaction, recordErasure, systemClock } from '@peaket/platform';
import { appendAuditIn } from '../../../audit/index.js';
import { recordPurgeFailure } from './purge-failure.js';

export const REQUEST_SUBJECT_PURGE_RECORD_TYPE = 'REQUEST_SUBJECT_ERASED';
const BATCH = 500;
const MAX_BATCHES = 100;

export interface RequestSubjectPurgeOptions {
  /** 트랜잭션마다 SET LOCAL ROLE ops_audit_purge(운영 CronJob) */
  readonly setRole?: boolean;
  readonly batchSize?: number;
  readonly clock?: Clock;
}

const due = (now: Date) => sql`
  select r.id, coalesce(l.retain_until, r.retain_until) as retain_until
  from data_request r
  left join provision_ledger l on l.request_id = r.id
  where r.status in ('SUBMITTED', 'REFUSED') and r.subjects_erased_at is null
    and r.delete_hold_ref is null and l.delete_hold_ref is null
    and coalesce(l.retain_until, r.retain_until) < ${now}::timestamptz`;

export class RequestSubjectPurger {
  constructor(
    private readonly database: Database,
    private readonly o: RequestSubjectPurgeOptions = {},
  ) {}

  async #asPurger(tx: DbTransaction): Promise<void> {
    if (this.o.setRole) await tx.execute(sql`set local role ops_audit_purge`);
  }

  async candidates(nowMs: number): Promise<number> {
    return this.database.transaction(async (tx) => {
      await this.#asPurger(tx);
      const [r] = (await tx.execute(sql`select count(*)::int as n from (${due(new Date(nowMs))}) as x`)).rows as { n: number | string }[];
      return Number(r?.n ?? 0);
    });
  }

  /** 배치 하나. 보류 조건을 바깥 UPDATE에도 적는다: 고른 뒤에 요청에 보류가 걸리면 남긴다 */
  async purgeBatch(nowMs: number, batchId: string): Promise<number> {
    const now = new Date(nowMs);
    return this.database.transaction(async (tx) => {
      await this.#asPurger(tx);
      const rows = (
        await tx.execute(sql`
          update data_request r set subjects = '[]'::jsonb, subjects_erased_at = ${now}::timestamptz
          from (${due(now)} order by 2, 1 limit ${this.o.batchSize ?? BATCH}) as x
          where r.id = x.id and r.subjects_erased_at is null and r.delete_hold_ref is null
          returning r.id::text as id, x.retain_until`)
      ).rows as unknown as { id: string; retain_until: Date | string }[];
      if (rows.length === 0) return 0;
      const ids = rows.map((r) => r.id).sort();
      const held = await tx.execute(sql`select 1 from provision_ledger where request_id = any(${sql.param(ids)}::uuid[]) and delete_hold_ref is not null limit 1`);
      if (held.rows.length > 0) throw new Error('지우는 사이에 보류가 걸렸다');
      for (const r of [...rows].sort((a, b) => (a.id < b.id ? -1 : 1)))
        await appendAuditIn(tx, { recordType: REQUEST_SUBJECT_PURGE_RECORD_TYPE, recordId: r.id, payload: { purgeBatchId: batchId, purgedAt: now.toISOString(), retainUntil: new Date(r.retain_until).toISOString() }, nowMs });
      await recordErasure(tx, this.o.clock ?? systemClock, { service: 'ops-svc', target: 'request-subject', basis: 'RETENTION_EXPIRED', refs: ids, erasedAt: nowMs }, 'function');
      return rows.length;
    });
  }

  /** 드라이런이면 대상 수만 센다. 실패하면 실행 기록에 FAILURE를 남기고 던진다 */
  async run(o: { readonly nowMs: number; readonly runId: string; readonly batchId: string; readonly dryRun: boolean }): Promise<{ candidates: number; purged: number }> {
    let candidates = 0;
    let purged = 0;
    try {
      candidates = await this.candidates(o.nowMs);
      for (let i = 0; !o.dryRun && i < MAX_BATCHES; i++) {
        const n = await this.purgeBatch(o.nowMs, o.batchId);
        purged += n;
        if (n === 0) break;
      }
      return { candidates, purged };
    } catch (err) {
      await recordPurgeFailure(this.database, (tx) => this.#asPurger(tx), { ...o, candidates, purged });
      throw err;
    }
  }
}
