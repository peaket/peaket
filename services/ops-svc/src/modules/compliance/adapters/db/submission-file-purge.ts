// 기관에 낸 제출 파일의 보존 끝 파기(ops 0107, ADR-0579, FR-034). 기한은 제공 대장과 같다(통신사실확인자료 7년, 통신이용자정보 1년).
// - 대상: 종류가 SUBMISSION_FILE이고 대장의 retain_until(대장이 없으면 요청의 retain_until) < 지금인 문서. 신고 자료(REPORT)는 기한이 없어 지우지 않는다.
//   대장이나 문서에 delete_hold_ref가 있으면 남긴다.
// - 한 트랜잭션에서 문서 행을 지우고, 감사 체인(SUBMISSION_FILE_PURGED)과 파기 기록(audit.data-erased)을 적고, 마지막에 저장소의 파일을 지운 뒤 커밋한다.
//   파일을 지우지 못하면 행도 되돌아와 다음 실행이 다시 한다. 파일을 지운 뒤 커밋이 실패해도 행이 남아 다음 실행이 다시 지운다(없는 파일 지우기는 성공이다).
// - 체인에는 파일의 해시와 시각만 남긴다. 파일 이름·받은 기관은 옮기지 않는다.
import { sql } from 'drizzle-orm';
import { type Clock, type Database, type DbTransaction, recordErasure, systemClock } from '@peaket/platform';
import { appendAuditIn } from '../../../audit/index.js';
import type { ComplianceDocumentDisposer } from '../../domain/ports.js';
import { recordPurgeFailure } from './purge-failure.js';

export const SUBMISSION_FILE_PURGE_RECORD_TYPE = 'SUBMISSION_FILE_PURGED';
/** 배치마다 저장소를 부르므로 대장보다 작게 잡는다 [가정] */
const BATCH = 50;
const MAX_BATCHES = 200;

interface PurgedRow {
  readonly id: string;
  readonly request_id: string;
  readonly object_key: string;
  readonly sha256: string;
  readonly retain_until: Date | string;
}

export interface SubmissionFilePurgeOptions {
  /** 트랜잭션마다 SET LOCAL ROLE ops_audit_purge(운영 CronJob) */
  readonly setRole?: boolean;
  readonly batchSize?: number;
  readonly clock?: Clock;
}

const iso = (v: Date | string): string => new Date(v).toISOString();
/** 기한이 지났고 보류가 없는 제출 파일 */
const due = (now: Date) => sql`
  select d.id, d.owner_id as request_id, coalesce(l.retain_until, r.retain_until) as retain_until
  from compliance_document d
  join data_request r on r.id = d.owner_id
  left join provision_ledger l on l.request_id = d.owner_id
  where d.owner_kind = 'DATA_REQUEST' and d.kind = 'SUBMISSION_FILE'
    and d.delete_hold_ref is null and l.delete_hold_ref is null
    and coalesce(l.retain_until, r.retain_until) < ${now}::timestamptz`;

export class SubmissionFilePurger {
  constructor(
    private readonly database: Database,
    private readonly files: ComplianceDocumentDisposer,
    private readonly o: SubmissionFilePurgeOptions = {},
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

  async purgeBatch(nowMs: number, batchId: string): Promise<number> {
    const now = new Date(nowMs);
    return this.database.transaction(async (tx) => {
      await this.#asPurger(tx);
      const rows = (
        await tx.execute(sql`
          delete from compliance_document d
          using (${due(now)} order by 3, 1 limit ${this.o.batchSize ?? BATCH}) as x
          where d.id = x.id and d.delete_hold_ref is null
          returning d.id::text as id, x.request_id::text as request_id, d.object_key, encode(d.sha256, 'hex') as sha256, x.retain_until`)
      ).rows as unknown as PurgedRow[];
      if (rows.length === 0) return 0;
      const sorted = [...rows].sort((a, b) => (iso(a.retain_until) + a.id < iso(b.retain_until) + b.id ? -1 : 1));
      // 파일은 되살릴 수 없다. 고르는 사이에 대장에 보류가 걸렸으면 모두 되돌리고 다음 실행이 보류를 뺀 채 다시 고른다
      const requestIds = sql.join(sorted.map((r) => sql`${r.request_id}::uuid`), sql`, `);
      const held = await tx.execute(sql`select 1 from provision_ledger where request_id in (${requestIds}) and delete_hold_ref is not null limit 1`);
      if (held.rows.length > 0) throw new Error('지우는 사이에 보류가 걸렸다');
      for (const r of sorted)
        await appendAuditIn(tx, {
          recordType: SUBMISSION_FILE_PURGE_RECORD_TYPE,
          recordId: r.id,
          payload: { requestId: r.request_id, fileSha256: r.sha256, purgeBatchId: batchId, purgedAt: now.toISOString(), retainUntil: iso(r.retain_until) },
          nowMs,
        });
      await recordErasure(tx, this.o.clock ?? systemClock, { service: 'ops-svc', target: 'submission-file', basis: 'RETENTION_EXPIRED', refs: sorted.map((r) => r.id), erasedAt: nowMs }, 'function');
      for (const r of sorted) await this.files.dispose(r.object_key);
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
