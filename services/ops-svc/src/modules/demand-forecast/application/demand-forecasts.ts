// 유스케이스: 회차 수요 예측 조회·다시 계산·작업 바퀴(ADR-0078 결정 1, ADR-0416).
// - 조회(openapi getOpsEventDemandForecast): T_MINUS_30 줄이 있으면 그 값을 그대로 준다(R1이 T-30 예측을 덮어쓰지 않는다).
//   없으면 core 구독 수와 골드 비율로 새로 계산하고, 마지막 줄이 10분 [가정] 넘게 지났을 때만 SALE_REVIEW 줄을 남긴다.
// - 작업 바퀴(1분 [가정]): 오픈 30분 안 회차에 T_MINUS_30을 한 번, 09:00 KST 뒤 오픈이 30분~30일 남은 회차에 DAILY를 하루 한 번 남긴다.
//   T_MINUS_30 줄을 남기면 그 회차의 예측 줄 전부를 분석 수집 파일로 쓴다(오픈 알림 신청은 오픈 뒤 지워지므로 이 줄이 원본이다).
// - 비율 원천을 못 읽으면 조회는 503, 작업은 빈 이력(기본 비율)으로 줄을 남긴다(T-30 구독 수를 잃지 않으려고, [가정]).
import { randomUUID } from 'node:crypto';
import { ProblemError } from '@peaket/platform';
import {
  DAILY_HORIZON_MS,
  dailyBoundaryMs,
  forecastRecord,
  forecastView,
  SALE_REVIEW_RECORD_GAP_MS,
  similarRange,
  T_MINUS_30_MS,
  type DemandForecast,
  type ForecastHistoryRow,
  type ForecastRecord,
  type ForecastTrigger,
} from '../domain/demand-forecast.js';
import {
  DemandSourceUnavailable,
  TooManyOnsaleOpens,
  type DemandForecastStore,
  type DemandInputsSource,
  type DemandRatioHistory,
  type ForecastIntake,
  type OnsaleOpensSource,
} from '../domain/ports.js';

export interface DemandForecastsDeps {
  readonly inputs: DemandInputsSource;
  readonly history: DemandRatioHistory;
  readonly store: DemandForecastStore;
  readonly now: () => number;
  readonly intake?: ForecastIntake;
  readonly onsale?: OnsaleOpensSource;
  readonly warn?: (fields: Record<string, unknown>, msg: string) => void;
  readonly newId?: () => string;
}

export interface SweepResult {
  readonly tMinus30: number;
  readonly daily: number;
  readonly failed: number;
}

/** 나눠 물을 때 가장 짧은 구간(1시간). 그보다 짧은데도 넘치면 그 구간을 건너뛴다 */
const MIN_SPLIT_MS = 60 * 60_000;

const notFound = (): ProblemError => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다', detail: '수요 예측 대상 회차가 없습니다' });
const unavailable = (detail: string): ProblemError =>
  new ProblemError({ type: 'dependency-unavailable', status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다', detail, retryAfterSeconds: 5 });

export class DemandForecasts {
  #dailyDoneAt: number | undefined;

  constructor(private readonly deps: DemandForecastsDeps) {}

  /** 조회. 없는 회차 404, 원천 실패 503 */
  async get(eventId: string): Promise<DemandForecast> {
    const id = eventId.toLowerCase();
    const inputs = await this.#inputs(id);
    if (!inputs) throw notFound();
    const last = await this.deps.store.latest(id);
    if (last?.trigger === 'T_MINUS_30') return forecastView(last, inputs.currentScale);
    let history: readonly ForecastHistoryRow[];
    try {
      history = await this.#history(id, inputs.subscribers);
    } catch (e) {
      if (e instanceof DemandSourceUnavailable) throw unavailable('demand-ratio-unavailable');
      throw e;
    }
    const nowMs = this.deps.now();
    const row = this.#row(id, nowMs, 'SALE_REVIEW', inputs.subscribers, history);
    // 마지막 줄이 10분 '안'(10분 미만)이면 쓰지 않는다
    await this.deps.store.recordUnless(row, { sinceMs: nowMs - SALE_REVIEW_RECORD_GAP_MS + 1, sameTrigger: false });
    return forecastView(row, inputs.currentScale);
  }

  /**
   * 작업 계기로 다시 계산해 남긴다. 이미 그 계기 줄이 있으면(T-30은 회차당, DAILY는 경계 뒤) 'exists'.
   * 없는 회차는 'missing'. T_MINUS_30을 남기면 수집 파일을 쓴다.
   */
  async recompute(eventId: string, trigger: 'DAILY' | 'T_MINUS_30'): Promise<'recorded' | 'exists' | 'missing'> {
    const id = eventId.toLowerCase();
    const nowMs = this.deps.now();
    const sinceMs = trigger === 'T_MINUS_30' ? Number.MIN_SAFE_INTEGER : dailyBoundaryMs(nowMs);
    const prior = await this.deps.store.latest(id, trigger);
    if (prior && prior.computedAtMs >= sinceMs) return 'exists';
    const inputs = await this.deps.inputs.inputs(id);
    if (!inputs) return 'missing';
    let history: readonly ForecastHistoryRow[] = [];
    try {
      history = await this.#history(id, inputs.subscribers);
    } catch (e) {
      if (!(e instanceof DemandSourceUnavailable)) throw e;
      this.deps.warn?.({ event: 'demand-ratio-unavailable', trigger }, '비율 원천을 읽지 못해 기본 비율로 예측 줄을 남긴다');
    }
    const row = this.#row(id, nowMs, trigger, inputs.subscribers, history);
    const recorded = await this.deps.store.recordUnless(row, { sinceMs, sameTrigger: true });
    if (!recorded) return 'exists';
    if (trigger === 'T_MINUS_30') await this.#export(id, nowMs);
    return 'recorded';
  }

  /** 작업 한 바퀴. 일정 원천이 없으면 아무것도 하지 않는다 */
  async sweep(): Promise<SweepResult> {
    const onsale = this.deps.onsale;
    if (!onsale) return { tMinus30: 0, daily: 0, failed: 0 };
    const nowMs = this.deps.now();
    let tMinus30 = 0;
    let daily = 0;
    let failed = 0;
    const run = async (eventId: string, trigger: 'DAILY' | 'T_MINUS_30'): Promise<void> => {
      try {
        if ((await this.recompute(eventId, trigger)) === 'recorded') {
          if (trigger === 'T_MINUS_30') tMinus30++;
          else daily++;
        }
      } catch (err) {
        failed++;
        this.deps.warn?.({ event: 'demand-forecast-recompute-failed', trigger, err: err instanceof Error ? err.name : 'unknown' }, '수요 예측 다시 계산이 실패했다(다음 바퀴에 다시)');
      }
    };
    // T-30: 오픈이 지금부터 30분 안인 회차(오픈이 지나면 신청이 지워져 남기지 않는다)
    for (const e of await this.#opens(onsale, nowMs, nowMs + T_MINUS_30_MS)) {
      if (e.opensAtMs > nowMs) await run(e.eventId, 'T_MINUS_30');
    }
    // DAILY: 09:00 KST 경계마다 한 번 훑는다. 한 바퀴를 다 마쳤을 때만 그 경계를 끝낸 것으로 본다
    const boundary = dailyBoundaryMs(nowMs);
    if (this.#dailyDoneAt !== boundary) {
      const failedBefore = failed;
      for (const e of await this.#opens(onsale, nowMs + T_MINUS_30_MS, nowMs + DAILY_HORIZON_MS)) await run(e.eventId, 'DAILY');
      if (failed === failedBefore) this.#dailyDoneAt = boundary;
    }
    return { tMinus30, daily, failed };
  }

  async #inputs(id: string) {
    try {
      return await this.deps.inputs.inputs(id);
    } catch (e) {
      if (e instanceof DemandSourceUnavailable) throw unavailable('demand-inputs-unavailable');
      throw e;
    }
  }

  async #history(eventId: string, subscribers: number): Promise<readonly ForecastHistoryRow[]> {
    const range = similarRange(subscribers);
    if (!range) return [];
    return this.deps.history.similar({ eventId, ...range });
  }

  #row(eventId: string, nowMs: number, trigger: ForecastTrigger, subscribers: number, history: readonly ForecastHistoryRow[]): ForecastRecord {
    return forecastRecord({ id: (this.deps.newId ?? randomUUID)(), eventId, nowMs, trigger, subscribers, history });
  }

  async #export(eventId: string, nowMs: number): Promise<void> {
    if (!this.deps.intake) return;
    try {
      await this.deps.intake.write(eventId, await this.deps.store.listForEvent(eventId), nowMs);
    } catch (err) {
      // 줄은 DB에 남았다. 수집 파일은 사람이 다시 내보낼 수 있다(경고로 알린다)
      this.deps.warn?.({ event: 'demand-forecast-intake-failed', err: err instanceof Error ? err.name : 'unknown' }, '수요 예측 수집 파일을 쓰지 못했다');
    }
  }

  /** 구간의 오픈 일정. 행 상한에 걸리면 반으로 나눠 다시 묻는다 */
  async #opens(onsale: OnsaleOpensSource, fromMs: number, untilMs: number): Promise<readonly { eventId: string; opensAtMs: number }[]> {
    try {
      return await onsale.opensBetween(fromMs, untilMs);
    } catch (e) {
      if (!(e instanceof TooManyOnsaleOpens)) throw e;
      if (untilMs - fromMs <= MIN_SPLIT_MS) {
        this.deps.warn?.({ event: 'demand-forecast-onsale-too-many', fromMs, untilMs }, '한 시간 구간에도 오픈 회차가 넘쳐 건너뛴다');
        return [];
      }
      const mid = fromMs + Math.floor((untilMs - fromMs) / 2);
      return [...(await this.#opens(onsale, fromMs, mid)), ...(await this.#opens(onsale, mid, untilMs))];
    }
  }
}
