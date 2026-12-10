// V-T56 ③ 수집기는 잘못된 본문·앱·경로·중복을 버리고 수를 세며 64KiB를 넘기지 않는다(F-01-12-local, OPS-070, ADR-0439).
// 정본: 계획 docs/review/plans/F-01-12-local.md §4·§6, docs/api/guidelines.md §9, docs/verification.md V-T56 ③.
// 응답 값: 형식·계약·앱·경로·중복은 204로 버리고 result를 센다. 다른 미디어 타입은 415, 64KiB 초과는 413,
// 세 경로의 비POST는 405 + Allow: POST다(계획 §4).
import { afterEach, describe, expect, test } from 'vitest';
import { buildApp, metric, metricsText, rumBody, rumBodyOfBytes, sample, send, type TelemetryIngestApp } from './support.js';

const apps: TelemetryIngestApp[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.service.close();
});

async function harness() {
  const app = await buildApp();
  apps.push(app);
  return app;
}

const HEADERS = { 'content-type': 'application/json', 'x-peaket-app': 'web' };
const LIMIT = 65_536;

describe('V-T56 ③ 거절·상한', () => {
  test('V-T56 ③ 잘못된 JSON·계약(schemaVersion 1·필수 칸 누락·counters 65개)은 204로 버리고 invalid를 센다', async () => {
    const app = await harness();
    const cases = [
      '{not-json',
      rumBody({ schemaVersion: 1, eventKey: sample().eventKey, app: 'web', route: '/search' }),
      rumBody({ schemaVersion: 2, app: 'web', route: '/search' }),
      rumBody(sample({ counters: Array.from({ length: 65 }, () => ({ name: 'search_requery_total', value: 1 })) })),
      rumBody(sample({ app: 'unknown' })),
    ];
    for (const payload of cases) {
      const r = await send(app, '/_t/rum', { headers: HEADERS, payload });
      expect(r.statusCode, payload.slice(0, 80)).toBe(204);
      expect(r.payload).toBe('');
    }

    const text = await metricsText(app);
    expect(metric(text, 'telemetry_ingest_requests_total', { path: 'rum', result: 'invalid' })).toBe(cases.length);
    expect(metric(text, 'telemetry_ingest_dropped_samples_total', { path: 'rum', reason: 'invalid' })).toBe(cases.length);
    expect(metric(text, 'telemetry_ingest_requests_total', { path: 'rum', result: 'accepted' })).toBe(0);
  });

  test('V-T56 ③ 지원하지 않는 미디어 타입은 415이고 받아 주지 않는다', async () => {
    const app = await harness();
    const cases: Array<[string, string]> = [
      ['/_t/rum', 'text/plain'],
      ['/_t/csp', 'application/json'],
      ['/_t/err', 'application/json'],
      ['/_t/rum', 'application/x-www-form-urlencoded'],
    ];
    for (const [path, type] of cases) {
      const r = await send(app, path, { headers: { 'content-type': type, 'x-peaket-app': 'web' }, payload: '{}' });
      expect(r.statusCode, `${path} ${type}`).toBe(415);
    }

    const text = await metricsText(app);
    for (const path of ['rum', 'csp', 'err']) {
      expect(metric(text, 'telemetry_ingest_requests_total', { path, result: 'unsupported' }), path).toBe(
        path === 'rum' ? 2 : 1,
      );
    }
  });

  test('V-T56 ③ 본문 상한 65,536바이트는 받고 65,537바이트는 413이다', async () => {
    const app = await harness();
    const under = rumBodyOfBytes(LIMIT - 1);
    const exact = rumBodyOfBytes(LIMIT);
    const over = rumBodyOfBytes(LIMIT + 1);
    expect(Buffer.byteLength(under)).toBe(LIMIT - 1);
    expect(Buffer.byteLength(exact)).toBe(LIMIT);
    expect(Buffer.byteLength(over)).toBe(LIMIT + 1);

    for (const [payload, length] of [
      [under, LIMIT - 1],
      [exact, LIMIT],
    ] as const) {
      const r = await send(app, '/_t/rum', { headers: HEADERS, payload });
      expect(r.statusCode, `${length}바이트`).toBe(204);
    }
    const tooLarge = await send(app, '/_t/rum', { headers: HEADERS, payload: over });
    expect(tooLarge.statusCode).toBe(413);

    const text = await metricsText(app);
    expect(metric(text, 'telemetry_ingest_requests_total', { path: 'rum', result: 'accepted' })).toBe(2);
    expect(metric(text, 'telemetry_ingest_body_bytes_count', { path: 'rum' })).toBeGreaterThanOrEqual(2);
  });

  test('V-T56 ③ 헤더 앱이 없거나 열거 밖이거나 본문과 다르면 204로 버리고 app_rejected를 센다', async () => {
    const app = await harness();
    const body = rumBody(sample({ app: 'partner' }));
    const cases: Array<Record<string, string>> = [
      { 'content-type': 'application/json' },
      { ...HEADERS, 'x-peaket-app': 'nope' },
      { ...HEADERS, 'x-peaket-app': 'web' },
    ];
    for (const headers of cases) {
      const r = await send(app, '/_t/rum', { headers, payload: body });
      expect(r.statusCode).toBe(204);
    }

    const text = await metricsText(app);
    expect(metric(text, 'telemetry_ingest_requests_total', { path: 'rum', result: 'app_rejected' })).toBe(3);
    expect(metric(text, 'telemetry_ingest_dropped_samples_total', { path: 'rum', reason: 'app' })).toBe(3);
    expect(metric(text, 'rum_long_task_total', { app: 'partner', route: '/search' })).toBe(0);
  });

  test('V-T56 ③ 경로 라벨에 ?·#·UUID가 있으면 _other로 바꾸고 route_rejected를 센다', async () => {
    const app = await harness();
    const routes = ['/search?q=secret', '/search#top', '/events/6f1c2a9d-5b43-4c71-9c3b-1d2e3f4a5b6c'];
    for (const route of routes) {
      const r = await send(app, '/_t/rum', { headers: HEADERS, payload: rumBody(sample({ route, longTasks: { count: 1, totalMs: 1 } })) });
      expect(r.statusCode, route).toBe(204);
    }

    const text = await metricsText(app);
    expect(metric(text, 'telemetry_ingest_requests_total', { path: 'rum', result: 'route_rejected' })).toBe(routes.length);
    expect(metric(text, 'telemetry_ingest_dropped_samples_total', { path: 'rum', reason: 'route' })).toBe(routes.length);
    expect(metric(text, 'rum_long_task_total', { app: 'web', route: '_other' })).toBe(routes.length);
    expect(text).not.toContain('secret');
  });

  test('V-T56 ③ 앱마다 경로 라벨 200개까지만 쓰고 201번째는 _other로 모은다', async () => {
    const app = await harness();
    for (let i = 0; i < 200; i++) {
      const r = await send(app, '/_t/rum', { headers: HEADERS, payload: rumBody(sample({ route: `/bulk/${i}`, longTasks: { count: 1, totalMs: 1 } })) });
      expect(r.statusCode, `route ${i}`).toBe(204);
    }
    const over = await send(app, '/_t/rum', { headers: HEADERS, payload: rumBody(sample({ route: '/bulk/200', longTasks: { count: 1, totalMs: 1 } })) });
    expect(over.statusCode).toBe(204);

    const text = await metricsText(app);
    expect(metric(text, 'telemetry_ingest_requests_total', { path: 'rum', result: 'accepted' })).toBe(200);
    expect(metric(text, 'telemetry_ingest_requests_total', { path: 'rum', result: 'route_rejected' })).toBe(1);
    expect(metric(text, 'telemetry_ingest_dropped_samples_total', { path: 'rum', reason: 'route' })).toBe(1);
    expect(metric(text, 'rum_long_task_total', { app: 'web', route: '_other' })).toBe(1);
  });

  test('V-T56 ③ 세 경로의 비POST는 405 Allow: POST, 모르는 경로는 404다', async () => {
    const app = await harness();
    for (const path of ['/_t/rum', '/_t/csp', '/_t/err']) {
      for (const method of ['GET', 'PUT', 'DELETE', 'OPTIONS']) {
        const r = await send(app, path, { method, headers: { 'x-peaket-app': 'web' } });
        expect(r.statusCode, `${method} ${path}`).toBe(405);
        expect(String(r.headers.allow ?? '').toUpperCase(), `${method} ${path} Allow`).toContain('POST');
      }
    }
    const missing = await send(app, '/_t/telemetry', { headers: HEADERS, payload: '{}' });
    expect(missing.statusCode).toBe(404);
  });
});
