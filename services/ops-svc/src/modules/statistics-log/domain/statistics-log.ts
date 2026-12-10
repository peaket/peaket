// 통계작성 가명정보 처리 기록(OPS-210, docs/features/analytics.md §11, docs/data.md `pseudonymization_log`).
// 마감 실행기가 회차·단계·판마다 한 줄을 남긴다. 목적은 통계작성(STATISTICS)이고 연구 갈래(SCIENTIFIC_RESEARCH)와 섞지 않는다.
// 계정 원문·IP·행 값은 넣지 않는다. 이용 내역에는 마감 단계·판·실버 적재 시각만 둔다.

export const STATISTICS_STAGES = ['R0', 'R1', 'R2', 'R3'] as const;
export type StatisticsStage = (typeof STATISTICS_STAGES)[number];

/** 가명정보 처리 기간(적재 뒤 90일, analytics §11) */
export const STATISTICS_RETENTION_MS = 90 * 24 * 60 * 60 * 1_000;

/** 처리 대상 항목. 정본 docs/data.md `pseudonymization_log.items`의 문장을 그대로 쓴다. */
export const STATISTICS_ITEMS = 'pid, 계정 ID, 대기 참여·입장 토큰(jti)·로그인 세션·구매 세션·주문·티켓·홀드 ID';

export interface StatisticsUsage {
  readonly kind: 'CLOSE_STAGE';
  readonly stage: StatisticsStage;
  readonly runId: string;
  readonly sourceLoadedAtMs: number | null;
}

export interface StatisticsLogRow {
  readonly eventId: string;
  readonly purpose: 'STATISTICS';
  readonly items: string;
  readonly keyVersion: string;
  readonly usage: StatisticsUsage;
  readonly processedFromMs: number;
  readonly destroyDueAtMs: number;
}

/** 목적 STATISTICS 한 줄. destroy_due_at은 실버 `source_loaded_at` + 90일이고, 없으면 처리 시각 + 90일이다. */
export function statisticsLogRow(i: {
  eventId: string;
  stage: StatisticsStage;
  runId: string;
  processedAtMs: number;
  sourceLoadedAtMs: number | null;
  keyVersion: string;
}): StatisticsLogRow {
  const from = i.sourceLoadedAtMs ?? i.processedAtMs;
  return {
    eventId: i.eventId,
    purpose: 'STATISTICS',
    items: STATISTICS_ITEMS,
    keyVersion: i.keyVersion,
    usage: { kind: 'CLOSE_STAGE', stage: i.stage, runId: i.runId, sourceLoadedAtMs: i.sourceLoadedAtMs },
    processedFromMs: i.processedAtMs,
    destroyDueAtMs: from + STATISTICS_RETENTION_MS,
  };
}
