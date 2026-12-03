// 접속기록 admin_data_access의 보존 끝 파기(OPS-275 잔여, W8-audit2b 계획 §6 'T4 설계', ops 0056).
// 한 트랜잭션에서 행을 지우고, 지운 원래 행으로 체인에 ADMIN_DATA_ACCESS_PURGED(payload: rowSha256·purgeBatchId·purgedAt·retainUntil)와
// admin_data_access_purge(행 ID·행 해시)를 남긴다. 커밋 전에 실패하면 셋 다 남지 않는다(다음 실행이 다시 한다).
// - 대상: retain_until < 지금(같으면 남긴다). retain_until·id 순으로 배치(1,000행)씩.
// - 역할: setRole이면 트랜잭션 안에서 SET LOCAL ROLE ops_audit_purge로 바꾼다(로그인 역할 ops_audit_purge_login, 0056).
// - 드라이런: 지우지 않고 대상 수만 센다(첫 배포, W8-audit2b §6 5).
// - 체인·파기 기록에는 접속지·사유·계정 원문을 넣지 않는다(행 해시뿐).
import { sql } from 'drizzle-orm';
import type { Database, DbTransaction } from '@peaket/platform';
import { appendAuditIn } from './audit.js';
import { adminDataAccessRowOfRaw, adminDataAccessRowSha256, type AdminDataAccessRawRow } from './data-access.js';

export const ADMIN_DATA_ACCESS_PURGE_RECORD_TYPE = 'ADMIN_DATA_ACCESS_PURGED';
export const ADMIN_DATA_ACCESS_PURGE_BATCH = 1_000;
/** 한 번 실행의 배치 수 상한(하루 몫이 이보다 많으면 다음 날 이어 간다) */
export const ADMIN_DATA_ACCESS_PURGE_MAX_BATCHES = 100;

export interface AdminDataAccessPurgeRun {
  readonly runId: string;
  readonly batchId: string;
  readonly dryRun: boolean;
  readonly result: 'SUCCESS' | 'FAILURE';
  /** 실행을 시작할 때 보존 끝이 지난 행 수 */
  readonly candidates: number;
  readonly purged: number;
  readonly startedAtMs: number;
  readonly finishedAtMs: number;
}

export interface AdminDataAccessPurgeOptions {
  /** 트랜잭션마다 SET LOCAL ROLE ops_audit_purge(운영 CronJob). 시험의 슈퍼유저 접속은 끈다 */
  readonly setRole?: boolean;
  readonly batchSize?: number;
  readonly maxBatches?: number;
}

const SELECT_COLUMNS = sql`
  id::text as id, admin_account_id::text as admin_account_id, actor_role, promoter_id::text as promoter_id,
  action, target_kind, event_id::text as event_id, filter, occurred_at, reason, target_count, format,
  host(source_ip) as source_ip, source_service, recorded_at, retain_until`;

export class DrizzleAdminDataAccessPurger {
  constructor(
    private readonly database: Database,
    private readonly o: AdminDataAccessPurgeOptions = {},
  ) {}

  async #asPurger(tx: DbTransaction): Promise<void> {
    if (this.o.setRole) await tx.execute(sql`set local role ops_audit_purge`);
  }

  /** 보존 끝이 지난 행 수 */
  async candidates(nowMs: number): Promise<number> {
    return this.database.transaction(async (tx) => {
      await this.#asPurger(tx);
      const [r] = (await tx.execute(sql`select count(*)::int as n from admin_data_access where retain_until < ${new Date(nowMs)}::timestamptz`)).rows as { n: number | string }[];
      return Number(r?.n ?? 0);
    });
  }

  /**
   * 배치 하나: 행 지우기·체인 파기 증거·파기 기록을 한 트랜잭션에. 지운 행 수.
   * 파기 역할에는 UPDATE가 없어(행을 고치지 못하게) SELECT … FOR UPDATE로 잠글 수 없다. 그래서 DELETE … RETURNING으로 잠금과 지우기를 한 번에 하고,
   * 돌려받은 원래 행으로 같은 트랜잭션에서 증거를 남긴다. 커밋 전에는 바깥에서 보이지 않으므로 '증거 먼저'와 같은 결과다(어느 하나라도 실패하면 모두 되돌린다).
   * 두 실행이 겹치면 늦은 쪽의 DELETE는 앞의 커밋을 기다린 뒤 이미 지워진 행을 돌려받지 않는다(CronJob은 concurrencyPolicy: Forbid).
   */
  async purgeBatch(nowMs: number, batchId: string): Promise<number> {
    const limit = this.o.batchSize ?? ADMIN_DATA_ACCESS_PURGE_BATCH;
    return this.database.transaction(async (tx) => {
      await this.#asPurger(tx);
      const deleted = (await tx.execute(sql`
        delete from admin_data_access
        where id in (
          select id from admin_data_access
          where retain_until < ${new Date(nowMs)}::timestamptz
          order by retain_until asc, id asc
          limit ${limit})
        returning ${SELECT_COLUMNS}`)).rows as unknown as AdminDataAccessRawRow[];
      // 체인 기록 순서를 실행마다 같게(보존 끝·ID 순)
      const rows = deleted.map(adminDataAccessRowOfRaw).sort((a, b) => a.retainUntilMs - b.retainUntilMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const purgedAt = new Date(nowMs).toISOString();
      for (const row of rows) {
        const rowSha256 = adminDataAccessRowSha256(row);
        const retainUntil = new Date(row.retainUntilMs).toISOString();
        await appendAuditIn(tx, { recordType: ADMIN_DATA_ACCESS_PURGE_RECORD_TYPE, recordId: row.id, payload: { rowSha256, purgeBatchId: batchId, purgedAt, retainUntil }, nowMs });
        await tx.execute(sql`
          insert into admin_data_access_purge (id, row_sha256, retain_until, purged_at, batch_id)
          values (${row.id}::uuid, ${rowSha256}, ${retainUntil}::timestamptz, ${purgedAt}::timestamptz, ${batchId}::uuid)`);
      }
      return rows.length;
    });
  }

  /** 한 번 실행: 대상 수를 세고, 드라이런이 아니면 배치를 비울 때까지(상한까지) 돈다. 결과는 admin_data_access_purge_run에 남긴다 */
  async run(o: { readonly nowMs: number; readonly runId: string; readonly batchId: string; readonly dryRun: boolean; readonly clock?: () => number }): Promise<AdminDataAccessPurgeRun> {
    const startedAtMs = o.clock?.() ?? o.nowMs;
    let candidates = 0;
    let purged = 0;
    try {
      candidates = await this.candidates(o.nowMs);
      if (!o.dryRun) {
        for (let i = 0; i < (this.o.maxBatches ?? ADMIN_DATA_ACCESS_PURGE_MAX_BATCHES); i++) {
          const n = await this.purgeBatch(o.nowMs, o.batchId);
          purged += n;
          if (n === 0) break;
        }
      }
    } catch (err) {
      await this.#recordRun({ runId: o.runId, batchId: o.batchId, dryRun: o.dryRun, result: 'FAILURE', candidates, purged, startedAtMs, finishedAtMs: Math.max(startedAtMs, o.clock?.() ?? o.nowMs) }).catch(() => undefined);
      throw err;
    }
    const run: AdminDataAccessPurgeRun = { runId: o.runId, batchId: o.batchId, dryRun: o.dryRun, result: 'SUCCESS', candidates, purged, startedAtMs, finishedAtMs: Math.max(startedAtMs, o.clock?.() ?? o.nowMs) };
    await this.#recordRun(run);
    return run;
  }

  async #recordRun(r: AdminDataAccessPurgeRun): Promise<void> {
    await this.database.transaction(async (tx) => {
      await this.#asPurger(tx);
      await tx.execute(sql`
        insert into admin_data_access_purge_run (id, dry_run, result, candidates, purged, started_at, finished_at)
        values (${r.runId}::uuid, ${r.dryRun}, ${r.result}, ${r.candidates}, ${r.purged}, ${new Date(r.startedAtMs)}::timestamptz, ${new Date(r.finishedAtMs)}::timestamptz)`);
    });
  }
}
