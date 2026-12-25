// 팬에게 보인 공연·상품 표시의 기록을 보존 기간 뒤에 지운다(ADR-0581, 전자상거래법 시행령 제6조 제1항 제1호, docs/data.md production_revision·product_revision).
// 기간은 보인 기간이 끝난 때부터 6개월이다. 그 전의 행은 DB 트리거(0131)가 누구의 지우기도 막는다.
import type { Clock, Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';

/** 한 묶음에 지우는 행 수 [가정] */
export const DISPLAY_REVISION_PURGE_BATCH = 1_000;

/** 기한이 지난 행을 묶음마다 커밋하며 끝까지 지운다. 멈춤 신호는 묶음 사이에 본다 */
export async function purgeDisplayRevisions(database: Database, clock: Clock, batch: number = DISPLAY_REVISION_PURGE_BATCH, signal?: AbortSignal): Promise<{ production: number; product: number }> {
  const out = { production: 0, product: 0 };
  for (const kind of ['production', 'product'] as const) {
    const [table, id] = kind === 'production' ? [sql`production_revision`, sql`production_id`] : [sql`product_revision`, sql`product_id`];
    while (!signal?.aborted) {
      // DB 시각과 앱 시각이 어긋나도 트리거가 막는 행을 고르지 않게 둘 가운데 이른 쪽으로 센다
      const r = await database.db.execute(sql`
        delete from ${table} where (${id}, revision_no) in (
          select ${id}, revision_no from ${table} where shown_to <= least(${new Date(clock.now())}::timestamptz, now()) - interval '6 months' order by shown_to limit ${batch}
        ) returning 1 as one`);
      out[kind] += r.rows.length;
      if (r.rows.length < batch) break;
    }
  }
  return out;
}
