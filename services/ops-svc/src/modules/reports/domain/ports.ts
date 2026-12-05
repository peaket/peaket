// F-04-21 관제 리포트 모듈의 포트와 오류(계획 §4.3). 도메인·응용은 ClickHouse·S3를 모르고 이 계약만 안다.
import type { ReportPayload, ReportStage, StageRun, StoredReport } from './report.js';

/** gold.close_run_log의 단계별 최신 STAGE 실행과 현재 판의 mtr_event_report 한 줄 */
export interface ReportSource {
  /** 회차의 R0~R3 실행 기록. 모르는 회차면 빈 배열 */
  stageRuns(eventId: string): Promise<readonly StageRun[]>;
  /** 현재 판의 mtr_event_report. 없으면 null(이번 슬라이스의 메모리 원천은 비어 있다) */
  current(eventId: string): Promise<ReportPayload | null>;
}

/** 저장된 리포트 JSON·Markdown. S3(운영)·폴더(local)·메모리(시험) 어댑터가 같은 계약을 쓴다 */
export interface ReportStore {
  get(eventId: string, stage: ReportStage): Promise<StoredReport | null>;
  put(report: StoredReport): Promise<void>;
}

export type ReportProblemType = 'not-found' | 'dependency-unavailable';

/** 받는 층이 Problem으로 옮기는 오류. 원천·저장소를 읽지 못하면 503, 완료되지 않은 판은 404다 */
export class ReportProblem extends Error {
  constructor(
    readonly type: ReportProblemType,
    readonly status: 404 | 503,
    title: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(title);
    this.name = 'ReportProblem';
  }
}
