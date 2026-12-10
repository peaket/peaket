// 기준선 게이지 funnel_baseline_ratio{event_id, transition}(docs/observability.md §5 483행, OPS-140).
// event_id는 오픈 창 안의 회차만 싣는다(§8 허용 라벨: 진행 중 온세일만). 창에서 빠진 회차는 갱신 작업이 지운다.
import { Gauge, type Registry } from '@peaket/platform';
import { type BaselineGauge, FUNNEL_TRANSITIONS, type FunnelTransition } from '../domain/funnel-baseline.js';

export class PromBaselineGauge implements BaselineGauge {
  readonly #gauge = new Gauge({
    name: 'funnel_baseline_ratio',
    help: '온세일 회차의 퍼널 단계 전환율 기준선(같은 규모 지난 회차 중앙값, 없으면 0.8). 처리량 급감 경보가 읽는다(docs/observability.md §5)',
    labelNames: ['event_id', 'transition'] as const,
    registers: [],
  });

  register(registry: Registry): this {
    registry.registerMetric(this.#gauge);
    return this;
  }

  set(eventId: string, transition: FunnelTransition, ratio: number): void {
    this.#gauge.set({ event_id: eventId, transition }, ratio);
  }

  remove(eventId: string): void {
    for (const transition of FUNNEL_TRANSITIONS) this.#gauge.remove({ event_id: eventId, transition });
  }
}
