// F-04-21 관제 리포트 판 목록(GET /v1/ops/events/{eventId}/reports, A-T20 ②).
// gold.close_run_log의 최신 STAGE 실행과 저장된 스냅샷만 읽어 EventReportSummary[]로 옮긴다.
// R0~R3 네 줄이 원칙이고, 실행도 스냅샷도 없는 모르는 회차는 빈 배열이다(계획 §4.2).
import { ReportProblem, type ReportSource, type ReportStore } from '../domain/ports.js';
import { REPORT_STAGES, summaryOf, type ReportSummaryView } from '../domain/report.js';

const unavailable = () => new ReportProblem('dependency-unavailable', { retryAfterSeconds: 60, detail: '리포트 원천을 읽지 못했습니다' });

export class ListEventReports {
  constructor(
    private readonly source: ReportSource,
    private readonly store: ReportStore,
  ) {}

  async run(eventId: string): Promise<ReportSummaryView[]> {
    let runs;
    try {
      runs = await this.source.stageRuns(eventId);
    } catch {
      throw unavailable();
    }
    const rows: ReportSummaryView[] = [];
    let known = false;
    for (const stage of REPORT_STAGES) {
      let stored;
      try {
        stored = await this.store.get(eventId, stage);
      } catch {
        throw unavailable();
      }
      if (stored || runs.some((r) => r.stage === stage)) known = true;
      rows.push(summaryOf({ eventId, stage, runs, stored }));
    }
    return known ? rows : [];
  }
}
