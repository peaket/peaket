// 통계작성 가명정보 처리 기록 만들기(OPS-210). 키 판은 서버 설정(PEAKET_ANALYTICS_KEY_VERSION)이 정한다.
import { statisticsLogRow, type StatisticsStage } from '../domain/statistics-log.js';
import type { StatisticsLogStore } from '../domain/ports.js';

export interface RecordStatisticsLogInput {
  readonly eventKey: string;
  readonly eventId: string;
  readonly stage: StatisticsStage;
  readonly runId: string;
  readonly processedAtMs: number;
  readonly sourceLoadedAtMs: number | null;
}

export class RecordStatisticsLog {
  constructor(
    private readonly store: StatisticsLogStore,
    private readonly keyVersion: string,
  ) {}

  async handle(i: RecordStatisticsLogInput): Promise<{ readonly duplicate: boolean }> {
    return this.store.accept(
      i.eventKey,
      statisticsLogRow({
        eventId: i.eventId,
        stage: i.stage,
        runId: i.runId,
        processedAtMs: i.processedAtMs,
        sourceLoadedAtMs: i.sourceLoadedAtMs,
        keyVersion: this.keyVersion,
      }),
    );
  }
}
