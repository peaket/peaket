// 자료 요청과 게시물 통보에 딸린 파일의 보존 끝 파기(ops 0107·0109·0120, ADR-0579, FR-034).
// - 두 종류를 지운다: 기관에 내려고 만든 파일(SUBMISSION_FILES: 제출 파일과 게시물 조치 결과서)과, 기관이 보낸 원본(AGENCY_ORIGINALS).
// - 자료 요청의 기한은 대장의 retain_until(통신사실확인자료 7년, 통신이용자정보 1년)이고, 대장이 없으면 요청의 retain_until이다.
//   신고기관 공문 요청(REPORT)의 원본과 제출 파일은 처리한 뒤, 통보의 공문 원본과 조치 결과서는 가린 조치를 철회한 뒤 3년이다.
// - 보전 표시(retention_hold, ADR-0586)가 있으면 남긴다.
// - 한 트랜잭션에서 문서 행을 지우고, 감사 체인과 파기 기록(audit.data-erased)을 적고, 마지막에 저장소의 파일을 지운 뒤 커밋한다.
//   파일을 지우지 못하면 행도 되돌아와 다음 실행이 다시 한다. 파일을 지운 뒤 커밋이 실패해도 행이 남아 다음 실행이 다시 지운다(없는 파일 지우기는 성공이다).
// - 체인에는 파일의 해시와 시각만 남긴다. 파일 이름·기관은 옮기지 않는다.
import { type SQL, sql } from 'drizzle-orm';
import { type Clock, type Database, type DbTransaction, recordErasure } from '@peaket/platform';
import { appendAuditIn } from '../../../audit/index.js';
import { openHoldOn } from '../../../retention-holds/index.js';
import type { ComplianceDocumentDisposer } from '../../domain/ports.js';
import { requestDeadline, noticeDeadline } from './agency-record-deadline.js';
import { assertNotHeld, iso, type LegalRecordPurgeOptions, LegalRecordPurger } from './legal-record-purger.js';

export const SUBMISSION_FILE_PURGE_RECORD_TYPE = 'SUBMISSION_FILE_PURGED';
export const AGENCY_ORIGINAL_PURGE_RECORD_TYPE = 'AGENCY_ORIGINAL_PURGED';

export interface RequestFileKind {
  /** 감사 체인의 기록 종류 */
  readonly recordType: string;
  /** 파기 기록(audit.data-erased)의 대상 이름 */
  readonly target: string;
  readonly recordErased: (tx: DbTransaction, clock: Clock, refs: readonly string[], erasedAt: number) => Promise<unknown>;
  /** 기한이 지났고 보전 표시가 없는 파일을 고르는 문장(파일 ID, 주인 ID, 보존 끝, 주인 종류) */
  readonly due: (now: Date) => SQL;
}
/** 게시물 통보에 딸린 파일. 가린 조치가 아직 효력이 있으면(TAKEN_DOWN) 고르지 않는다 */
const noticeFiles = (kinds: SQL, now: Date): SQL => sql`
    select d.id, d.owner_id, ${noticeDeadline} as retain_until, d.owner_kind
    from compliance_document d
    join takedown_notice n on n.id = d.owner_id
    where d.owner_kind = 'NOTICE' and ${kinds} and n.status = 'WITHDRAWN'
      and not ${openHoldOn('NOTICE', sql`n.id`)} and ${noticeDeadline} < ${now}::timestamptz`;

/** 기관에 내려고 만든 파일: 자료 요청의 제출 파일과 게시물 통보의 조치 결과서 */
export const SUBMISSION_FILES: RequestFileKind = {
  recordType: SUBMISSION_FILE_PURGE_RECORD_TYPE,
  target: 'submission-file',
  recordErased: (tx, clock, refs, erasedAt) => recordErasure(tx, clock, { service: 'ops-svc', target: 'submission-file', basis: 'RETENTION_EXPIRED', refs, erasedAt }, 'function'),
  // 신고기관 공문 요청(REPORT)은 처리한 때부터 세므로 처리 중이면 남긴다. 나머지는 내지 않은 파일도 요청의 기한에 지운다
  due: (now) => sql`
    select d.id, d.owner_id, ${requestDeadline} as retain_until, d.owner_kind
    from compliance_document d
    join data_request r on r.id = d.owner_id
    left join provision_ledger l on l.request_id = r.id
    where d.owner_kind = 'DATA_REQUEST' and d.kind = 'SUBMISSION_FILE' and (r.kind <> 'REPORT' or r.status in ('SUBMITTED', 'REFUSED'))
      and not ${openHoldOn('DATA_REQUEST', sql`r.id`)} and ${requestDeadline} < ${now}::timestamptz
    union all
    ${noticeFiles(sql`d.kind = 'TAKEDOWN_REPORT'`, now)}`,
};
/** 기관이 보낸 요청서·법원 허가서·게시물 통보 공문의 원본 */
export const AGENCY_ORIGINALS: RequestFileKind = {
  recordType: AGENCY_ORIGINAL_PURGE_RECORD_TYPE,
  target: 'agency-original',
  recordErased: (tx, clock, refs, erasedAt) => recordErasure(tx, clock, { service: 'ops-svc', target: 'agency-original', basis: 'RETENTION_EXPIRED', refs, erasedAt }, 'function'),
  // 처리 중인 요청과 가린 조치가 아직 효력이 있는 통보(TAKEN_DOWN)의 원본은 남긴다
  due: (now) => sql`
    select d.id, d.owner_id, ${requestDeadline} as retain_until, d.owner_kind
    from compliance_document d
    join data_request r on r.id = d.owner_id
    left join provision_ledger l on l.request_id = r.id
    where d.owner_kind = 'DATA_REQUEST' and d.kind in ('OFFICIAL_LETTER', 'COURT_WARRANT') and r.status in ('SUBMITTED', 'REFUSED')
      and not ${openHoldOn('DATA_REQUEST', sql`r.id`)} and ${requestDeadline} < ${now}::timestamptz
    union all
    ${noticeFiles(sql`d.kind in ('OFFICIAL_LETTER', 'COURT_WARRANT')`, now)}`,
};
interface PurgedRow {
  readonly id: string;
  readonly owner_id: string;
  readonly owner_kind: 'DATA_REQUEST' | 'NOTICE';
  readonly object_key: string;
  readonly sha256: string;
  readonly retain_until: Date | string;
}

export class RequestFilePurger extends LegalRecordPurger {
  /** 배치마다 저장소를 부르므로 대장보다 작게 잡는다 [가정] */
  protected readonly batch = 50;
  protected readonly maxBatches = 200;

  constructor(
    database: Database,
    private readonly blobs: ComplianceDocumentDisposer,
    private readonly files: RequestFileKind,
    o: LegalRecordPurgeOptions = {},
  ) {
    super(database, o);
  }

  protected due(now: Date): SQL {
    return this.files.due(now);
  }

  protected async purge(tx: DbTransaction, now: Date, batchId: string, limit: number): Promise<number> {
    const rows = (
      await tx.execute(sql`
        delete from compliance_document d
        using (${this.due(now)} order by 3, 1 limit ${limit}) as x
        where d.id = x.id
        returning d.id::text as id, x.owner_id::text as owner_id, x.owner_kind, d.object_key, encode(d.sha256, 'hex') as sha256, x.retain_until`)
    ).rows as unknown as PurgedRow[];
    if (rows.length === 0) return 0;
    for (const kind of ['DATA_REQUEST', 'NOTICE'] as const) await assertNotHeld(tx, kind, rows.filter((r) => r.owner_kind === kind).map((r) => r.owner_id));
    const sorted = [...rows].sort((a, b) => (iso(a.retain_until) + a.id < iso(b.retain_until) + b.id ? -1 : 1));
    for (const r of sorted)
      await appendAuditIn(tx, {
        recordType: this.files.recordType,
        recordId: r.id,
        payload: { [r.owner_kind === 'NOTICE' ? 'noticeId' : 'requestId']: r.owner_id, fileSha256: r.sha256, purgeBatchId: batchId, purgedAt: now.toISOString(), retainUntil: iso(r.retain_until) },
        nowMs: now.getTime(),
      });
    await this.files.recordErased(tx, this.clock, sorted.map((r) => r.id), now.getTime());
    for (const r of sorted) await this.blobs.dispose(r.object_key);
    return rows.length;
  }
}
