// 자료 요청에 딸린 파일의 보존 끝 파기(ops 0107·0109, ADR-0579, FR-034). 기한은 제공 대장과 같다(통신사실확인자료 7년, 통신이용자정보 1년).
// - 두 종류를 지운다: 기관에 낸 제출 파일(SUBMISSION_FILES)과, 기관이 보낸 요청서·허가서 원본(AGENCY_ORIGINALS).
// - 기한은 대장의 retain_until이고, 대장이 없으면(제공하지 않음) 요청의 retain_until(접수한 날부터 센다)이다. 신고 자료(REPORT)는 기한이 없어 지우지 않는다.
//   대장·요청·파일 가운데 하나라도 delete_hold_ref가 있으면 남긴다.
// - 한 트랜잭션에서 문서 행을 지우고, 감사 체인과 파기 기록(audit.data-erased)을 적고, 마지막에 저장소의 파일을 지운 뒤 커밋한다.
//   파일을 지우지 못하면 행도 되돌아와 다음 실행이 다시 한다. 파일을 지운 뒤 커밋이 실패해도 행이 남아 다음 실행이 다시 지운다(없는 파일 지우기는 성공이다).
// - 체인에는 파일의 해시와 시각만 남긴다. 파일 이름·기관은 옮기지 않는다.
import { sql } from 'drizzle-orm';
import { type Clock, type Database, type DbTransaction, recordErasure, systemClock } from '@peaket/platform';
import { appendAuditIn } from '../../../audit/index.js';
import type { ComplianceDocumentKind } from '../../domain/compliance-document.js';
import type { ComplianceDocumentDisposer } from '../../domain/ports.js';
import { recordPurgeFailure } from './purge-failure.js';

export const SUBMISSION_FILE_PURGE_RECORD_TYPE = 'SUBMISSION_FILE_PURGED';
export const AGENCY_ORIGINAL_PURGE_RECORD_TYPE = 'AGENCY_ORIGINAL_PURGED';

export interface RequestFileKind {
  readonly kinds: readonly ComplianceDocumentKind[];
  /** 감사 체인의 기록 종류 */
  readonly recordType: string;
  /** 파기 기록(audit.data-erased)의 대상 이름 */
  readonly target: string;
  readonly recordErased: (tx: DbTransaction, clock: Clock, refs: readonly string[], erasedAt: number) => Promise<unknown>;
  /** 처리 중인 요청의 파일은 남긴다: 요청서가 있어야 처리를 마칠 수 있다 */
  readonly finishedOnly: boolean;
}
/** 기관에 낸 제출 파일 */
export const SUBMISSION_FILES: RequestFileKind = {
  kinds: ['SUBMISSION_FILE'],
  recordType: SUBMISSION_FILE_PURGE_RECORD_TYPE,
  target: 'submission-file',
  recordErased: (tx, clock, refs, erasedAt) => recordErasure(tx, clock, { service: 'ops-svc', target: 'submission-file', basis: 'RETENTION_EXPIRED', refs, erasedAt }, 'function'),
  finishedOnly: false,
};
/** 기관이 보낸 요청서와 법원 허가서 원본 */
export const AGENCY_ORIGINALS: RequestFileKind = {
  kinds: ['OFFICIAL_LETTER', 'COURT_WARRANT'],
  recordType: AGENCY_ORIGINAL_PURGE_RECORD_TYPE,
  target: 'agency-original',
  recordErased: (tx, clock, refs, erasedAt) => recordErasure(tx, clock, { service: 'ops-svc', target: 'agency-original', basis: 'RETENTION_EXPIRED', refs, erasedAt }, 'function'),
  finishedOnly: true,
};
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

export interface RequestFilePurgeOptions {
  /** 트랜잭션마다 SET LOCAL ROLE ops_audit_purge(운영 CronJob) */
  readonly setRole?: boolean;
  readonly batchSize?: number;
  readonly clock?: Clock;
}

const iso = (v: Date | string): string => new Date(v).toISOString();
/** 기한이 지났고 보류가 없는 파일 */
const due = (now: Date, k: RequestFileKind) => sql`
  select d.id, d.owner_id as request_id, coalesce(l.retain_until, r.retain_until) as retain_until
  from compliance_document d
  join data_request r on r.id = d.owner_id
  left join provision_ledger l on l.request_id = d.owner_id
  where d.owner_kind = 'DATA_REQUEST' and d.kind = any(${sql.param([...k.kinds])}::text[])
    and (r.status in ('SUBMITTED', 'REFUSED') or not ${k.finishedOnly})
    and d.delete_hold_ref is null and l.delete_hold_ref is null and r.delete_hold_ref is null
    and coalesce(l.retain_until, r.retain_until) < ${now}::timestamptz`;

export class RequestFilePurger {
  constructor(
    private readonly database: Database,
    private readonly blobs: ComplianceDocumentDisposer,
    private readonly files: RequestFileKind,
    private readonly o: RequestFilePurgeOptions = {},
  ) {}

  async #asPurger(tx: DbTransaction): Promise<void> {
    if (this.o.setRole) await tx.execute(sql`set local role ops_audit_purge`);
  }

  async candidates(nowMs: number): Promise<number> {
    return this.database.transaction(async (tx) => {
      await this.#asPurger(tx);
      const [r] = (await tx.execute(sql`select count(*)::int as n from (${due(new Date(nowMs), this.files)}) as x`)).rows as { n: number | string }[];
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
          using (${due(now, this.files)} order by 3, 1 limit ${this.o.batchSize ?? BATCH}) as x
          where d.id = x.id and d.delete_hold_ref is null
          returning d.id::text as id, x.request_id::text as request_id, d.object_key, encode(d.sha256, 'hex') as sha256, x.retain_until`)
      ).rows as unknown as PurgedRow[];
      if (rows.length === 0) return 0;
      const sorted = [...rows].sort((a, b) => (iso(a.retain_until) + a.id < iso(b.retain_until) + b.id ? -1 : 1));
      // 파일은 되살릴 수 없다. 고르는 사이에 대장이나 요청에 보류가 걸렸으면 모두 되돌리고 다음 실행이 보류를 뺀 채 다시 고른다
      const requestIds = sql.join(sorted.map((r) => sql`${r.request_id}::uuid`), sql`, `);
      const held = await tx.execute(sql`
        select 1 from data_request r left join provision_ledger l on l.request_id = r.id
        where r.id in (${requestIds}) and (l.delete_hold_ref is not null or r.delete_hold_ref is not null) limit 1`);
      if (held.rows.length > 0) throw new Error('지우는 사이에 보류가 걸렸다');
      for (const r of sorted)
        await appendAuditIn(tx, {
          recordType: this.files.recordType,
          recordId: r.id,
          payload: { requestId: r.request_id, fileSha256: r.sha256, purgeBatchId: batchId, purgedAt: now.toISOString(), retainUntil: iso(r.retain_until) },
          nowMs,
        });
      await this.files.recordErased(tx, this.o.clock ?? systemClock, sorted.map((r) => r.id), nowMs);
      for (const r of sorted) await this.blobs.dispose(r.object_key);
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
