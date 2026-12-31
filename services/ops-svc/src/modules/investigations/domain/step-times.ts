// 사건 계정의 단계 시각표를 만드는 순수 계산(docs/features/forensic-replay.md §2.3·§4.1, FX-T25, ADR-0702).
// 읽은 단계 사건에서 계정마다 보일 여정 하나를 고르고, 걸린 시간·<빠름>·<같은 때>를 붙인다.

export const JOURNEY_STEPS = ['QUEUE_ENTER', 'ADMIT', 'HOLD_TRY', 'PAY_TRY', 'SALE'] as const;
export type JourneyStep = (typeof JOURNEY_STEPS)[number];

/** 한 응답에 싣는 계정 수 [가정]. 연결 그래프처럼 화면이 다룰 수 있는 만큼만 준다 */
export const STEP_TIMES_ACCOUNT_LIMIT = 200;
/** 같은 때로 보는 창 [가정]. 후보 규칙 R2의 지금 값과 같다 */
export const TOGETHER_WINDOW_MS = 200;

export interface JourneyEvent {
  readonly accountId: string;
  readonly journeyId: string;
  readonly step: JourneyStep;
  readonly atMs: number;
  readonly result: string | null;
}

export interface BehaviorSummary {
  readonly journeyId: string;
  readonly screen: string;
  readonly atMs: number;
  readonly windowMs: number;
  readonly pointerMoves: number;
  readonly pointerEntropy: number | null;
  readonly inputIntervalMeanMs: number;
  readonly inputIntervalStdMs: number;
  readonly scrollEvents: number;
}

/** 회차의 단계별 정상 범위. 여정이 모자란 단계는 백분위가 null이다 */
export interface StepBaseline {
  readonly step: JourneyStep;
  readonly journeyCount: number;
  readonly p1Ms: number | null;
  readonly p50Ms: number | null;
  readonly p99Ms: number | null;
}

/** 조사 저장소의 단계 기록. 고정한 시각까지 적재된 것만 읽는다 */
export interface StepTimeSource {
  events(scope: { eventId: string; accountIds: readonly string[]; frozenAtMs: number }): Promise<readonly JourneyEvent[]>;
  behaviors(scope: { eventId: string; journeyIds: readonly string[]; frozenAtMs: number }): Promise<readonly BehaviorSummary[]>;
}

export interface StepTime {
  readonly step: JourneyStep;
  /** 판매 시작 기준 밀리초 */
  readonly atMs: number;
  readonly tookMs: number | null;
  readonly fast: boolean;
  readonly togetherCount: number;
}

export interface AccountStepTimes {
  readonly accountId: string;
  readonly journeyCount: number;
  readonly steps: readonly StepTime[];
}

type FirstTimes = Partial<Record<JourneyStep, number>>;

export function journeysOf(events: readonly JourneyEvent[]): JourneyEvent[][] {
  const journeys = new Map<string, JourneyEvent[]>();
  for (const e of events) journeys.set(e.journeyId, [...(journeys.get(e.journeyId) ?? []), e]);
  return [...journeys.values()].map((list) => [...list].sort((a, b) => a.atMs - b.atMs || JOURNEY_STEPS.indexOf(a.step) - JOURNEY_STEPS.indexOf(b.step)));
}

function firstTimesOf(journey: readonly JourneyEvent[]): FirstTimes {
  const first: FirstTimes = {};
  for (const e of journey) if (first[e.step] === undefined || e.atMs < first[e.step]!) first[e.step] = e.atMs;
  return first;
}

const furthestStepOf = (times: FirstTimes): number => JOURNEY_STEPS.findLastIndex((step) => times[step] !== undefined);

/** 줄에 보일 여정: 가장 뒤 단계까지 간 것 가운데 그 단계가 가장 이른 것. 판매까지 간 여정이 있으면 늘 그 가운데서 고른다 */
function representativeOf(journeys: readonly FirstTimes[]): FirstTimes {
  return journeys.reduce((best, times) => {
    const [a, b] = [furthestStepOf(best), furthestStepOf(times)];
    if (a !== b) return b > a ? times : best;
    return times[JOURNEY_STEPS[b]!]! < best[JOURNEY_STEPS[a]!]! ? times : best;
  });
}

/** 정해진 창 안에 함께 든 시각의 수. 창은 자리마다 옮겨 보고 가장 많이 겹친 수를 쓴다. 혼자면 0이다 */
export function togetherCounts(times: readonly number[]): number[] {
  const order = times.map((at, index) => ({ at, index })).sort((a, b) => a.at - b.at);
  const counts = times.map(() => 0);
  let end = 0;
  for (let start = 0; start < order.length; start += 1) {
    while (end < order.length && order[end]!.at - order[start]!.at <= TOGETHER_WINDOW_MS) end += 1;
    const size = end - start;
    if (size < 2) continue;
    for (let i = start; i < end; i += 1) counts[order[i]!.index] = Math.max(counts[order[i]!.index]!, size);
  }
  return counts;
}

/** 앞 단계 기록이 없으면 걸린 시간을 알 수 없다 */
function tookMsOf(times: FirstTimes, step: JourneyStep): number | null {
  const index = JOURNEY_STEPS.indexOf(step);
  const from = index === 0 ? 0 : times[JOURNEY_STEPS[index - 1]!];
  return from === undefined ? null : times[step]! - from;
}

/** 시계가 어긋나 음수가 된 시간을 빠르다고 부르지 않는다 */
const isFast = (tookMs: number | null, p1Ms: number | null | undefined): boolean => tookMs !== null && tookMs >= 0 && p1Ms !== null && p1Ms !== undefined && tookMs < p1Ms;

/** 계정마다 한 줄. 첫 좌석 잡기가 이른 차례이고, 좌석을 잡지 않은 계정은 뒤로 간다 */
export function stepTimesOf(o: { accountIds: readonly string[]; events: readonly JourneyEvent[]; baselines: readonly StepBaseline[]; saleStartMs: number }): AccountStepTimes[] {
  const p1Of = new Map(o.baselines.map((b) => [b.step, b.p1Ms]));
  const rows = o.accountIds.map((accountId) => {
    const journeys = journeysOf(o.events.filter((e) => e.accountId === accountId).map((e) => ({ ...e, atMs: e.atMs - o.saleStartMs })));
    return { accountId, journeyCount: journeys.length, times: journeys.length === 0 ? {} : representativeOf(journeys.map(firstTimesOf)) };
  });
  const togetherAt = new Map<string, number>();
  for (const step of JOURNEY_STEPS) {
    const present = rows.filter((r) => r.times[step] !== undefined);
    togetherCounts(present.map((r) => r.times[step]!)).forEach((count, i) => togetherAt.set(`${step}:${present[i]!.accountId}`, count));
  }
  return rows
    .sort((a, b) => (a.times.HOLD_TRY ?? Infinity) - (b.times.HOLD_TRY ?? Infinity) || (a.accountId < b.accountId ? -1 : 1))
    .map(({ accountId, journeyCount, times }) => ({
      accountId,
      journeyCount,
      steps: JOURNEY_STEPS.filter((step) => times[step] !== undefined).map((step) => {
        const tookMs = tookMsOf(times, step);
        return { step, atMs: times[step]!, tookMs, fast: isFast(tookMs, p1Of.get(step)), togetherCount: togetherAt.get(`${step}:${accountId}`) ?? 0 };
      }),
    }));
}
