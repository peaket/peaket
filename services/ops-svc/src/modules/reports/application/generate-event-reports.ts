// 공연 리포트 생성 한 바퀴(docs/features/analytics.md §8.2 '생성 작업' [가정], §10.3 '확인 줄 규칙' [가정], A-T15·OPS-250).
// 최근 7일 안에 끝난 STAGE 실행을 (회차, 단계)마다 가장 최근 한 줄로 읽고, 그 줄이 DONE이며 저장된 판이 없고
// 지금 판(mtr_event_report.stage)이 그 단계일 때만 판을 만든다. 한 번 만든 판은 다시 쓰지 않는다.
// 판에는 다른 회차의 확인 대기 결정(확인 줄)과 같은 회차·규칙·단계의 결정 ID를 붙인다.
// 파드 여럿이 함께 돌아도 같은 입력에서 같은 본문을 쓰므로 판은 하나다(마지막 쓰기가 같은 값을 덮는다).
// 한 회차의 실패는 회차 ID·단계·오류 종류만 남기고 다음 회차로 간다. 결정 글 원문은 로그에 싣지 않는다.
import { DECISION_CHECK_LIMIT, decisionChecksOf, withRuleDecisions } from '../domain/decision-checks.js';
import type { DecisionLookup, GeneratingReportSource, RecentStageRun, ReportLog, ReportSource, ReportStore } from '../domain/ports.js';
import { REPORT_STAGES, eventReportOf, storedReportOf, type ReportStage } from '../domain/report.js';

/** 생성 작업이 훑는 마감 실행의 범위(analytics §8.2 [가정] 7일) */
export const REPORT_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

export interface GenerateEventReportsDeps {
  readonly source: GeneratingReportSource;
  readonly store: ReportStore;
  readonly decisions: DecisionLookup;
  readonly log: ReportLog;
}

export interface GenerateRound {
  readonly made: number;
  readonly failed: number;
}

const isStage = (v: string): v is ReportStage => (REPORT_STAGES as readonly string[]).includes(v);
const errorKind = (e: unknown): string => (e instanceof Error ? e.name : 'unknown');

export class GenerateEventReports {
  constructor(private readonly d: GenerateEventReportsDeps) {}

  /** 한 바퀴. 마감 실행 목록을 읽지 못하면 던진다(작업이 기록하고 다음 바퀴에 다시 한다) */
  async runOnce(nowMs: number): Promise<GenerateRound> {
    const runs = await this.d.source.recentStageRuns(nowMs - REPORT_LOOKBACK_MS);
    let made = 0;
    let failed = 0;
    for (const run of runs) {
      if (run.result !== 'DONE' || !isStage(run.stage)) continue;
      try {
        if (await this.#generate(run, run.stage)) made += 1;
      } catch (err) {
        failed += 1;
        this.d.log.warn({ event: 'event-report-generate-failed', eventId: run.eventId, stage: run.stage, err: errorKind(err) }, '공연 리포트 판을 만들지 못했다(다음 바퀴에 다시)');
      }
    }
    return { made, failed };
  }

  async #generate(run: RecentStageRun, stage: ReportStage): Promise<boolean> {
    if (await this.d.store.get(run.eventId, stage)) return false;
    const payload = await this.d.source.current(run.eventId);
    // 지금 판이 이미 다음 단계로 넘어갔으면 놓친 단계는 만들지 않는다(목록에 DELAYED로 남는다)
    if (!payload || payload.stage !== stage) return false;
    const [seeds, latestByRule] = await Promise.all([
      this.d.decisions.awaitingBefore(payload.generatedAtMs, run.eventId, DECISION_CHECK_LIMIT),
      this.d.decisions.latestPerRule(run.eventId, stage),
    ]);
    const withDecisions = withRuleDecisions(payload, latestByRule);
    const checks = decisionChecksOf(eventReportOf(withDecisions), seeds);
    await this.d.store.put(storedReportOf(withDecisions, checks));
    return true;
  }
}

/**
 * 마감 실행 목록(recentStageRuns)이 없는 원천(옛 시험 대역)을 생성 작업에 넘길 때. 목록을 물으면 던져 작업이 실패로 남긴다
 * (빈 목록으로 조용히 '만들 판 없음'이 되지 않게)
 */
export function generatingSourceOf(source: ReportSource): GeneratingReportSource {
  if ('recentStageRuns' in source && typeof (source as Partial<GeneratingReportSource>).recentStageRuns === 'function') return source as GeneratingReportSource;
  return {
    stageRuns: (eventId) => source.stageRuns(eventId),
    current: (eventId) => source.current(eventId),
    recentStageRuns: async () => {
      throw new Error('이 리포트 원천은 마감 실행 목록(recentStageRuns)을 주지 않는다');
    },
  };
}

/** 결정 모듈을 잇지 않은 조립(시험·도구)의 기본값: 확인 줄도 결정 ID도 없다 */
export const NO_DECISIONS: DecisionLookup = {
  awaitingBefore: async () => [],
  latestPerRule: async () => new Map(),
};
