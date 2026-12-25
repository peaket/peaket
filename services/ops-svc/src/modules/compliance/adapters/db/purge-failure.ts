// 법정 기록 파기의 실패를 접속기록 파기와 같은 실행 기록 표에 남긴다. 같은 경보(admin_data_access_purge_failed)가 울린다.
import { sql } from 'drizzle-orm';
import type { Database, DbTransaction } from '@peaket/platform';

export async function recordPurgeFailure(
  database: Database,
  asPurger: (tx: DbTransaction) => Promise<void>,
  o: { readonly nowMs: number; readonly runId: string; readonly dryRun: boolean; readonly candidates: number; readonly purged: number },
): Promise<void> {
  const at = new Date(o.nowMs);
  await database
    .transaction(async (tx) => {
      await asPurger(tx);
      await tx.execute(sql`
        insert into admin_data_access_purge_run (id, dry_run, result, candidates, purged, started_at, finished_at)
        values (${o.runId}::uuid, ${o.dryRun}, 'FAILURE', ${o.candidates}, ${o.purged}, ${at}::timestamptz, ${at}::timestamptz)`);
    })
    // 실행 기록을 남기지 못해도 원래 오류를 던져 작업이 끝 코드 1로 끝난다
    .catch(() => undefined);
}
