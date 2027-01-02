// 지표 창고(Prometheus)에서 한 시간대의 단계별 요청·실패 합계와 목표를 읽는다(docs/observability.md §4 'SLO 기록 규칙과 원천').
// 5분마다 남는 증가량(agg5m:slo_*:increase5m)을 창만큼 더한다. 28일 남은 예산(slo:error_budget_remaining:ratio28d)과 같은 원천이라 두 화면의 값이 어긋나지 않는다.
import type { PrometheusQuery } from '../../live/index.js';
import type { SloSource, SloWindow } from '../domain/ops-record.js';

export class PrometheusSloSource implements SloSource {
  constructor(private readonly prometheus: Pick<PrometheusQuery, 'instant'>) {}

  async window(fromMs: number, toMs: number): Promise<readonly SloWindow[]> {
    const minutes = Math.round((toMs - fromMs) / 60_000);
    const [requests, errors, budgets] = await Promise.all([
      this.#byJourney(`sum by (journey) (sum_over_time(agg5m:slo_requests:increase5m[${minutes}m]))`, toMs),
      this.#byJourney(`sum by (journey) (sum_over_time(agg5m:slo_errors:increase5m[${minutes}m]))`, toMs),
      this.#byJourney('max by (journey) (peaket:slo_error_budget:ratio)', toMs),
    ]);
    const rows: SloWindow[] = [];
    for (const [journey, n] of requests) {
      const [failures, budget] = [errors.get(journey), budgets.get(journey)];
      // 셋 가운데 하나라도 없으면 그 단계는 모르는 것이다
      if (failures === undefined || budget === undefined) continue;
      // 증가량은 창의 끝을 늘려 셈해 소수가 나온다(Prometheus increase). 건수로 돌린다
      const total = Math.round(n);
      rows.push({ journey, requests: total, errors: Math.min(Math.round(failures), total), target: Number((1 - budget).toFixed(6)) });
    }
    return rows.sort((a, b) => a.journey.localeCompare(b.journey));
  }

  async #byJourney(query: string, atMs: number): Promise<ReadonlyMap<string, number>> {
    const values = new Map<string, number>();
    for (const { metric, value } of await this.prometheus.instant(query, atMs)) {
      const n = Number(value?.[1]);
      if (metric.journey !== undefined && Number.isFinite(n)) values.set(metric.journey, n);
    }
    return values;
  }
}
