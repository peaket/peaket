// 명령 4·5 효과와 명령 3·11 정지 구간을 지표 창고에서 읽는 어댑터(C-T33, C-T10 ②, ADR-0678 결정 2·3).
// 식이 진짜 Prometheus에서 셈하는지는 deploy/platform/observability/test/command-metrics.test.yaml(promtool)이 보고, 여기서는 보내는 식이 그 파일과 같은지와 답을 값으로 바꾸는 규칙을 본다.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { ExternalHttpClient } from '@peaket/platform';
import { PrometheusCommandMetrics } from '../src/modules/commands/index.js';

type Request = Parameters<ExternalHttpClient['request']>[0];
type Rows = readonly (readonly [Record<string, string>, number | string])[];
const FROM = Date.parse('2026-12-31T11:00:00.000Z');
const TO = FROM + 10 * 60_000;
const EVENT = '0192f3a4-1111-7abc-8def-0123456789ab';

/** 지표 창고의 HTTP 답만 바꾼다. rowsOf는 (식, 시각)마다의 결과 줄이다 */
function prometheus(rowsOf: (query: string, atSeconds: number) => Rows | undefined) {
  const asked: { query: string; atSeconds: number }[] = [];
  const metrics = new PrometheusCommandMetrics({
    request: async ({ query }: Request) => {
      const at = { query: String(query?.query), atSeconds: Number(query?.time) };
      asked.push(at);
      const rows = rowsOf(at.query, at.atSeconds);
      if (!rows) return new Response('', { status: 503 });
      return Response.json({ status: 'success', data: { result: rows.map(([metric, value]) => ({ metric, value: [at.atSeconds, String(value)] })) } });
    },
  });
  return { metrics, asked };
}
const parts = (values: Record<string, number | string>): Rows => Object.entries(values).map(([part, value]) => [{ part }, value] as const);
const promtoolTest = readFileSync(new URL('../../../deploy/platform/observability/test/command-metrics.test.yaml', import.meta.url), 'utf8');

describe('C-T33 명령 4·5 효과의 원천', () => {
  test('구간 끝 시각에 그 길이만큼 거슬러 묻고, 진입 가운데 추가 검증 비율·통과율·이의 수를 만든다', async () => {
    const { metrics, asked } = prometheus(() => parts({ entries: 200, challenged: 30, judged: 40, passed: 34, objections: 2.1 }));
    expect(await metrics.effect({ fromMs: FROM, toMs: TO })).toEqual({ blockedRatio: 0.15, passRate: 0.85, objections: 3 });
    expect(asked).toHaveLength(1);
    expect(asked[0]!.atSeconds).toBe(TO / 1000);
    expect(asked[0]!.query).toContain('[600s]');
    expect(promtoolTest).toContain(asked[0]!.query);
  });

  test('나눌 수가 없거나 원천이 긁히지 않으면 0이 아니라 null이다', async () => {
    const quiet = prometheus(() => parts({ entries: 0, challenged: 0, judged: 0, passed: 0, objections: 0 }));
    expect(await quiet.metrics.effect({ fromMs: FROM, toMs: TO })).toEqual({ blockedRatio: null, passRate: null, objections: 0 });
    const unscraped = prometheus(() => []);
    expect(await unscraped.metrics.effect({ fromMs: FROM, toMs: TO })).toEqual({ blockedRatio: null, passRate: null, objections: null });
  });

  test('지표 창고가 답하지 않으면 던진다(값이 없는 것과 가른다)', async () => {
    await expect(prometheus(() => undefined).metrics.effect({ fromMs: FROM, toMs: TO })).rejects.toThrow('prometheus-http-503');
  });
});

describe('C-T10 ② 정지 구간의 영향', () => {
  test('정지할 때와 끝의 목표·예산을 견주고, 달라진 회차만 싣는다', async () => {
    const other = '0192f3a4-2222-7abc-8def-0123456789ab';
    const { metrics, asked } = prometheus((query, at) => {
      const isEnd = at === TO / 1000;
      if (query.includes('admission_target')) return [[{ event_id: EVENT }, isEnd ? 1_000 : 1_500], [{ event_id: other }, 833]];
      if (query.includes('onsale_used')) return [[{ journey: 'payment_confirm' }, isEnd ? 9 : 3]];
      if (query.includes('onsale_allowed')) return [[{ journey: 'payment_confirm' }, 12]];
      return parts({ completedPayments: 41.8, preTurnAdmissions: 0, etaRatioP90: 'NaN' });
    });
    expect(await metrics.stopImpact({ type: 'AUTOMATION_STOP', eventIds: [], fromMs: FROM, toMs: TO })).toEqual({
      completedPayments: 42,
      preTurnAdmissions: 0,
      admissionTargets: [{ eventId: EVENT, before: 1_500, after: 1_000 }],
      errorBudget: [{ journey: 'payment_confirm', allowed: 12, usedBefore: 3, usedAfter: 9 }],
    });
    expect(promtoolTest).toContain(asked.find((a) => a.query.includes('completedPayments'))!.query);
  });

  test('회차를 정한 정지는 그 회차의 결제만 센다', async () => {
    const { metrics, asked } = prometheus(() => []);
    await metrics.stopImpact({ type: 'KILL_SWITCH', eventIds: [EVENT], fromMs: FROM, toMs: TO });
    expect(asked.some((a) => a.query.includes(`funnel_stage_total{stage="approved",event_id=~"${EVENT}"}`))).toBe(true);
  });
});
