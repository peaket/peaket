// 28일 남은 예산을 Mimir raw 테넌트에서 읽는다(docs/observability.md §8 지표 출처 표). 규칙은 deploy/platform/observability/mimir/rules/slo-budget28d.yaml이다.
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import type { BudgetSource, RemainingBudgets } from '../budget.js';

const TIMEOUT_MS = 5_000;
/** 15분보다 낡은 값은 결과에 나오지 않는다(observability §4 POL-022 표 [가정]) */
const QUERY = 'min by (journey) (last_over_time(slo:error_budget_remaining:ratio28d[15m]))';

interface Sample {
  readonly metric?: { readonly journey?: string };
  readonly value?: readonly [number, string];
}

export class MimirBudgetSource implements BudgetSource {
  constructor(private readonly http: Pick<ExternalHttpClient, 'request'>) {}

  static fromUrl(baseUrl: string): MimirBudgetSource {
    return new MimirBudgetSource(createExternalHttpClient({ provider: 'mimir', baseUrl, timeoutCapMs: TIMEOUT_MS }));
  }

  async read(nowMs: number): Promise<RemainingBudgets> {
    const res = await this.http.request({ method: 'GET', path: '/api/v1/query', query: { query: QUERY, time: nowMs / 1000 }, headers: { 'x-scope-orgid': 'raw' } });
    if (!res.ok) throw new Error(`Mimir가 ${res.status}로 답했습니다`);
    const body = (await res.json()) as { status?: string; data?: { result?: unknown } };
    if (body.status !== 'success' || !Array.isArray(body.data?.result)) throw new Error('Mimir 응답의 모양이 다릅니다');
    const budgets: Record<string, number> = {};
    for (const { metric, value } of body.data.result as Sample[]) {
      const remaining = Number(value?.[1]);
      // 28일 동안 요청이 없던 여정은 0 ÷ 0이라 NaN이다. 쓴 예산이 없으므로 넘긴다
      if (metric?.journey && Number.isFinite(remaining)) budgets[metric.journey] = remaining;
    }
    if (Object.keys(budgets).length === 0) throw new Error('15분 안에 계산한 남은 예산이 없습니다');
    return budgets;
  }
}
