// F-07-16-apply-check: 적용 확인의 파드 목록 질의가 Outbox 릴레이 파드를 빼는지 본다
// (F-07-16·LCH-170, ADR-0365 결정 10·15, 계획 docs/review/plans/F-07-16-apply-check.md §4, 시험 F0716A ①~③).
// 정본 값:
// - 파드 목록 질의는 GET /api/v1/query 즉시 질의 `up{app="<서비스>",component!="outbox-relay"} == 1`이고,
//   판 질의는 `control_settings_applied_version{service="<서비스>",key="<설정 키>"}` 그대로다(결정 10·15).
// - Outbox 릴레이 파드는 서비스와 같은 app 이름표로 긁히지만 설정을 받는 서비스 파드가 아니고 판 지표를 내지 않는다.
//   그래서 '판 없음'으로 세지 않고 파드 목록에서 뺀다(계획 §2.3).
// - 거짓 정상 없음: up에 릴레이만 보이면 파드 목록이 비어 UNKNOWN(no-targets)이고,
//   실제 API 파드가 판을 내지 않으면 나간 뒤 30초가 지나 UNCONFIRMED·경보 OPEN이다(결정 10·15).
// 가짜는 바깥 경계 fetch 하나뿐이다. PrometheusSettingsProbe와 nextApplyCheck는 진짜를 쓰고,
// 가짜 fetch는 PromQL 부분집합(app 같음, component 다름)을 읽어 픽스처를 고른다.
// 시험 값은 계획 §4에서 그대로 가져왔다(코드 상수를 가져오지 않는다). 고정 대기·실제 시계는 쓰지 않는다.
import { describe, expect, test } from 'vitest';
import { nextApplyCheck, PrometheusSettingsProbe, type ApplyCheckRow, type ProbeResult } from '../src/modules/commands/index.js';

const BASE = 'http://prometheus.monitoring.svc:9090';
const KEY = 'PLATFORM:LOG_LEVEL:purchase-svc';
/** 판(설정 사건 occurredAt 밀리초) — 계획 §4 시작 값 */
const V = 1_764_812_345_678;
const API = 'purchase-svc-api-0';
const RELAY = 'purchase-svc-outbox-relay-0';
const NOW = 1_764_812_400_000;
/** 정본 30초 창(결정 10·14)을 1초 넘긴 시각 — 계획 §4 ③은 31초 지난 행으로 본다 */
const PAST_WINDOW_MS = 31_000;
const SENT = NOW - PAST_WINDOW_MS;
const TS = NOW / 1_000;

type Fetch = typeof fetch;
type Vec = { metric: Record<string, string>; value: [number, string] }[];

interface UpPod {
  readonly pod: string;
  readonly app: string;
  readonly component: string;
}

interface AppliedPod {
  readonly service: string;
  readonly key: string;
  readonly pod: string;
  readonly value: number;
}

const API_POD: UpPod = { pod: API, app: 'purchase-svc', component: 'api' };
const RELAY_POD: UpPod = { pod: RELAY, app: 'purchase-svc', component: 'outbox-relay' };

const vector = (result: Vec): Response =>
  new Response(JSON.stringify({ status: 'success', data: { resultType: 'vector', result } }), { status: 200, headers: { 'content-type': 'application/json' } });

/** up 결과 줄의 라벨은 긁기 규칙이 붙이는 대상 라벨 그대로다(service 없음, app·component가 있다) */
const upSeries = (pods: readonly UpPod[]): Vec =>
  pods.map((p) => ({ metric: { __name__: 'up', job: 'pods', instance: `${p.pod}:9464`, namespace: 'peaket', pod: p.pod, app: p.app, component: p.component }, value: [TS, '1'] }));

const appliedSeries = (applied: readonly AppliedPod[]): Vec =>
  applied.map((a) => ({ metric: { __name__: 'control_settings_applied_version', service: a.service, key: a.key, pod: a.pod }, value: [TS, String(a.value)] }));

/** 질의 글을 읽어 픽스처로 답하는 짝 가짜 fetch. 모르는 질의 꼴은 Prometheus 400 bad_data로 답한다 */
function fakeFetch(f: { readonly pods: readonly UpPod[]; readonly applied: readonly AppliedPod[] }) {
  const calls: { method: string; path: string; query: string }[] = [];
  const fn: Fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const query = url.searchParams.get('query') ?? '';
    calls.push({ method: init?.method ?? 'GET', path: url.pathname, query });
    // 파드 목록: app이 같고, component 다름 조건이 있으면 그 component를 뺀다
    const up = /^up\{app="([^"]+)"(?:,component!="([^"]+)")?\} == 1$/.exec(query);
    if (up) {
      const [, app, excluded] = up;
      const pods = f.pods.filter((p) => p.app === app && (excluded === undefined || p.component !== excluded));
      return vector(upSeries(pods));
    }
    // 판 지표: 지표 자체의 service·key 라벨로 고른다
    const versions = /^control_settings_applied_version\{service="([^"]+)",key="([^"]+)"\}$/.exec(query);
    if (versions) {
      const [, service, key] = versions;
      return vector(appliedSeries(f.applied.filter((a) => a.service === service && a.key === key)));
    }
    return new Response(JSON.stringify({ status: 'error', errorType: 'bad_data', error: `unexpected query: ${query}` }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { fn, calls };
}

const probeWith = (f: ReturnType<typeof fakeFetch>) => new PrometheusSettingsProbe({ url: BASE, fetch: f.fn });

/** 적용 확인 행 하나(나간 시각은 31초 전, 판은 V). 상태·경계 상수는 시험 값으로 적는다 */
const rowOf = (): ApplyCheckRow => ({
  commandId: '0193f000-0000-7000-8000-00000000f716',
  stage: 'ACKED',
  version: V,
  messageKey: KEY,
  outboxId: '0193f000-0000-7000-8000-000000000716',
  service: 'purchase-svc',
  status: 'CHECKING',
  writtenAtMs: SENT - 2_000,
  sentAtMs: SENT,
  pods: [],
  targetCount: 0,
  ackedCount: 0,
  alertOpen: false,
  nextCheckAtMs: NOW,
  updatedAtMs: NOW,
});

const nextOf = (probe: ProbeResult) => nextApplyCheck(rowOf(), { nowMs: NOW, outbox: { exists: true, sentAtMs: SENT }, probe });

describe('F0716A 적용 확인 파드 목록에서 Outbox 릴레이를 뺀다(ADR-0365 결정 10·15)', () => {
  test('F0716A ① 파드 목록 질의는 서비스마다 up{app="<서비스>",component!="outbox-relay"} == 1이고 판 질의는 그대로다', async () => {
    const f = fakeFetch({ pods: [], applied: [] });
    const probe = probeWith(f);
    // 설정을 읽는 서비스 여덟과 그 서비스가 실제로 받는 설정 키(결정 10·13·19)
    const services: readonly (readonly [string, string])[] = [
      ['core-svc', 'PLATFORM:LOG_LEVEL:core-svc'],
      ['identity-svc', 'PLATFORM:LOG_LEVEL:identity-svc'],
      ['ops-svc', 'PLATFORM:LOG_LEVEL:ops-svc'],
      ['payment-svc', 'PLATFORM:LOG_LEVEL:payment-svc'],
      ['purchase-svc', KEY],
      ['queue-svc', 'PLATFORM:LOG_LEVEL:queue-svc'],
      ['ticket-svc', 'PLATFORM:LOG_LEVEL:ticket-svc'],
      ['trust-svc', 'PLATFORM:BOT_LEVEL:'],
    ];
    for (const [service, key] of services) {
      expect(await probe.probe({ service, messageKey: key, version: V })).toEqual({ ok: true, pods: [] });
    }

    const expected = services.flatMap(([service, key]) => [
      `up{app="${service}",component!="outbox-relay"} == 1`,
      `control_settings_applied_version{service="${service}",key="${key}"}`,
    ]);
    expect(f.calls.map((c) => c.query).sort()).toEqual([...expected].sort());
    for (const c of f.calls) {
      expect(c.method).toBe('GET');
      expect(c.path).toBe('/api/v1/query');
    }
  });

  test('F0716A ② 판 지표를 내지 않는 Outbox 릴레이 파드는 파드 목록에서 빠져 \'판 없음\'으로 세지 않는다', async () => {
    // up에는 API 파드와 릴레이 파드가 함께 있고, 판 지표는 API 파드만 낸다
    const f = fakeFetch({
      pods: [API_POD, RELAY_POD],
      applied: [{ service: 'purchase-svc', key: KEY, pod: API, value: V }],
    });
    const r = await probeWith(f).probe({ service: 'purchase-svc', messageKey: KEY, version: V });

    expect(r).toEqual({ ok: true, pods: [{ pod: API, version: V }] });
    if (!r.ok) throw new Error('ok가 아니다');
    expect(r.pods.map((p) => p.pod)).not.toContain(RELAY);
    expect(f.calls).toHaveLength(2);
  });

  test('F0716A ③ 릴레이만 보이면 no-targets(UNKNOWN)이고 실제 API 파드가 판을 내지 않으면 UNCONFIRMED 경보를 연다(거짓 정상 없음)', async () => {
    // ⓐ up에 릴레이만 있다: 파드 목록이 비어 UNKNOWN(no-targets)이고 경보가 없다
    const relayOnly = fakeFetch({ pods: [RELAY_POD], applied: [] });
    const relayProbe = await probeWith(relayOnly).probe({ service: 'purchase-svc', messageKey: KEY, version: V });
    const noTargets = nextOf(relayProbe);
    expect(noTargets.row.status).toBe('UNKNOWN');
    expect(noTargets.row.reason).toBe('no-targets');
    expect(noTargets.row.targetCount).toBe(0);
    expect(noTargets.alert).toBeUndefined();
    expect(relayProbe).toEqual({ ok: true, pods: [] });

    // ⓑ up에 API 파드가 있으나 판 지표가 비었다: 31초 뒤 UNCONFIRMED·경보 OPEN(거짓 정상 없음)
    const apiOnly = fakeFetch({ pods: [API_POD], applied: [] });
    const apiProbe = await probeWith(apiOnly).probe({ service: 'purchase-svc', messageKey: KEY, version: V });
    const unconfirmed = nextOf(apiProbe);
    expect(unconfirmed.row.status).toBe('UNCONFIRMED');
    expect(unconfirmed.row.targetCount).toBe(1);
    expect(unconfirmed.row.ackedCount).toBe(0);
    expect(unconfirmed.alert).toBe('OPEN');
    expect(unconfirmed.row.alertOpen).toBe(true);
    expect(apiProbe).toEqual({ ok: true, pods: [{ pod: API }] });
  });
});
