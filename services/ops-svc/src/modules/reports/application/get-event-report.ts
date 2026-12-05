// F-04-21 관제 리포트 한 판(GET /v1/ops/events/{eventId}/reports/{stage}, A-T20 ②).
// 마감 상태가 완료(DONE)인 판만 주고, 실패·시간 초과·스냅샷 없음·모르는 단계는 404다.
// 실제 ClickHouse/S3 어댑터를 붙이기 전에도 메모리 저장소의 JSON·Markdown을 그대로 내려준다.
import { ReportProblem, type ReportSource, type ReportStore } from '../domain/ports.js';
import { latestRunOf, type ReportStage, type StoredReport } from '../domain/report.js';

const unavailable = () => new ReportProblem('dependency-unavailable', 503, '리포트 원천을 읽지 못했습니다', 60);
const notFound = () => new ReportProblem('not-found', 404, '찾을 수 없습니다');

export class GetEventReport {
  constructor(
    private readonly source: ReportSource,
    private readonly store: ReportStore,
  ) {}

  async run(eventId: string, stage: ReportStage): Promise<StoredReport> {
    let runs;
    try {
      runs = await this.source.stageRuns(eventId);
    } catch {
      throw unavailable();
    }
    const latest = latestRunOf(runs, stage);
    if (!latest || latest.result !== 'DONE') throw notFound();

    let stored;
    try {
      stored = await this.store.get(eventId, stage);
    } catch {
      throw unavailable();
    }
    if (!stored) throw notFound();
    return stored;
  }
}
