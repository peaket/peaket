// 기관 제공 대장의 보존 끝 파기(ops 0086, control-tower 14.2.7). 통신사실확인자료는 7년, 통신이용자정보는 1년이 지나면 지운다(retain_until은 제출할 때 적는다).
// - 대상: retain_until < 지금(같으면 남긴다)이고 그 자료 요청에 보전 표시(retention_hold, ADR-0586)가 없는 행. 신고 자료(REPORT)는 retain_until이 없어 지우지 않는다.
// - 한 트랜잭션에서 행을 지우고 감사 체인에 PROVISION_LEDGER_PURGED(행 해시·배치·시각)를 남긴다. 받은 기관과 방법은 체인에 옮기지 않는다.
// - 같은 트랜잭션의 Outbox에 파기 기록(audit.data-erased, ADR-0555)도 적는다. ops DB의 표를 지우지만 바로 erasure_record에 넣지 않는다:
//   ops DB까지 되살리면 그 표도 옛날로 돌아가므로, 다른 서비스와 같은 길로 보내 S3 사본에 먼저 남긴다(결정 2·4).
// - 접속기록 파기와 같은 잡·같은 역할(ops_audit_purge)로 돈다. 실패는 같은 실행 기록 표에 FAILURE로 남겨 admin_data_access_purge_failed 경보가 울린다.
import { createHash } from 'node:crypto';
import { type SQL, sql } from 'drizzle-orm';
import { type DbTransaction, recordErasure } from '@peaket/platform';
import { appendAuditIn } from '../../../audit/index.js';
import { openHoldOn } from '../../../retention-holds/index.js';
import { assertNotHeld, iso, LegalRecordPurger } from './legal-record-purger.js';

export const PROVISION_LEDGER_PURGE_RECORD_TYPE = 'PROVISION_LEDGER_PURGED';

interface PurgedRow {
  readonly id: string;
  readonly request_id: string;
  readonly submitted_at: Date | string;
  readonly recipient: string;
  readonly channel: string;
  readonly file_sha256: string;
  readonly retain_until: Date | string;
}

/** 파기 뒤에도 원본 사본과 맞춰 볼 수 있는 행 해시(칸 순서 고정) */
const rowSha256 = (r: PurgedRow): string =>
  createHash('sha256').update(JSON.stringify([r.id, r.request_id, iso(r.submitted_at), r.recipient, r.channel, r.file_sha256, iso(r.retain_until)]), 'utf8').digest('hex');

export class ProvisionLedgerPurger extends LegalRecordPurger {
  protected readonly batch = 500;
  protected readonly maxBatches = 100;

  protected due(now: Date): SQL {
    return sql`select l.id, l.retain_until from provision_ledger l where l.retain_until < ${now}::timestamptz and not ${openHoldOn('DATA_REQUEST', sql`l.request_id`)}`;
  }

  protected async purge(tx: DbTransaction, now: Date, batchId: string, limit: number): Promise<number> {
    const rows = (
      await tx.execute(sql`
        delete from provision_ledger l using (${this.due(now)} order by 2, 1 limit ${limit}) as x
        where l.id = x.id
        returning l.id::text as id, l.request_id::text as request_id, l.submitted_at, l.recipient, l.channel, encode(l.file_sha256, 'hex') as file_sha256, l.retain_until`)
    ).rows as unknown as PurgedRow[];
    if (rows.length === 0) return 0;
    await assertNotHeld(tx, 'DATA_REQUEST', rows.map((r) => r.request_id));
    const sorted = [...rows].sort((a, b) => (iso(a.retain_until) + a.id < iso(b.retain_until) + b.id ? -1 : 1));
    for (const r of sorted)
      await appendAuditIn(tx, {
        recordType: PROVISION_LEDGER_PURGE_RECORD_TYPE,
        recordId: r.id,
        payload: { requestId: r.request_id, rowSha256: rowSha256(r), purgeBatchId: batchId, purgedAt: now.toISOString(), retainUntil: iso(r.retain_until) },
        nowMs: now.getTime(),
      });
    await recordErasure(tx, this.clock, { service: 'ops-svc', target: 'provision-ledger', basis: 'RETENTION_EXPIRED', refs: sorted.map((r) => r.id), erasedAt: now.getTime() }, 'function');
    return rows.length;
  }
}
