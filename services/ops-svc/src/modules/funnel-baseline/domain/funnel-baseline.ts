// 퍼널 기준선(docs/observability.md §5 '처리량 급감 신호' 483행, §13 '데이터 기반 비교 기준선', OPS-140, 계획 docs/review/plans/F-01-11-s4.md §3.3).
// ops-svc가 다가올·진행 중인 온세일 회차마다 같은 규모 지난 회차의 단계 전환율 중앙값을 게이지 funnel_baseline_ratio{event_id, transition}로 낸다.
// 처리량 급감 경보(deploy/platform/observability/alerts/ops-140.yaml)가 '기준선의 절반'을 이 값으로 잰다. 게이지가 없으면 규칙이 기본값 0.8로 메운다.

/** 회차 규모(core 판매 설정 scale = 골드 dim_event.size_grade) */
export type BaselineScale = 'LARGE' | 'MEDIUM' | 'SMALL';

/** 게이지의 transition 값 둘([가정], 계획 §3.3) */
export const FUNNEL_TRANSITIONS = ['admitted_to_first_hold', 'first_hold_to_payment_accepted'] as const;
export type FunnelTransition = (typeof FUNNEL_TRANSITIONS)[number];

/** 골드 stage_conversion의 dim(그 단계까지의 전환율, data/models/metrics/metric_value.sql) → 게이지 transition */
export const TRANSITION_OF_DIM = { first_hold: 'admitted_to_first_hold', payment_accepted: 'first_hold_to_payment_accepted' } as const satisfies Record<string, FunnelTransition>;
export type BaselineDim = keyof typeof TRANSITION_OF_DIM;

/** 비교할 회차가 없을 때의 기준선(정본 §5 483행) */
export const DEFAULT_BASELINE_RATIO = 0.8;
/** 같은 규모 회차가 이보다 적으면 '기준선 없음'(정본 §13) */
export const MIN_BASELINE_EVENTS = 3;
/** 게이지를 다시 맞추는 주기([가정] 60초, 계획 §3.3) */
export const FUNNEL_BASELINE_TICK_MS = 60_000;
/** 오픈 시각이 [지금 − 90분, 지금 + 30분]인 회차만 본다(T-30분 점검부터 온세일 윈도우 T+60분과 여유 30분까지, [가정] 계획 §3.3) */
export const BASELINE_WINDOW_BEFORE_MS = 90 * 60_000;
export const BASELINE_WINDOW_AFTER_MS = 30 * 60_000;

/** core onsale-opens의 한 줄 */
export interface BaselineOnsaleOpen {
  readonly eventId: string;
  readonly opensAtMs: number;
  readonly scale: BaselineScale | null;
}

/** 골드에서 읽은 같은 규모 중앙값 한 줄(dim별). n은 센 회차 수 */
export interface BaselineMedian {
  readonly dim: BaselineDim;
  readonly median: number;
  readonly n: number;
}

export type BaselineRatios = Readonly<Record<FunnelTransition, number>>;

/** 오픈 일정 읽기 포트. core와 같은 반열린 구간 [fromMs, toMs)다 */
export interface OnsaleOpensSource {
  list(fromMs: number, toMs: number): Promise<readonly BaselineOnsaleOpen[]>;
}

/** 같은 규모 기준선 읽기 포트(골드). openDate는 'YYYY-MM-DD'(그 회차의 오픈 날)이고, 그날보다 앞선 730일 안 확정 회차만 센다 */
export interface BaselineSource {
  medians(q: { scale: BaselineScale; openDate: string }): Promise<readonly BaselineMedian[]>;
}

/** 기준선 게이지 포트 */
export interface BaselineGauge {
  set(eventId: string, transition: FunnelTransition, ratio: number): void;
  /** 그 회차의 두 시계열을 지운다 */
  remove(eventId: string): void;
}

/**
 * 전이마다 기준선을 고른다(순수 함수): 그 dim의 줄이 있고 n이 3 이상이며 중앙값이 0~1이면 중앙값, 아니면 기본값 0.8.
 * 두 전이는 따로 고른다
 */
export function chooseBaseline(rows: readonly BaselineMedian[]): BaselineRatios {
  const out: Record<FunnelTransition, number> = { admitted_to_first_hold: DEFAULT_BASELINE_RATIO, first_hold_to_payment_accepted: DEFAULT_BASELINE_RATIO };
  for (const r of rows) {
    const transition = Object.hasOwn(TRANSITION_OF_DIM, r.dim) ? TRANSITION_OF_DIM[r.dim] : undefined;
    if (transition === undefined) continue;
    if (r.n >= MIN_BASELINE_EVENTS && Number.isFinite(r.median) && r.median >= 0 && r.median <= 1) out[transition] = r.median;
  }
  return out;
}

const KST_OFFSET_MS = 9 * 60 * 60_000;

/** 오픈 시각의 한국 날짜. 골드 dim_event.open_date와 같은 뜻이어야 한다(analytics §5.2 '날짜는 한국 시각으로 끊는다') */
export const openDateOf = (opensAtMs: number): string => new Date(opensAtMs + KST_OFFSET_MS).toISOString().slice(0, 10);
