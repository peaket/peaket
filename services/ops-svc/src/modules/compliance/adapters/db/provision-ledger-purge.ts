// 기관 제공 대장의 보존 끝 파기(ops 0086, control-tower 14.2.7). 통신사실확인자료는 7년, 통신이용자정보는 1년이 지나면 지운다(retain_until은 제출할 때 적는다).
// - 대상: retain_until < 지금(같으면 남긴다)이고 delete_hold_ref가 빈 행. 신고 자료(REPORT)는 retain_until이 없어 지우지 않는다.
// - 한 트랜잭션에서 행을 지우고 감사 체인에 PROVISION_LEDGER_PURGED(행 해시·배치·시각)를 남긴다. 받은 기관과 방법은 체인에 옮기지 않는다.
// - 같은 트랜잭션의 Outbox에 파기 기록(audit.data-erased, ADR-0555)도 적는다. ops DB의 표를 지우지만 바로 erasure_record에 넣지 않는다:
//   ops DB까지 되살리면 그 표도 옛날로 돌아가므로, 다른 서비스와 같은 길로 보내 S3 사본에 먼저 남긴다(결정 2·4).
// - 접속기록 파기와 같은 잡·같은 역할(ops_audit_purge)로 돈다. 실패는 같은 실행 기록 표에 FAILURE로 남겨 admin_data_access_purge_failed 경보가 울린다.
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { type Clock, type Database, type DbTransaction, recordErasure, systemClock } from '@peaket/platform';
import { appendAuditIn } from '../../../audit/index.js';

export const PROVISION_LEDGER_PURGE_RECORD_TYPE = 'PROVISION_LEDGER_PURGED';
const BATCH = 500;
const MAX_BATCHES = 100;

interface PurgedRow {
  readonly id: string;
  readonly request_id: string;
  readonly submitted_at: Date | string;
  readonly recipient: string;
  readonly channel: string;
  readonly file_sha256: string;
  readonly retain_until: Date | string;
}

export interface ProvisionLedgerPurgeOptions {
  /** 트랜잭션마다 SET LOCAL ROLE ops_audit_purge(운영 CronJob) */
  readonly setRole?: boolean;
  readonly batchSize?: number;
  readonly clock?: Clock;
}

const iso = (v: Date | string): string => new Date(v).toISOString();
/** 파기 뒤에도 원본 사본과 맞춰 볼 수 있는 행 해시(칸 순서 고정) */
const rowSha256 = (r: PurgedRow): string =>
  createHash('sha256').update(JSON.stringify([r.id, r.request_id, iso(r.submitted_at), r.recipient, r.channel, r.file_sha256, iso(r.retain_until)]), 'utf8').digest('hex');

export class ProvisionLedgerPurger {
  constructor(
    private readonly database: Database,
    private readonly o: ProvisionLedgerPurgeOptions = {},
  ) {}

  async #asPurger(tx: DbTransaction): Promise<void> {
    if (this.o.setRole) await tx.execute(sql`set local role ops_audit_purge`);
  }

  /** 지울 행 수(보류한 행은 세지 않는다) */
  async candidates(nowMs: number): Promise<number> {
    return this.database.transaction(async (tx) => {
      await this.#asPurger(tx);
      const [r] = (await tx.execute(sql`select count(*)::int as n from provision_ledger where retain_until < ${new Date(nowMs)}::timestamptz and delete_hold_ref is null`)).rows as { n: number | string }[];
      return Number(r?.n ?? 0);
    });
  }

  /** 배치 하나. 보류 조건을 바깥 DELETE에도 적는다: 고른 뒤에 보류가 걸리면 다시 확인해 남긴다 */
  async purgeBatch(nowMs: number, batchId: string): Promise<number> {
    const now = new Date(nowMs);
    return this.database.transaction(async (tx) => {
      await this.#asPurger(tx);
      const rows = (
        await tx.execute(sql`
          delete from provision_ledger
          where retain_until < ${now}::timestamptz and delete_hold_ref is null
            and id in (select id from provision_ledger where retain_until < ${now}::timestamptz and delete_hold_ref is null order by retain_until, id limit ${this.o.batchSize ?? BATCH})
          returning id::text as id, request_id::text as request_id, submitted_at, recipient, channel, encode(file_sha256, 'hex') as file_sha256, retain_until`)
      ).rows as unknown as PurgedRow[];
      if (rows.length === 0) return 0;
      const sorted = [...rows].sort((a, b) => (iso(a.retain_until) + a.id < iso(b.retain_until) + b.id ? -1 : 1));
      for (const r of sorted)
        await appendAuditIn(tx, {
          recordType: PROVISION_LEDGER_PURGE_RECORD_TYPE,
          recordId: r.id,
          payload: { requestId: r.request_id, rowSha256: rowSha256(r), purgeBatchId: batchId, purgedAt: now.toISOString(), retainUntil: iso(r.retain_until) },
          nowMs,
        });
      await recordErasure(tx, this.o.clock ?? systemClock, { service: 'ops-svc', target: 'provision-ledger', basis: 'RETENTION_EXPIRED', refs: sorted.map((r) => r.id), erasedAt: nowMs }, 'function');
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
      const at = new Date(o.nowMs);
      await this.database
        .transaction(async (tx) => {
          await this.#asPurger(tx);
          await tx.execute(sql`
            insert into admin_data_access_purge_run (id, dry_run, result, candidates, purged, started_at, finished_at)
            values (${o.runId}::uuid, ${o.dryRun}, 'FAILURE', ${candidates}, ${purged}, ${at}::timestamptz, ${at}::timestamptz)`);
        })
        .catch(() => undefined);
      throw err;
    }
  }
}
