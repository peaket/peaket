// PostgreSQL 0건 검색어 저장소(core DB search_zero_query, 마이그레이션 0073, docs/data.md, ADR-0414). 운영 연결은 core_ops다.
// - add: 한 문장(INSERT … SELECT unnest … ON CONFLICT DO UPDATE hits = hits + EXCLUDED.hits)으로 더한다.
//   여러 파드가 같은 줄을 함께 더해도 잃지 않게, 잠그는 차례를 (주, 검색어 코드 포인트) 차례로 맞춰 교착을 피한다.
// - top: 그 주의 min번 이상을 hits 내림차순, 같은 횟수는 query COLLATE "C"(코드 포인트) 차례로 limit개.
// - purge: 보존이 지난 주는 모두, 끝난 주의 5번 미만 줄은 유예 뒤에 지운다.
import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { compareCodePoints, type ZeroQueryCount, type ZeroQueryPurge, type ZeroQueryStore } from '../../domain/zero-queries.js';

/** 한 문장에 넣는 줄 수(배열 매개변수 셋이라 매개변수 상한과 상관없다. 한 문장이 너무 커지지 않게만 끊는다) */
const ADD_BATCH = 1_000;

const rowsOf = <T>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];

export class DrizzleZeroQueryStore implements ZeroQueryStore {
  constructor(private readonly db: Database) {}

  async add(counts: readonly ZeroQueryCount[], at: Date): Promise<void> {
    if (counts.length === 0) return;
    // 한 문장 안에 같은 줄이 두 번 있으면 ON CONFLICT DO UPDATE가 실패하므로 먼저 합친다
    const merged = new Map<string, ZeroQueryCount>();
    for (const c of counts) {
      const key = `${c.weekStart}|${c.query}`;
      const had = merged.get(key);
      merged.set(key, had ? { ...had, count: had.count + c.count } : { ...c });
    }
    const sorted = [...merged.values()].sort((a, b) => (a.weekStart < b.weekStart ? -1 : a.weekStart > b.weekStart ? 1 : compareCodePoints(a.query, b.query)));
    for (let i = 0; i < sorted.length; i += ADD_BATCH) {
      const part = sorted.slice(i, i + ADD_BATCH);
      await this.db.db.execute(sql`
        insert into search_zero_query (week_start, query, hits, updated_at)
        select t.week_start, t.query, t.hits, ${at.toISOString()}::timestamptz
          from unnest(${sql.param(part.map((c) => c.weekStart))}::date[], ${sql.param(part.map((c) => c.query))}::text[], ${sql.param(part.map((c) => c.count))}::int[]) with ordinality as t(week_start, query, hits, n)
         order by t.n
        on conflict (week_start, query) do update set hits = search_zero_query.hits + excluded.hits, updated_at = excluded.updated_at`);
    }
  }

  async top(weekStart: string, o: { min: number; limit: number }): Promise<{ query: string; count: number }[]> {
    const rows = rowsOf<{ query: string; hits: number | string }>(
      await this.db.db.execute(sql`
        select query, hits from search_zero_query
         where week_start = ${weekStart}::date and hits >= ${o.min}
         order by hits desc, query collate "C"
         limit ${o.limit}`),
    );
    return rows.map((r) => ({ query: r.query, count: Number(r.hits) }));
  }

  async purge(o: ZeroQueryPurge): Promise<number> {
    const r = (await this.db.db.execute(sql`
      delete from search_zero_query
       where week_start <= ${o.expiredThrough}::date
          or (week_start <= ${o.rareThrough}::date and hits < ${o.rareBelow})`)) as unknown as { rowCount?: number | null };
    return r.rowCount ?? 0;
  }
}
