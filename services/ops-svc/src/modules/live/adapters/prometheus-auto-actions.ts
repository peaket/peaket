// '걸린 자동 조치'의 원천(d5 §7.2, docs/architecture.md §5 '상태가 남는 자동 조치와 끝내는 조건', ADR-0653).
// 조치를 하는 서비스가 상태를 게이지로 낸다. 값이 0보다 크면 걸린 것이다. 걸린 시각과 풀린 시각도 그 게이지의 지난 값에서 읽어,
// 어느 파드가 답해도 같고 ops-svc가 다시 떠도 잃지 않는다. 자동 증액 멈춤만 대기열 Redis의 제어 상태에서 읽는다.
import { ctlKeyOf } from '../domain/control.js';
import { WidgetSourceUnavailable, type ControlReader, type WidgetReadQuery, type WidgetSource } from '../domain/ports.js';
import { AUTO_ACTION_NAMES, type AutoActionName, type OpsAutoActionsList, type WidgetKey, type WidgetValue } from '../domain/widgets.js';
import type { z } from 'zod';
import type { PrometheusQuery } from './prometheus-judgement-sources.js';

type AutoAction = z.output<typeof OpsAutoActionsList>['actions'][number];
type GaugeAction = Exclude<AutoActionName, 'budget-hold'>;

/** 상태 게이지와 대상이 든 이름표. 식의 값이 0보다 크면 걸린 것이다 */
export const AUTO_ACTION_GAUGES: Record<GaugeAction, { readonly expr: string; readonly targetLabel?: string }> = {
  'payment-entry-pause': { expr: 'max by (pg) (payment_new_entry_pause_stage)', targetLabel: 'pg' },
  'pg-circuit-open': { expr: 'max by (pg) (payment_pg_circuit_open)', targetLabel: 'pg' },
  'pg-limit-lowered': { expr: '100 - min by (pg) (payment_pg_limit_ratio)', targetLabel: 'pg' },
  'dependency-circuit-open': { expr: 'max by (dependency) (circuit_breaker_state)', targetLabel: 'dependency' },
  'rt-fallback': { expr: 'max(rt_degraded)' },
  'held-events': { expr: 'sum by (topic) (max by (service, topic) (consumer_held_events))', targetLabel: 'topic' },
};

/** 다시 계산하는 간격 15초 [가정](d5 §7.2 '출처와 갱신') */
export const AUTO_ACTION_REFRESH_MS = 15_000;
/** 걸린 시각을 찾아 되돌아보는 창. 이보다 오래 걸려 있으면 시작 시각을 모른다고 한다 */
const SINCE_WINDOW = '6h';
/** 풀린 조치를 보이는 시간 10분 [가정](d5 §7.2 '자동 조치 최근 풀림') */
const CLEARED_WINDOW = '10m';
const STEP = '15s';

type Part = 'now' | 'last_idle' | 'last_active';

function partOf(action: GaugeAction, part: Part): string {
  const { expr, targetLabel } = AUTO_ACTION_GAUGES[action];
  const value = {
    now: expr,
    last_idle: `max_over_time(timestamp((${expr}) <= 0)[${SINCE_WINDOW}:${STEP}])`,
    last_active: `max_over_time(timestamp((${expr}) > 0)[${CLEARED_WINDOW}:${STEP}])`,
  }[part];
  const withTarget = targetLabel ? `label_replace(${value}, "target", "$1", "${targetLabel}", "(.*)")` : value;
  return `label_replace(label_replace(${withTarget}, "action", "${action}", "", ""), "part", "${part}", "", "")`;
}

const GAUGE_ACTIONS = AUTO_ACTION_NAMES.filter((name): name is GaugeAction => name !== 'budget-hold');
/** 조치마다 지금 값·마지막으로 쉬던 때·마지막으로 걸려 있던 때를 한 쿼리로 묻는다 */
export const AUTO_ACTION_QUERY = GAUGE_ACTIONS.flatMap((action) => (['now', 'last_idle', 'last_active'] as const).map((part) => partOf(action, part))).join(' or ');

type Sample = Awaited<ReturnType<PrometheusQuery['instant']>>[number];

const isoOfSeconds = (seconds: number | undefined): string | null => (seconds !== undefined && Number.isFinite(seconds) ? new Date(seconds * 1_000).toISOString() : null);

/** 쿼리 답을 조치 목록으로. 걸린 것과, 창 안에 풀린 것만 남긴다 */
export function autoActionsOf(samples: readonly Sample[]): AutoAction[] {
  const byAction = new Map<string, { action: GaugeAction; target: string | null; values: Partial<Record<Part, number>> }>();
  for (const { metric, value } of samples) {
    const action = GAUGE_ACTIONS.find((name) => name === metric.action);
    if (!action) continue;
    const target = metric.target || null;
    const key = `${action}\u0000${target ?? ''}`;
    const entry = byAction.get(key) ?? { action, target, values: {} };
    entry.values[metric.part as Part] = Number(value?.[1]);
    byAction.set(key, entry);
  }
  return [...byAction.values()].flatMap(({ action, target, values }): AutoAction[] => {
    if ((values.now ?? 0) > 0) return [{ action, target, state: 'active', since: isoOfSeconds(values.last_idle), clearedAt: null, level: values.now! }];
    if (values.last_active === undefined) return [];
    return [{ action, target, state: 'cleared', since: null, clearedAt: isoOfSeconds(values.last_active), level: null }];
  });
}

export class AutoActionSource implements WidgetSource {
  readonly keys: readonly WidgetKey[] = ['ops-auto-actions.list'];
  #gauges: { readonly until: number; readonly actions: Promise<AutoAction[]> } | undefined;

  constructor(
    private readonly prom: Pick<PrometheusQuery, 'instant'>,
    /** 자동 증액 멈춤의 원천. 대기열 Redis를 잇지 않은 조립이면 그 조치만 빠진다 */
    private readonly control?: Pick<ControlReader, 'hash'>,
  ) {}

  async read(_key: WidgetKey, q: WidgetReadQuery): Promise<WidgetValue> {
    const [hold, gauges] = await Promise.all([this.#budgetHold(q.eventId), this.#gaugeActions(q.nowMs)]);
    return { widgetKey: 'ops-auto-actions.list', source: 'prometheus', at: new Date(q.nowMs).toISOString(), eventId: q.eventId, actions: [...hold, ...gauges] };
  }

  /** 게이지는 회차와 관계없어 모든 화면이 한 번 읽은 답을 나눠 쓴다. 실패한 답도 다음 간격까지 다시 묻지 않는다 */
  #gaugeActions(nowMs: number): Promise<AutoAction[]> {
    if (!this.#gauges || nowMs >= this.#gauges.until) this.#gauges = { until: nowMs + AUTO_ACTION_REFRESH_MS, actions: this.prom.instant(AUTO_ACTION_QUERY, nowMs).then(autoActionsOf) };
    return this.#gauges.actions;
  }

  async #budgetHold(eventId: string | null): Promise<AutoAction[]> {
    if (!this.control || eventId === null) return [];
    let fields: Record<string, string> | undefined;
    try {
      fields = await this.control.hash(ctlKeyOf(eventId.toLowerCase()));
    } catch (err) {
      throw new WidgetSourceUnavailable(err instanceof Error ? err.name : 'control');
    }
    const heldAtMs = Number(fields?.budgetHoldAt);
    if (!Number.isSafeInteger(heldAtMs) || heldAtMs <= 0) return [];
    return [{ action: 'budget-hold', target: null, state: 'active', since: new Date(heldAtMs).toISOString(), clearedAt: null, level: null }];
  }
}
