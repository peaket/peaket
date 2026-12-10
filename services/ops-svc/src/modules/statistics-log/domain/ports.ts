// 통계작성 가명정보 처리 기록 저장소 포트(OPS-210).
import type { StatisticsLogRow } from './statistics-log.js';

export interface StatisticsLogStore {
  /** 같은 eventKey는 한 번만 받는다. 처음이면 행을 쓰고 duplicate=false, 이미 있으면 duplicate=true다. */
  accept(eventKey: string, row: StatisticsLogRow): Promise<{ readonly duplicate: boolean }>;
}
