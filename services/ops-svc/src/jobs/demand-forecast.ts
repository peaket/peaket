// 수요 예측 다시 계산 작업(1분 [가정], ADR-0078 결정 1 '다시 계산', ADR-0416 결정 3).
// 오픈 30분 안 회차에 T_MINUS_30을 한 번, 09:00 KST 뒤 오픈 전 회차에 DAILY를 하루 한 번 남긴다. 한 바퀴씩만 돌고 실패해도 다음 바퀴에 다시 한다.
// 파드 여럿이 함께 돌려도 저장소의 회차 단위 잠금·부분 고유 색인이 한 줄만 남긴다.
import type { PlatformLogger } from '@peaket/platform';
import type { DemandForecasts } from '../modules/demand-forecast/index.js';

export const DEMAND_FORECAST_TICK_MS = 60_000;

export class DemandForecastJob {
  #timer: ReturnType<typeof setInterval> | undefined;
  #running = false;

  constructor(
    private readonly forecasts: Pick<DemandForecasts, 'sweep'>,
    private readonly logger: PlatformLogger,
    private readonly intervalMs = DEMAND_FORECAST_TICK_MS,
  ) {}

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.runOnce(), this.intervalMs);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }

  async runOnce(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      const r = await this.forecasts.sweep();
      if (r.tMinus30 > 0 || r.daily > 0) this.logger.info({ event: 'demand-forecast-recorded', tMinus30: r.tMinus30, daily: r.daily }, '수요 예측 줄을 남겼다');
    } catch (err) {
      this.logger.warn({ event: 'demand-forecast-tick-failed', err: err instanceof Error ? err.name : 'unknown' }, '수요 예측 다시 계산 한 바퀴가 실패했다(다음 바퀴에 다시)');
    } finally {
      this.#running = false;
    }
  }
}
