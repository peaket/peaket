// 메모리 수요 예측 저장소(단위 시험·local). DrizzleDemandForecastStore와 같은 포트·같은 판정이다(계약 시험은 test-int).
import type { ForecastRecord, ForecastTrigger } from '../domain/demand-forecast.js';
import type { DemandForecastStore, RecordGuard } from '../domain/ports.js';

export class MemoryDemandForecastStore implements DemandForecastStore {
  readonly rows: ForecastRecord[] = [];

  async latest(eventId: string, trigger?: ForecastTrigger): Promise<ForecastRecord | undefined> {
    let best: ForecastRecord | undefined;
    for (const r of this.rows) {
      if (r.eventId !== eventId || (trigger !== undefined && r.trigger !== trigger)) continue;
      if (!best || r.computedAtMs >= best.computedAtMs) best = r;
    }
    return best;
  }

  async recordUnless(row: ForecastRecord, guard: RecordGuard): Promise<boolean> {
    const blocked = this.rows.some((r) => r.eventId === row.eventId && r.computedAtMs >= guard.sinceMs && (!guard.sameTrigger || r.trigger === row.trigger));
    // T_MINUS_30은 회차당 한 줄(DB의 부분 고유 색인과 같다)
    const t30 = row.trigger === 'T_MINUS_30' && this.rows.some((r) => r.eventId === row.eventId && r.trigger === 'T_MINUS_30');
    if (blocked || t30) return false;
    this.rows.push(row);
    return true;
  }

  async listForEvent(eventId: string): Promise<readonly ForecastRecord[]> {
    return this.rows.filter((r) => r.eventId === eventId).sort((a, b) => a.computedAtMs - b.computedAtMs);
  }
}
