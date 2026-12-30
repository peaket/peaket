// F-04-21 관제 리포트 모듈의 포트와 오류(계획 §4.3). 도메인·응용은 ClickHouse·S3를 모르고 이 계약만 안다.
import type { DecisionCheckSeed } from './decision-checks.js';
import type { ReportPayload, ReportStage, StageRun, StoredReport } from './report.js';
import type { MissedBots, TimelineLine } from './report-sections.js';

/** 회차 ID가 붙은 STAGE 실행 한 줄(생성 작업이 훑는다) */
export interface RecentStageRun extends StageRun {
  readonly eventId: string;
}

/** gold.close_run_log의 단계별 최신 STAGE 실행과 현재 판의 mtr_event_report 한 줄 */
export interface ReportSource {
  /** 회차의 R0~R3 실행 기록. 모르는 회차면 빈 배열 */
  stageRuns(eventId: string): Promise<readonly StageRun[]>;
  /** 현재 판의 mtr_event_report(차원이 빈 지표 줄만). 없으면 null */
  current(eventId: string): Promise<ReportPayload | null>;
}

/** 생성 작업이 훑는 마감 실행 목록. 실제·메모리 원천은 ReportSource와 함께 구현한다 */
export interface StageRunFeed {
  /** sinceMs 뒤(포함) 끝난 STAGE 실행을 (회차, 단계)마다 가장 최근 한 줄로. 읽지 못하면 던진다 */
  recentStageRuns(sinceMs: number): Promise<readonly RecentStageRun[]>;
}

/** 리포트 API와 생성 작업이 함께 읽는 원천 */
export type GeneratingReportSource = ReportSource & StageRunFeed;

/**
 * 결정 기록 읽기(decisions 모듈이 어댑터를 준다, 컨텍스트 경계). 리포트 모듈은 결정 저장소를 모른다.
 * 읽지 못하면 던지고, 생성 작업은 그 판을 이번 바퀴에 만들지 않는다.
 */
export interface DecisionLookup {
  /** excludeEventId가 아닌 회차에서 beforeMs 전에 만든 확인 대기 결정, 결정 시각이 늦은 차례로 limit건 */
  awaitingBefore(beforeMs: number, excludeEventId: string, limit: number): Promise<readonly DecisionCheckSeed[]>;
  /** 같은 회차·계기 단계의 규칙마다 철회되지 않은 가장 늦은 결정 ID */
  latestPerRule(eventId: string, stage: ReportStage): Promise<ReadonlyMap<string, string>>;
}

/** 봇 표본 검토의 지금 결과(bot-review 모듈). 표본을 나눠 주지 않은 회차면 undefined, 읽지 못하면 던진다 */
export interface MissedBotLookup {
  missedBots(eventId: string): Promise<MissedBots | undefined>;
}

export interface TimelineQuery {
  /** 없으면 회차를 가리지 않는다 */
  readonly eventId?: string;
  readonly fromMs: number;
  readonly toMs: number;
  readonly limit: number;
}

/** 운영 명령과 경보의 시간순 기록(incidents 모듈). 회차에 걸지 않은 것도 그 시간대 것이면 준다. 읽지 못하면 던진다 */
export interface TimelineLookup {
  between(q: TimelineQuery): Promise<readonly TimelineLine[]>;
}

/** 생성 작업의 실패 기록(플랫폼 로거가 맞는다). 회차 ID·단계·오류 종류만 싣는다 */
export interface ReportLog {
  warn(obj: Record<string, unknown>, msg: string): void;
}

/** 저장된 리포트 JSON·Markdown. S3(운영)·폴더(local)·메모리(시험) 어댑터가 같은 계약을 쓴다 */
export interface ReportStore {
  get(eventId: string, stage: ReportStage): Promise<StoredReport | null>;
  put(report: StoredReport): Promise<void>;
}

export type ReportProblemType = 'not-found' | 'event-report-not-ready' | 'dependency-unavailable';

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
