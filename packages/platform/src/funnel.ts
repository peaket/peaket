// 퍼널 단계 카운터(docs/observability.md §5 '처리량 급감 신호', ADR-0070, OPS-140, 계획 docs/review/plans/F-01-11-s4.md §3.1).
// funnel_stage_total{event_id, stage}는 네 서비스가 자기 단계만 센다(queue admitted, purchase first_hold·payment_accepted,
// payment approved, ticket issued). 처리량 급감 경보(deploy/platform/observability/alerts/ops-140.yaml)가 앞뒤 단계 비율로 읽는다.
// - event_id는 진행 중 온세일만 라벨에 싣는다(§8 허용 라벨): 마지막으로 센 뒤 expireAfterMs가 지난 회차의 시계열은 지운다
// - 0으로 미리 만들지 않는다. 다음 단계 시계열이 없을 때의 빈자리는 규칙이 앞 단계의 0배로 메운다
// - count는 던지지 않는다(셈이 본 흐름을 바꾸지 않는다)
import { Counter, type Registry } from '@prometheus-io/client';

/** 정본 §5 481행의 다섯 단계(차례 그대로) */
export const FUNNEL_STAGES = ['admitted', 'first_hold', 'payment_accepted', 'approved', 'issued'] as const;
export type FunnelStage = (typeof FUNNEL_STAGES)[number];

/** 마지막으로 센 뒤 이만큼 지나면 그 회차의 시계열을 지운다([가정] 24시간, 계획 §7 5) */
export const FUNNEL_SERIES_EXPIRE_MS = 86_400_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface FunnelStageSignalsOptions {
  /** 이 서비스가 세는 단계. 밖의 단계는 세지 않는다 */
  stages: readonly FunnelStage[];
  /** 벽시계(ms). 기본 Date.now */
  now?: () => number;
  /** 시계열 지우기 간격(ms). 기본 FUNNEL_SERIES_EXPIRE_MS */
  expireAfterMs?: number;
}

/** 퍼널 단계 카운터. 이 서비스가 세는 단계만 세고, 마지막 셈 뒤 expireAfterMs가 지난 회차의 시계열은 지운다 */
export class FunnelStageSignals {
  readonly #stages: ReadonlySet<string>;
  readonly #now: () => number;
  readonly #expireAfterMs: number;
  /** 회차마다 마지막으로 센 시각(ms) */
  readonly #lastCounted = new Map<string, number>();
  readonly #counter: Counter<'event_id' | 'stage'>;

  constructor(o: FunnelStageSignalsOptions) {
    this.#stages = new Set(o.stages);
    this.#now = o.now ?? Date.now;
    this.#expireAfterMs = o.expireAfterMs ?? FUNNEL_SERIES_EXPIRE_MS;
    const sweep = (): void => this.#sweep();
    this.#counter = new Counter({
      name: 'funnel_stage_total',
      help: '퍼널 단계(admitted·first_hold·payment_accepted·approved·issued) 수. 구매 세션·주문마다 처음 한 번 센다(docs/observability.md §5 처리량 급감 신호)',
      labelNames: ['event_id', 'stage'] as const,
      registers: [],
      // 긁을 때마다 만료된 회차를 지운다(지우기 타이머를 따로 두지 않는다)
      collect: sweep,
    });
  }

  register(registry: Registry): this {
    registry.registerMetric(this.#counter);
    return this;
  }

  /** funnel_stage_total{event_id, stage}를 1 올린다. 던지지 않는다 */
  count(eventId: string, stage: FunnelStage): void {
    try {
      this.#sweep();
      if (typeof eventId !== 'string' || !UUID.test(eventId) || !this.#stages.has(stage)) return;
      this.#counter.inc({ event_id: eventId, stage });
      this.#lastCounted.set(eventId, this.#now());
    } catch {
      // 셈은 본 흐름을 바꾸지 않는다
    }
  }

  /** 마지막 셈 뒤 expireAfterMs가 지난 회차의 시계열을 지운다 */
  #sweep(): void {
    const now = this.#now();
    for (const [eventId, last] of this.#lastCounted) {
      if (now - last < this.#expireAfterMs) continue;
      for (const stage of this.#stages) this.#counter.remove({ event_id: eventId, stage });
      this.#lastCounted.delete(eventId);
    }
  }
}
