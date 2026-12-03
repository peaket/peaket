// 0건 검색어 저장소의 메모리 짝(시험·memory 조립). PostgreSQL 어댑터(adapters/db/drizzle-zero-query-store.ts)와 같은 계약이다(ADR-0414).
import { rankZeroQueries, type ZeroQueryCount, type ZeroQueryPurge, type ZeroQueryStore } from '../domain/zero-queries.js';

export class MemoryZeroQueryStore implements ZeroQueryStore {
  /** 주(월요일 KST 날짜) → 검색어 → 횟수 */
  readonly weeks = new Map<string, Map<string, number>>();

  async add(counts: readonly ZeroQueryCount[], _at: Date): Promise<void> {
    for (const c of counts) {
      let week = this.weeks.get(c.weekStart);
      if (!week) this.weeks.set(c.weekStart, (week = new Map()));
      week.set(c.query, (week.get(c.query) ?? 0) + c.count);
    }
  }

  async top(weekStart: string, o: { min: number; limit: number }): Promise<{ query: string; count: number }[]> {
    return rankZeroQueries(this.weeks.get(weekStart) ?? [], o);
  }

  async purge(o: ZeroQueryPurge): Promise<number> {
    let n = 0;
    for (const [weekStart, week] of this.weeks) {
      if (weekStart <= o.expiredThrough) {
        n += week.size;
        this.weeks.delete(weekStart);
        continue;
      }
      if (weekStart > o.rareThrough) continue;
      for (const [query, count] of week) {
        if (count >= o.rareBelow) continue;
        week.delete(query);
        n += 1;
      }
    }
    return n;
  }
}
