// V-T56 ② 수집기는 RumSample 하나/배열을 받아 rum_*·검색 품질 지표로 바꾼다(F-01-12-local, OPS-070, ADR-0439).
// 정본: 계획 docs/review/plans/F-01-12-local.md §4·§6, docs/observability.md §11, docs/frontend.md §5.16,
// docs/api/asyncapi.yaml components.messages.RumSample, docs/verification.md V-T56 ②.
// 보내는 쪽은 게이트웨이가 x-peaket-app을 붙여 넘긴다고 본다(계획 §4 '공통 머리').
import { afterEach, describe, expect, test } from 'vitest';
import { buildApp, logSink, metric, metricsText, sample, send, rumBody, type TelemetryIngestApp } from './support.js';

const apps: TelemetryIngestApp[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.service.close();
});

async function harness(logs = logSink()) {
  const app = await buildApp(logs.stream);
  apps.push(app);
  return { app, logs };
}

const HEADERS = { 'content-type': 'application/json', 'x-peaket-app': 'web' };

describe('V-T56 ② RumSample 수집', () => {
  test('V-T56 ② RumSample 하나·배열·빈 배열을 모두 받고 빈 배열은 지표 없이 204다', async () => {
    const { app } = await harness();

    const one = await send(app, '/_t/rum', { headers: HEADERS, payload: rumBody(sample({ longTasks: { count: 1, totalMs: 10 } })) });
    expect(one.statusCode).toBe(204);
    expect(one.payload).toBe('');

    const many = await send(app, '/_t/rum', {
      headers: HEADERS,
      payload: rumBody([sample({ longTasks: { count: 1, totalMs: 10 } }), sample({ longTasks: { count: 2, totalMs: 20 } })]),
    });
    expect(many.statusCode).toBe(204);
    expect(many.payload).toBe('');

    const empty = await send(app, '/_t/rum', { headers: HEADERS, payload: '[]' });
    expect(empty.statusCode).toBe(204);
    expect(empty.payload).toBe('');

    const text = await metricsText(app);
    // 요청 수는 HTTP 요청마다 센다: 객체 1 + 배열 1 + 빈 배열 1
    expect(metric(text, 'telemetry_ingest_requests_total', { path: 'rum', result: 'accepted' })).toBe(3);
    // 객체 1 + 배열 원소 2의 longTasks.count 합 = 4
    expect(metric(text, 'rum_long_task_total', { app: 'web', route: '/search' })).toBe(4);
  });

  test('V-T56 ② metrics.*·longTasks·errors·apiFail을 §6 이름·라벨의 지표로 바꾼다', async () => {
    const { app } = await harness();
    const body = rumBody(
      sample({
        metrics: { lcp: 2.5, inp: 0.2, cls: 0.15, fcp: 1.1, ttfb: 0.4 },
        longTasks: { count: 3, totalMs: 300 },
        errors: { count: 2 },
        apiFail: { network: 1, http4xx: 2, http5xx: 3, timeout: 4 },
      }),
    );
    expect((await send(app, '/_t/rum', { headers: HEADERS, payload: body })).statusCode).toBe(204);

    const text = await metricsText(app);
    const labels = { app: 'web', route: '/search', device_class: 'desktop' };
    for (const [name, value] of [
      ['rum_lcp_seconds', 2.5],
      ['rum_inp_seconds', 0.2],
      ['rum_fcp_seconds', 1.1],
      ['rum_ttfb_seconds', 0.4],
    ] as const) {
      expect(metric(text, `${name}_count`, labels), `${name} count`).toBe(1);
      expect(metric(text, `${name}_sum`, labels), `${name} sum`).toBeCloseTo(value, 6);
    }
    // CLS는 무단위 히스토그램이고 칸은 0·0.1·0.25·0.5·1이다(계획 §6)
    expect(metric(text, 'rum_cls_count', labels)).toBe(1);
    expect(metric(text, 'rum_cls_sum', labels)).toBeCloseTo(0.15, 6);
    expect(metric(text, 'rum_cls_bucket', { ...labels, le: '0.1' })).toBe(0);
    expect(metric(text, 'rum_cls_bucket', { ...labels, le: '0.25' })).toBe(1);
    expect(metric(text, 'rum_long_task_total', { app: 'web', route: '/search' })).toBe(3);
    expect(metric(text, 'rum_js_error_total', { app: 'web', route: '/search' })).toBe(2);
    for (const [cls, count] of [
      ['network', 1],
      ['http4xx', 2],
      ['http5xx', 3],
      ['timeout', 4],
    ] as const) {
      expect(metric(text, 'rum_api_fail_total', { app: 'web', route: '/search', class: cls }), cls).toBe(count);
    }
    // 본문 바이트 히스토그램도 이 요청 하나를 센다
    expect(metric(text, 'telemetry_ingest_body_bytes_count', { path: 'rum' })).toBe(1);
    expect(metric(text, 'telemetry_ingest_body_bytes_sum', { path: 'rum' })).toBe(Buffer.byteLength(body));
  });

  test('V-T56 ② marks·ws_reconnects·counters를 §6 이름·라벨의 지표로 바꾼다', async () => {
    const { app } = await harness();
    const web = rumBody(
      sample({
        marks: { queue_reflect_ms: 1500, seat_delta_e2e_ms: 250, seatmap_ready_ms: 800, payment_confirm_ms: 1200, ws_reconnects: 2, scan_judge_ms: 90 },
        counters: [
          { name: 'search_results_shown_total', labels: { zero: 'false' }, value: 1 },
          { name: 'search_suggest_shown_total', value: 1 },
          { name: 'search_suggest_selected_total', labels: { kind: 'ARTIST', position: '3' }, value: 1 },
          { name: 'search_result_click_total', labels: { position_bucket: '4-10' }, value: 1 },
          { name: 'search_requery_total', value: 1 },
        ],
      }),
    );
    expect((await send(app, '/_t/rum', { headers: HEADERS, payload: web })).statusCode).toBe(204);

    // 원격 위젯 실패는 관제 앱이 센다(docs/frontend.md §5.16)
    const consoleBody = rumBody(
      sample({
        app: 'console',
        route: '/console/[widget]',
        counters: [{ name: 'remote_load_failed_total', labels: { remote: 'queue', reason: 'network' }, value: 2 }],
      }),
    );
    expect((await send(app, '/_t/rum', { headers: { ...HEADERS, 'x-peaket-app': 'console' }, payload: consoleBody })).statusCode).toBe(204);

    const text = await metricsText(app);
    for (const [name, value] of [
      ['queue_reflect_seconds', 1.5],
      ['seat_delta_e2e_seconds', 0.25],
      ['seatmap_ready_seconds', 0.8],
      ['payment_confirm_seconds', 1.2],
      ['scanner_judge_seconds', 0.09],
    ] as const) {
      expect(metric(text, `${name}_count`, { app: 'web', route: '/search' }), `${name} count`).toBe(1);
      expect(metric(text, `${name}_sum`, { app: 'web', route: '/search' }), `${name} sum`).toBeCloseTo(value, 6);
    }
    expect(metric(text, 'ws_reconnect_total', { app: 'web', route: '/search' })).toBe(2);
    expect(metric(text, 'search_results_shown_total', { app: 'web', route: '/search', zero: 'false' })).toBe(1);
    expect(metric(text, 'search_suggest_shown_total', { app: 'web', route: '/search' })).toBe(1);
    expect(metric(text, 'search_suggest_selected_total', { app: 'web', route: '/search', kind: 'ARTIST', position: '3' })).toBe(1);
    expect(metric(text, 'search_result_click_total', { app: 'web', route: '/search', position_bucket: '4-10' })).toBe(1);
    expect(metric(text, 'search_requery_total', { app: 'web', route: '/search' })).toBe(1);
    expect(metric(text, 'remote_load_failed_total', { app: 'console', route: '/console/[widget]', remote: 'queue', reason: 'network' })).toBe(2);
  });

  test('V-T56 ② queue-room은 web으로 정규화하고 헤더/본문 앱이 다르거나 헤더가 없으면 app_rejected다', async () => {
    const { app } = await harness();

    const queueRoom = sample({ app: 'queue-room', route: '/queue/[eventId]', longTasks: { count: 1, totalMs: 1 } });
    expect((await send(app, '/_t/rum', { headers: HEADERS, payload: rumBody(queueRoom) })).statusCode).toBe(204);

    const mismatch = sample({ app: 'partner', longTasks: { count: 1, totalMs: 1 } });
    expect((await send(app, '/_t/rum', { headers: HEADERS, payload: rumBody(mismatch) })).statusCode).toBe(204);

    const missing = sample({ longTasks: { count: 1, totalMs: 1 } });
    let r = await send(app, '/_t/rum', { headers: { 'content-type': 'application/json' }, payload: rumBody(missing) });
    expect(r.statusCode).toBe(204);

    const outside = sample({ longTasks: { count: 1, totalMs: 1 } });
    r = await send(app, '/_t/rum', { headers: { ...HEADERS, 'x-peaket-app': 'webby' }, payload: rumBody(outside) });
    expect(r.statusCode).toBe(204);

    const text = await metricsText(app);
    expect(metric(text, 'rum_long_task_total', { app: 'web', route: '/queue/[eventId]' })).toBe(1);
    expect(metric(text, 'telemetry_ingest_requests_total', { path: 'rum', result: 'accepted' })).toBe(1);
    expect(metric(text, 'telemetry_ingest_requests_total', { path: 'rum', result: 'app_rejected' })).toBe(3);
    expect(metric(text, 'telemetry_ingest_dropped_samples_total', { path: 'rum', reason: 'app' })).toBe(3);
    // 거절한 표본의 지표는 하나도 더하지 않는다
    expect(metric(text, 'rum_long_task_total', { app: 'web', route: '/search' })).toBe(0);
    expect(metric(text, 'rum_long_task_total', { app: 'partner', route: '/search' })).toBe(0);
  });

  test('V-T56 ② 같은 eventKey는 한 번만 세고 sampleRate를 곱하지 않는다', async () => {
    const { app } = await harness();
    const body = rumBody(sample({ sampleRate: 0.1, longTasks: { count: 1, totalMs: 10 } }));
    expect((await send(app, '/_t/rum', { headers: HEADERS, payload: body })).statusCode).toBe(204);
    expect((await send(app, '/_t/rum', { headers: HEADERS, payload: body })).statusCode).toBe(204);

    const text = await metricsText(app);
    expect(metric(text, 'telemetry_ingest_requests_total', { path: 'rum', result: 'accepted' })).toBe(1);
    expect(metric(text, 'telemetry_ingest_requests_total', { path: 'rum', result: 'duplicate' })).toBe(1);
    expect(metric(text, 'telemetry_ingest_dropped_samples_total', { path: 'rum', reason: 'duplicate' })).toBe(1);
    // 표본 보정 없음: sampleRate 0.1이어도 longTasks.count 1은 1이다
    expect(metric(text, 'rum_long_task_total', { app: 'web', route: '/search' })).toBe(1);
  });
});
