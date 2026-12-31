// 회차의 단계별 정상 범위(docs/features/forensic-replay.md §3.4·§4.1, FX-T25).
// 여정마다 단계의 첫 시각을 잡고, 바로 앞 단계와의 차를 걸린 시간으로 본다. 대기열 진입은 판매 시작부터 잰다.
// 사람 단위 값을 남기지 않는다. 단계마다 백분위 셋과 여정 수만 낸다.
import type { ClusterStep } from './cluster.js';

export const JOURNEY_STEPS = ['QUEUE_ENTER', 'ADMIT', 'HOLD_TRY', 'PAY_TRY', 'SALE'] as const;
export type JourneyStep = (typeof JOURNEY_STEPS)[number];

/** 여정이 이보다 적은 단계는 백분위를 내지 않는다 [가정] */
export const BASELINE_MIN_JOURNEYS = 100;

export interface StepBaseline {
  step: JourneyStep;
  journeyCount: number;
  /** 밀리초. 여정이 모자라면 셋 다 null이다 */
  p1Ms: number | null;
  p50Ms: number | null;
  p99Ms: number | null;
}

type FirstTimes = Partial<Record<JourneyStep, number>>;

const isJourneyStep = (step: string): step is JourneyStep => (JOURNEY_STEPS as readonly string[]).includes(step);

function firstTimesByJourney(steps: readonly ClusterStep[]): Map<string, FirstTimes> {
  const journeys = new Map<string, FirstTimes>();
  for (const s of steps) {
    if (!s.journeyId || !isJourneyStep(s.step)) continue;
    const times = journeys.get(s.journeyId) ?? {};
    if (times[s.step] === undefined || s.ts < times[s.step]!) times[s.step] = s.ts;
    journeys.set(s.journeyId, times);
  }
  return journeys;
}

/** 앞 단계 기록이 없으면 걸린 시간을 알 수 없다 */
function tookMs(times: FirstTimes, index: number, saleStartMs: number): number | undefined {
  const at = times[JOURNEY_STEPS[index]!];
  const from = index === 0 ? saleStartMs : times[JOURNEY_STEPS[index - 1]!];
  return at === undefined || from === undefined ? undefined : at - from;
}

/** 오름차순 목록의 ceil(p/100 × n)번째 값(1부터 센다) */
const percentile = (sorted: readonly number[], p: number): number => sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!;

export function stepBaselines(steps: readonly ClusterStep[], saleStartMs: number): StepBaseline[] {
  const journeys = [...firstTimesByJourney(steps).values()];
  return JOURNEY_STEPS.map((step, index) => {
    const took = journeys
      .map((times) => tookMs(times, index, saleStartMs))
      .filter((ms): ms is number => ms !== undefined)
      .sort((a, b) => a - b);
    const enough = took.length >= BASELINE_MIN_JOURNEYS;
    return {
      step,
      journeyCount: took.length,
      p1Ms: enough ? percentile(took, 1) : null,
      p50Ms: enough ? percentile(took, 50) : null,
      p99Ms: enough ? percentile(took, 99) : null,
    };
  });
}
