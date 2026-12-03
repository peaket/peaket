// 수요 예측(ADR-0078 결정 1, POL-030, ADR-0416): 예상 진입 인원 = 오픈 알림 구독 수 × 구독 대비 진입 비율.
// 비율은 구독 수가 이 회차의 0.5~2배 [가정]인 지난 회차(골드 mtr_demand_ratio, 최근 2년)의 '실제 진입 ÷ 오픈 30분 전 구독 수'의
// 중앙값·75번째 백분위다. 그런 회차가 10개 미만이면 기본 비율(중앙 2.0·상단 3.0 [가정])을 쓴다. 머신러닝이 아니다.
// 식은 core-svc에 있던 것을 그대로 옮겼다(계산 자리는 정본대로 ops-svc, ADR-0416 결정 1).
export type ShowScale = 'LARGE' | 'MEDIUM' | 'SMALL';
export type ForecastTrigger = 'SALE_REVIEW' | 'DAILY' | 'T_MINUS_30';
export const FORECAST_TRIGGERS: readonly ForecastTrigger[] = ['SALE_REVIEW', 'DAILY', 'T_MINUS_30'];
export const SHOW_SCALES: readonly ShowScale[] = ['LARGE', 'MEDIUM', 'SMALL'];

export interface ForecastHistoryRow {
  /** 그 회차의 오픈 30분 전 오픈 알림 구독 수 */
  readonly subscribers30m: number;
  /** 그 회차의 실제 진입 인원(대기 기록의 사람 가명 중복을 뺀 수) */
  readonly entrants: number;
}

/** ops demand_forecast 한 줄(docs/data.md demand_forecast). 지금 규모·올리기 제안은 저장하지 않는다(조회 때 붙인다) */
export interface ForecastRecord {
  readonly id: string;
  readonly eventId: string;
  readonly computedAtMs: number;
  readonly trigger: ForecastTrigger;
  readonly subscribers: number;
  readonly ratioMedian: number;
  readonly ratioUpper: number;
  readonly sampleCount: number;
  readonly expectedMedian: number;
  readonly expectedUpper: number;
  readonly suggestedScale: ShowScale;
}

/** 응답 모양(openapi DemandForecast) */
export interface DemandForecast {
  readonly eventId: string;
  readonly computedAt: string;
  readonly trigger: ForecastTrigger;
  readonly subscribers: number;
  readonly ratioMedian: number;
  readonly ratioUpper: number;
  readonly sampleCount: number;
  readonly defaultRatioUsed: boolean;
  readonly expectedMedian: number;
  readonly expectedUpper: number;
  readonly suggestedScale: ShowScale;
  readonly currentScale: ShowScale | null;
  readonly raiseSuggested: boolean;
}

export const DEFAULT_RATIO_MEDIAN = 2.0;
export const DEFAULT_RATIO_UPPER = 3.0;
export const MIN_FORECAST_SAMPLE = 10;
export const LARGE_THRESHOLD = 500_000;
export const MEDIUM_THRESHOLD = 100_000;
/** 비슷한 지난 회차의 구독 수 범위(이 회차의 0.5~2배 [가정], ADR-0078 결정 1) */
export const SIMILAR_LOW = 0.5;
export const SIMILAR_HIGH = 2;

const rank: Record<ShowScale, number> = { SMALL: 0, MEDIUM: 1, LARGE: 2 };
export const scaleRank = (s: ShowScale): number => rank[s];

/** 중앙값(짝수면 가운데 둘의 평균)과 75번째 백분위(가까운 차례) */
export function medianAndUpper(values: readonly number[]): { median: number; upper: number } {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const median = n % 2 === 1 ? sorted[(n - 1) / 2]! : (sorted[n / 2 - 1]! + sorted[n / 2]!) / 2;
  const upper = sorted[Math.min(n - 1, Math.ceil(n * 0.75) - 1)]!;
  return { median, upper };
}

export function suggestedScaleOf(expectedUpper: number): ShowScale {
  return expectedUpper >= LARGE_THRESHOLD ? 'LARGE' : expectedUpper >= MEDIUM_THRESHOLD ? 'MEDIUM' : 'SMALL';
}

/** 비율 원천에 물을 구독 수 범위(정수). 구독이 없으면 null(비슷한 회차가 없다) */
export function similarRange(subscribers: number): { low: number; high: number } | null {
  if (!(subscribers > 0)) return null;
  return { low: Math.ceil(subscribers * SIMILAR_LOW), high: Math.floor(subscribers * SIMILAR_HIGH) };
}

/** 식으로 한 줄을 만든다. 원천이 넓게 줘도 0.5~2배 밖은 여기서 거른다 */
export function forecastRecord(input: {
  id: string;
  eventId: string;
  nowMs: number;
  trigger: ForecastTrigger;
  subscribers: number;
  history: readonly ForecastHistoryRow[];
}): ForecastRecord {
  const usable = input.history.filter(
    (h) => h.subscribers30m > 0 && h.entrants >= 0 && h.subscribers30m >= input.subscribers * SIMILAR_LOW && h.subscribers30m <= input.subscribers * SIMILAR_HIGH,
  );
  const defaultRatioUsed = usable.length < MIN_FORECAST_SAMPLE;
  const { median, upper } = defaultRatioUsed ? { median: DEFAULT_RATIO_MEDIAN, upper: DEFAULT_RATIO_UPPER } : medianAndUpper(usable.map((h) => h.entrants / h.subscribers30m));
  const expectedUpper = Math.round(input.subscribers * upper);
  return {
    id: input.id,
    eventId: input.eventId,
    computedAtMs: input.nowMs,
    trigger: input.trigger,
    subscribers: input.subscribers,
    ratioMedian: median,
    ratioUpper: upper,
    sampleCount: usable.length,
    expectedMedian: Math.round(input.subscribers * median),
    expectedUpper,
    suggestedScale: suggestedScaleOf(expectedUpper),
  };
}

/** 저장한 줄에 지금 규모를 붙여 응답으로 만든다. 기본 비율 여부는 표본 수로 정한다 */
export function forecastView(r: ForecastRecord, currentScale: ShowScale | null): DemandForecast {
  return {
    eventId: r.eventId,
    computedAt: new Date(r.computedAtMs).toISOString(),
    trigger: r.trigger,
    subscribers: r.subscribers,
    ratioMedian: r.ratioMedian,
    ratioUpper: r.ratioUpper,
    sampleCount: r.sampleCount,
    defaultRatioUsed: r.sampleCount < MIN_FORECAST_SAMPLE,
    expectedMedian: r.expectedMedian,
    expectedUpper: r.expectedUpper,
    suggestedScale: r.suggestedScale,
    currentScale,
    raiseSuggested: currentScale !== null && scaleRank(r.suggestedScale) > scaleRank(currentScale),
  };
}

/** 화면 조회가 새 줄을 쓰는 간격 10분 [가정](ADR-0416 결정 3) */
export const SALE_REVIEW_RECORD_GAP_MS = 10 * 60_000;
/** T-30분 계기: 오픈 30분 전부터 오픈 전까지(ADR-0078 '다시 계산') */
export const T_MINUS_30_MS = 30 * 60_000;
/** 매일 다시 계산 대상: 오픈이 30일 [가정] 안에 남은 승인 회차 */
export const DAILY_HORIZON_MS = 30 * 24 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

/** 가장 최근 09:00 KST 경계(09:00 KST = 00:00 UTC). DAILY는 이 경계 뒤 회차마다 한 줄 */
export function dailyBoundaryMs(nowMs: number): number {
  return Math.floor(nowMs / DAY_MS) * DAY_MS;
}

/** 분석 수집 파일 한 줄(docs/features/analytics.md §3.2 brz_ops_forecast). 계정·자유 텍스트 없음 */
export function intakeRowOf(r: ForecastRecord): Record<string, string | number> {
  return {
    event_id: r.eventId,
    computed_at: new Date(r.computedAtMs).toISOString(),
    basis: r.trigger,
    subscriptions: r.subscribers,
    ratio_median: r.ratioMedian,
    ratio_upper: r.ratioUpper,
    past_rounds: r.sampleCount,
    expected_median: r.expectedMedian,
    expected_upper: r.expectedUpper,
    proposed_tier: r.suggestedScale,
  };
}
