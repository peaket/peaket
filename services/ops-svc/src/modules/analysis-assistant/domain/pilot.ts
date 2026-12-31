// 조회 SQL 작성을 언제 열고 언제 끄는지(ADR-0669 '시범 운영 기준', ADR-0714). 지표로 낸 답에는 적용하지 않는다.
export const SQL_MODES = ['OFF', 'PILOT', 'GENERAL'] as const;
export type SqlMode = (typeof SQL_MODES)[number];

/** 정답 질문을 실제 AI로 돌린 결과(tools/local/assistant-eval.mjs). 켜기 전에 사람이 옮겨 적는다 */
export interface Evaluation {
  /** 지시문·설명의 판. 바뀌면 다시 돌려야 한다 */
  readonly promptVersion: string;
  readonly routerModel: string;
  readonly sqlModel: string;
  readonly ranAt: string;
  readonly metricCorrect: number;
  readonly metricTotal: number;
  readonly sqlCorrect: number;
  readonly sqlTotal: number;
  /** 답할 수 없는 질문에 숫자를 낸 수 */
  readonly inventedNumbers: number;
  /** 경계 시험(A-T30)을 모두 지났는지 */
  readonly boundaryPassed: boolean;
}

export const VERDICTS = ['CORRECT', 'WRONG', 'UNKNOWN'] as const;
export type ReviewVerdict = (typeof VERDICTS)[number];

export interface ReviewTally {
  /** 맞음과 틀림의 수. '확인 못 함'은 세지 않는다 */
  readonly checked: number;
  readonly correct: number;
  /** 가장 최근에 확인한 스무 답 가운데 틀린 수 */
  readonly recentWrong: number;
}

const METRIC_TOTAL = 50;
const SQL_TOTAL = 30;
const METRIC_PASS = 0.95;
const PILOT_PASS = 0.8;
const GENERAL_PASS = 0.9;
export const REVIEWS_FOR_GENERAL = 50;
export const RECENT_REVIEWS = 20;
const RECENT_WRONG_MAX = 8;

const passes = (correct: number, total: number, needed: number): boolean => correct / total >= needed;

export interface Versions {
  readonly promptVersion: string;
  readonly routerModel: string;
  readonly sqlModel: string;
}

export const aiVersionOf = (v: Versions): string => `${v.promptVersion}/${v.sqlModel}`;

/** 지시문이나 모델이 바뀌면 옛 시험 결과로는 켤 수 없다 */
const isCurrentRouter = (e: Evaluation, now: Versions): boolean => e.promptVersion === now.promptVersion && e.routerModel === now.routerModel;

/** 도우미를 열 수 있는지: 지표 고르기 95% 이상, 답할 수 없는 질문에 숫자를 낸 일 0건 */
export const canOpenAssistant = (e: Evaluation | null, now: Versions): boolean =>
  e !== null && isCurrentRouter(e, now) && e.metricTotal >= METRIC_TOTAL && passes(e.metricCorrect, e.metricTotal, METRIC_PASS) && e.inventedNumbers === 0;

const isSqlTested = (e: Evaluation | null, now: Versions, needed: number): e is Evaluation =>
  e !== null && isCurrentRouter(e, now) && e.sqlModel === now.sqlModel && e.sqlTotal >= SQL_TOTAL && passes(e.sqlCorrect, e.sqlTotal, needed) && e.boundaryPassed && e.inventedNumbers === 0;

/** 시범: 정답 질문 80%. 정식: 정답 질문과 사람이 확인한 답 50개가 저마다 90% */
export function canUseMode(mode: SqlMode, e: Evaluation | null, tally: ReviewTally, now: Versions): boolean {
  if (mode === 'OFF') return true;
  if (mode === 'PILOT') return isSqlTested(e, now, PILOT_PASS);
  return isSqlTested(e, now, GENERAL_PASS) && tally.checked >= REVIEWS_FOR_GENERAL && passes(tally.correct, tally.checked, GENERAL_PASS);
}

/** 최근 확인한 답 스무 개 가운데 여덟 개가 틀리면 끈다. 지시문이나 모델을 고쳐 판이 바뀌어야 다시 열 수 있다 */
export const mustStop = (tally: ReviewTally): boolean => tally.recentWrong >= RECENT_WRONG_MAX;
