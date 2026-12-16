// 수요 예측 줄 저장소(ops 0059, ADR-0416). 넣기 조건 판정과 넣기는 회차 단위 트랜잭션 잠금 안에서 한다(파드 여럿이 같은 바퀴를 돌아도
// DAILY는 경계 뒤 한 줄, SALE_REVIEW는 10분 간격). T_MINUS_30은 부분 고유 색인이 한 번 더 막는다(on conflict do nothing).
import type { Database } from '@peaket/platform';
import { and, asc, desc, eq, gte, sql } from 'drizzle-orm';
import { FORECAST_TRIGGERS, SHOW_SCALES, type ForecastRecord, type ForecastTrigger, type ShowScale } from '../../domain/demand-forecast.js';
import type { DemandForecastStore, RecordGuard } from '../../domain/ports.js';
import { demandForecast } from './schema.js';

type Row = typeof demandForecast.$inferSelect;

const triggerOf = (v: string): ForecastTrigger => {
  if (!(FORECAST_TRIGGERS as readonly string[]).includes(v)) throw new Error(`demand_forecast.trigger 값이 틀리다: ${v}`);
  return v as ForecastTrigger;
};
const scaleOf = (v: string): ShowScale => {
  if (!(SHOW_SCALES as readonly string[]).includes(v)) throw new Error(`demand_forecast.suggested_scale 값이 틀리다: ${v}`);
  return v as ShowScale;
};

const recordOf = (r: Row): ForecastRecord => ({
  id: r.id,
  eventId: r.eventId,
  computedAtMs: r.computedAt.getTime(),
  trigger: triggerOf(r.trigger),
  subscribers: r.subscribers,
  ratioMedian: Number(r.ratioMedian),
  ratioUpper: Number(r.ratioUpper),
  sampleCount: r.sampleCount,
  expectedMedian: r.expectedMedian,
  expectedUpper: r.expectedUpper,
  suggestedScale: scaleOf(r.suggestedScale),
});

export class DrizzleDemandForecastStore implements DemandForecastStore {
  constructor(private readonly database: Database) {}

  async latest(eventId: string, trigger?: ForecastTrigger): Promise<ForecastRecord | undefined> {
    const where = trigger ? and(eq(demandForecast.eventId, eventId), eq(demandForecast.trigger, trigger)) : eq(demandForecast.eventId, eventId);
    const rows = await this.database.db.select().from(demandForecast).where(where).orderBy(desc(demandForecast.computedAt)).limit(1);
    return rows[0] ? recordOf(rows[0]) : undefined;
  }

  /** 회차 단위 트랜잭션 잠금 안에서 넣기 조건을 다시 보고 넣는다(파드 여럿이 같은 바퀴를 돌아도 한 줄만) */
  async recordUnless(row: ForecastRecord, guard: RecordGuard): Promise<boolean> {
    return this.database.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`ops.demand-forecast:${row.eventId}`}, 0))`);
      const since = new Date(Math.max(guard.sinceMs, 0));
      const conds = [eq(demandForecast.eventId, row.eventId), gte(demandForecast.computedAt, since)];
      if (guard.sameTrigger) conds.push(eq(demandForecast.trigger, row.trigger));
      const seen = await tx.select({ id: demandForecast.id }).from(demandForecast).where(and(...conds)).limit(1);
      if (seen.length > 0) return false;
      const inserted = await tx
        .insert(demandForecast)
        .values({
          id: row.id,
          eventId: row.eventId,
          computedAt: new Date(row.computedAtMs),
          trigger: row.trigger,
          subscribers: row.subscribers,
          ratioMedian: row.ratioMedian,
          ratioUpper: row.ratioUpper,
          sampleCount: row.sampleCount,
          expectedMedian: row.expectedMedian,
          expectedUpper: row.expectedUpper,
          suggestedScale: row.suggestedScale,
        })
        .onConflictDoNothing()
        .returning({ id: demandForecast.id });
      return inserted.length > 0;
    });
  }

  async listForEvent(eventId: string): Promise<readonly ForecastRecord[]> {
    const rows = await this.database.db.select().from(demandForecast).where(eq(demandForecast.eventId, eventId)).orderBy(asc(demandForecast.computedAt));
    return rows.map(recordOf);
  }
}
