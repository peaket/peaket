// T=0·판매 중 탭 지표 위젯의 Prometheus 원천(SCR-029, d5 §7.2 '위젯의 연결 판단' 표).
// 가짜는 Prometheus 즉시 쿼리 하나다. 식이 실제 Prometheus에서 도는지는 Docker 확인 목록에 있고, 여기서는 지표 이름이 그 지표를 내는 코드에 있는지까지 본다.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  BOARD_PARTS,
  DIAGNOSTICS_PARTS,
  FUNNEL_WIDGET_STAGES,
  HISTORY_PARTS,
  HISTORY_STEP_SECONDS,
  PrometheusBoardSource,
  PrometheusDiagnosticsSource,
  WidgetSourceUnavailable,
  WidgetValue,
  type WidgetKey,
} from '../src/modules/live/index.js';

const EVENT = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const NOW = Date.parse('2026-12-29T01:00:00.000Z');
const q = { eventId: EVENT, nowMs: NOW };
const KEYS = Object.keys(BOARD_PARTS) as (keyof typeof BOARD_PARTS)[];

/** 칸 이름 → 값으로 답하는 Prometheus. 없는 칸은 시계열이 없는 것이다 */
const promOf = (values: Record<string, string>) => ({ range: async () => [], instant: async () => Object.entries(values).map(([part, v]) => ({ metric: { part }, value: [NOW / 1000, v] as [number, string] })) });
const read = async (key: WidgetKey, values: Record<string, string>) => {
  const v = await new PrometheusBoardSource(promOf(values)).read(key, q);
  // 계약 모양이 아니면 흐름·조회가 칸을 버린다
  expect(WidgetValue.parse(v)).toEqual(v);
  return v;
};

test('SCR-029 퍼널은 앞 단계 대비 비율과 기준선을 싣고, 받지 못한 단계와 앞 단계가 0건인 비율은 0이 아니라 null이다', async () => {
  const v = await read('purchase-funnel.summary', { admitted: '1000', first_hold: '700', payment_accepted: '0', approved: '0', baseline_first_hold: '0.82' });
  expect(v).toMatchObject({
    stages: [
      { stage: 'admitted', count: 1000, ratio: null, baseline: null },
      { stage: 'first_hold', count: 700, ratio: 0.7, baseline: 0.82 },
      { stage: 'payment_accepted', count: 0, ratio: 0, baseline: null },
      { stage: 'approved', count: 0, ratio: null, baseline: null },
      { stage: 'issued', count: null, ratio: null, baseline: null },
    ],
  });
});

test('SCR-029 요청이 없으면 p99·오류율은 null이고 초당 0건은 0으로 남는다', async () => {
  expect(await read('purchase-seat-hold.summary', { perSecond: '0', p99Seconds: 'NaN' })).toMatchObject({ perSecond: 0, p99Seconds: null, errorRatio: null });
});

test('SCR-029 창 끝을 늘려 셈한 소수 건수는 올림해, 차례 전 입장 한 건이 0건으로 보이지 않는다', async () => {
  expect(await read('queue-order.summary', { beforeTurnCount: '0.4', systemFailedCount: '0', userExpiredCount: '12.0000000001' })).toMatchObject({ beforeTurnCount: 1, systemFailedCount: 0, userExpiredCount: 12, etaRatioP90: null });
});

test('SCR-029 CDN이 없는 환경은 지표가 있어도 CDN 칸을 싣지 않고, 제공자마다 부른 수와 실패를 따로 싣는다', async () => {
  const source = new PrometheusBoardSource(promOf({ hitRatio: '0.9', cdnPerSecond: '10', originPerSecond: '3', mirrorFailedCount: '0' }), { hasCdn: false });
  expect(WidgetValue.parse(await source.read('queue-cdn-edge.summary', q))).toMatchObject({ hasCdn: false, hitRatio: null, cdnPerSecond: null, originPerSecond: 3, mirrorFailedCount: 0 });
  expect(await read('queue-cdn-edge.summary', { hitRatio: '0.9' })).toMatchObject({ hasCdn: true, hitRatio: 0.9, cdnPerSecond: null });
  expect(await read('providers.summary', { 'calls_human-check': '20', 'failed_human-check': '0.3', 'p99_human-check': '0.2', 'calls_identity-provider': '0', 'failed_identity-provider': '0', 'p99_identity-provider': 'NaN' })).toMatchObject({
    providers: [
      { provider: 'identity-provider', callCount: 0, failedCount: 0, p99Seconds: null },
      { provider: 'human-check', callCount: 20, failedCount: 1, p99Seconds: 0.2 },
    ],
  });
});

test('SCR-029 그래프의 지난 값은 위젯 조회에만 싣고, 값이 없던 때는 0이 아니라 null이며, 읽지 못해도 지금 값은 준다', async () => {
  const range = { fromMs: NOW - 4 * HISTORY_STEP_SECONDS * 1_000, toMs: NOW };
  const at = (step: number) => range.fromMs / 1_000 + step * HISTORY_STEP_SECONDS;
  const asked: string[] = [];
  const prom = (answer: () => Promise<{ metric: Record<string, string>; values: [number, string][] }[]>) => ({
    ...promOf({ perSecond: '3' }),
    range: async (query: string) => {
      asked.push(query);
      return answer();
    },
  });
  const drawn = prom(async () => [
    { metric: { part: 'perSecond' }, values: [[at(0), '1'], [at(1), '2'], [at(4), '3']] },
    { metric: { part: 'p99Seconds' }, values: [[at(1), 'NaN'], [at(2), '0.04']] },
  ]);
  const v = WidgetValue.parse(await new PrometheusBoardSource(drawn).read('purchase-seat-hold.summary', { ...q, range }));
  expect(v).toMatchObject({ history: { from: new Date(range.fromMs).toISOString(), stepSeconds: 15, lines: { perSecond: [1, 2, null, null, 3], p99Seconds: [null, null, 0.04, null, null] } } });
  expect(await new PrometheusBoardSource(drawn).read('purchase-seat-hold.summary', q)).not.toHaveProperty('history');
  expect(asked).toHaveLength(1);
  const broken = prom(async () => {
    throw new WidgetSourceUnavailable('range');
  });
  const now = await new PrometheusBoardSource(broken).read('purchase-seat-hold.summary', { ...q, range });
  expect(now).toMatchObject({ perSecond: 3 });
  expect(now).not.toHaveProperty('history');
});

test('SCR-029 그래프로 그리는 칸은 모두 그 위젯의 식과 값에 있다(화면이 흐름의 값으로 선을 잇는다)', async () => {
  for (const [key, names] of Object.entries(HISTORY_PARTS) as [keyof typeof BOARD_PARTS, string[]][]) {
    const value = await read(key, {});
    for (const name of names) {
      expect(BOARD_PARTS[key](EVENT), `${key} ${name}`).toHaveProperty(name);
      expect(value, `${key} ${name}`).toHaveProperty(name);
    }
  }
});

test('SCR-029 회차가 없거나 UUID가 아니면 묻지 않고 원천 실패다(회차 ID는 식 안에 들어간다)', async () => {
  let asked = 0;
  const source = new PrometheusBoardSource({
    range: async () => [],
    instant: async () => {
      asked += 1;
      return [];
    },
  });
  for (const eventId of [null, 'x"} or up{a="']) await expect(source.read('purchase-funnel.summary', { eventId, nowMs: NOW })).rejects.toBeInstanceOf(WidgetSourceUnavailable);
  expect(asked).toBe(0);
});

test('SCR-029 진단 힌트는 쿼리 통계를 받지 못하면 빈 목록이 아니라 null이고, 받으면 DB 시간을 많이 쓴 차례로 평균을 싣는다', async () => {
  const answer = (rows: { seconds: [string, string][]; calls: [string, string][] }, parts: Record<string, string>) => ({
    instant: async (query: string) => {
      const stats = (list: [string, string][]) => list.map(([queryid, v]) => ({ metric: { datname: 'purchase', queryid }, value: [NOW / 1000, v] as [number, string] }));
      if (query.includes('pg_stat_statements_calls_total')) return stats(rows.calls);
      if (query.includes('pg_stat_statements_seconds_total')) return stats(rows.seconds);
      return Object.entries(parts).map(([part, v]) => ({ metric: { part }, value: [NOW / 1000, v] as [number, string] }));
    },
  });
  const readDiagnostics = async (...args: Parameters<typeof answer>) => WidgetValue.parse(await new PrometheusDiagnosticsSource(answer(...args)).read('ops-diagnostics.summary', q));
  expect(await readDiagnostics({ seconds: [], calls: [] }, {})).toMatchObject({ rumInpP75Ms: null, rumLcpP75Ms: null, slowQueries: null, network: 'unknown' });
  expect(
    await readDiagnostics({ seconds: [['1', '2'], ['2', '9']], calls: [['1', '100'], ['2', '300']] }, { inp: '0.168', lcp: '1.9', listenOverflows: '0', retransRatio: '0.001' }),
  ).toMatchObject({
    rumInpP75Ms: 168,
    rumLcpP75Ms: 1900,
    slowQueries: [
      { queryId: '2', db: 'purchase', calls: 300, meanMs: 30, maxMs: null },
      { queryId: '1', db: 'purchase', calls: 100, meanMs: 20, maxMs: null },
    ],
    network: 'ok',
  });
  expect(await readDiagnostics({ seconds: [], calls: [] }, { listenOverflows: '3' })).toMatchObject({ network: 'warn' });
});

test('SCR-029 식이 읽는 지표와 퍼널 단계는 그 지표를 내는 코드에 있다', () => {
  const source = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
  const emitters = [
    'packages/platform/src/metrics.ts',
    'packages/platform/src/funnel.ts',
    'services/queue-svc/src/modules/admission/adapters/prom-admission-signals.ts',
    'services/queue-svc/src/modules/verification/adapters/prom-verification-signals.ts',
    'services/queue-svc/src/modules/state/adapters/prom-state-mirror-signals.ts',
    'services/admission-ctrl/src/modules/leader/application/leader-metrics.ts',
    'services/trust-svc/src/modules/scoring/adapters/prom-trust-signals.ts',
    'services/payment-svc/src/modules/payment/adapters/prom-payment-resolution-signals.ts',
    'services/ops-svc/src/modules/funnel-baseline/adapters/prom-baseline-gauge.ts',
  ].map(source).join('\n');
  const rules = source('deploy/platform/observability/rules/slo-onsale.yaml');
  const exprs = KEYS.flatMap((key) => Object.values(BOARD_PARTS[key](EVENT)));
  const names = new Set(exprs.flatMap((expr) => expr.match(/\b(?:[a-z]+_[a-z0-9_]+|peaket:[a-z0-9_:]+)(?=[[{])/g) ?? []));
  expect(names.size).toBeGreaterThan(8);
  // CDN 지표는 CloudWatch 내보내기가 만들어 저장소에 이름이 없다(exporters/yace.yaml, INF-020)
  for (const name of [...names].filter((n) => !n.startsWith('aws_cloudfront_') && n !== 'cdn_quota_utilization_ratio')) {
    const base = name.replace(/_(bucket|count)$/, '');
    if (name.startsWith('peaket:')) expect(rules, name).toContain(`record: ${name}\n`);
    else expect(emitters, name).toMatch(new RegExp(`name: '${base}'`));
  }
  const rum = source('services/telemetry-ingest/src/metrics.ts');
  for (const name of ['rum_inp_seconds', 'rum_lcp_seconds']) {
    expect(Object.values(DIAGNOSTICS_PARTS).join('\n')).toContain(`${name}_bucket{app="web"}`);
    expect(rum).toContain(`'${name}'`);
  }
  expect(source('packages/platform/src/funnel.ts')).toContain(`FUNNEL_STAGES = [${FUNNEL_WIDGET_STAGES.map((s) => `'${s}'`).join(', ')}]`);
});
