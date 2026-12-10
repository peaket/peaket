// 메모리 통계작성 가명정보 처리 기록 저장소(OPS-210, 시험·메모리 조립).
import type { StatisticsLogRow } from '../domain/statistics-log.js';
import type { StatisticsLogStore } from '../domain/ports.js';

export class MemoryStatisticsLogStore implements StatisticsLogStore {
  readonly rows: Array<{ eventKey: string; row: StatisticsLogRow }> = [];
  readonly #seen = new Set<string>();

  async accept(eventKey: string, row: StatisticsLogRow): Promise<{ duplicate: boolean }> {
    if (this.#seen.has(eventKey)) return { duplicate: true };
    this.#seen.add(eventKey);
    this.rows.push({ eventKey, row });
    return { duplicate: false };
  }
}
