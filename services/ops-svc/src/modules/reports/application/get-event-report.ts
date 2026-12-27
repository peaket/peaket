// F-04-21 관제 리포트 한 판(GET /v1/ops/events/{eventId}/reports/{stage}, A-T20 ②).
// 마감 상태가 완료(DONE)인 판만 주고, 실패·시간 초과·스냅샷 없음은 404 event-report-not-ready, 없는 회차는 404 not-found다.
// 실제 ClickHouse/S3 어댑터를 붙이기 전에도 메모리 저장소의 JSON·Markdown을 그대로 내려준다.
import { ReportProblem, type ReportSource, type ReportStore } from '../domain/ports.js';
import { latestRunOf, type ReportStage, type StoredReport } from '../domain/report.js';
import type { SaleScheduleSource } from '../../readiness/index.js';

const unavailable = () => new ReportProblem('dependency-unavailable', 503, '리포트 원천을 읽지 못했습니다', 60);
const notFound = () => new ReportProblem('not-found', 404, '찾을 수 없습니다');
/** 회차는 있는데 그 단계의 리포트가 아직 없다. 없는 회차와 이름으로 가른다(ADR-0617) */
const notReady = () => new ReportProblem('event-report-not-ready', 404, '이 단계의 리포트가 아직 없습니다');

export class GetEventReport {
  constructor(
    private readonly source: ReportSource,
    private readonly store: ReportStore,
    /** 회차가 있는지 보는 판매 설정. 없으면(core를 잇지 않은 조립) 회차를 확인하지 않고 '아직 없음'으로 답한다 */
    private readonly events?: SaleScheduleSource,
  ) {}

  async run(eventId: string, stage: ReportStage): Promise<StoredReport> {
    let runs;
    try {
      runs = await this.source.stageRuns(eventId);
    } catch {
      throw unavailable();
    }
    const latest = latestRunOf(runs, stage);
    if (!latest || latest.result !== 'DONE') throw await this.#missing(eventId);

    let stored;
    try {
      stored = await this.store.get(eventId, stage);
    } catch {
      throw unavailable();
    }
    if (!stored) throw await this.#missing(eventId);
    return stored;
  }

  /** 확인하지 못하면 '아직 없음'인지 '없는 회차'인지 모르므로 503이다 */
  async #missing(eventId: string): Promise<ReportProblem> {
    if (!this.events) return notReady();
    try {
      return (await this.events.get(eventId)) === undefined ? notFound() : notReady();
    } catch {
      return unavailable();
    }
  }
}
