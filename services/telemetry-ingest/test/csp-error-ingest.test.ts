// V-T56 ④ 수집기는 CSP 보고와 오류 봉투를 받아 204로 끝내고 csp_violation_total·수집기 수를 센다(F-01-12-local, OPS-070, ADR-0439).
// 정본: 계획 docs/review/plans/F-01-12-local.md §4·§6, docs/observability.md §11, docs/api/guidelines.md §9,
// docs/verification.md V-T56 ④. 주소·문서 주소·사용자 식별값은 라벨·로그에 쓰지 않는다.
import { afterEach, describe, expect, test } from 'vitest';
import { buildApp, logSink, metric, metricsText, PII, sentryEnvelope, send, URL_WITH_QUERY, type TelemetryIngestApp } from './support.js';

const apps: TelemetryIngestApp[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.service.close();
});

async function harness() {
  const logs = logSink();
  const app = await buildApp(logs.stream);
  apps.push(app);
  return { app, logs };
}

const APP = { 'x-peaket-app': 'web' };

/** 그 지표 줄들이 쓰는 라벨 이름(본문·주소가 라벨로 새지 않는지 본다) */
function labelNames(text: string, name: string): Set<string> {
  const out = new Set<string>();
  for (const line of text.split('\n')) {
    const m = /^([a-zA-Z_:][a-zA-Z0-9_:]*)\{(.*)\}\s+\S+/.exec(line);
    if (!m || m[1] !== name) continue;
    for (const x of m[2]!.matchAll(/([a-zA-Z_][a-zA-Z0-9_]*)="/g)) out.add(x[1]!);
  }
  return out;
}

describe('V-T56 ④ CSP·오류 수집', () => {
  test('V-T56 ④ Reporting API 배열의 csp-violation을 지시어별로 세고 204로 답한다', async () => {
    const { app } = await harness();
    const reports = [
      {
        type: 'csp-violation',
        url: URL_WITH_QUERY,
        body: { effectiveDirective: 'script-src', violatedDirective: 'script-src', blockedURL: `https://evil.example/${PII}`, documentURL: URL_WITH_QUERY },
      },
      {
        type: 'csp-violation',
        url: URL_WITH_QUERY,
        body: { effectiveDirective: 'img-src', violatedDirective: 'img-src', blockedURL: `https://evil.example/${PII}`, documentURL: URL_WITH_QUERY },
      },
      {
        type: 'csp-violation',
        url: URL_WITH_QUERY,
        body: { effectiveDirective: 'made-up-src', violatedDirective: 'made-up-src', blockedURL: `https://evil.example/${PII}` },
      },
    ];
    const r = await send(app, '/_t/csp', { headers: { ...APP, 'content-type': 'application/reports+json' }, payload: JSON.stringify(reports) });
    expect(r.statusCode).toBe(204);
    expect(r.payload).toBe('');

    const text = await metricsText(app);
    expect(metric(text, 'csp_violation_total', { app: 'web', directive: 'script-src' })).toBe(1);
    expect(metric(text, 'csp_violation_total', { app: 'web', directive: 'img-src' })).toBe(1);
    expect(metric(text, 'csp_violation_total', { app: 'web', directive: 'other' })).toBe(1);
    expect(metric(text, 'telemetry_ingest_requests_total', { path: 'csp', result: 'accepted' })).toBe(1);
    // 라벨은 app·directive뿐이다(주소·문서 주소는 쓰지 않는다)
    expect([...labelNames(text, 'csp_violation_total')].sort()).toEqual(['app', 'directive']);
  });

  test('V-T56 ④ 옛 application/csp-report 객체도 같은 지시어 지표로 바꾼다', async () => {
    const { app } = await harness();
    const report = {
      'csp-report': {
        'document-uri': URL_WITH_QUERY,
        'violated-directive': "style-src 'self'",
        'effective-directive': 'style-src',
        'blocked-uri': `https://evil.example/${PII}`,
      },
    };
    const r = await send(app, '/_t/csp', { headers: { ...APP, 'content-type': 'application/csp-report' }, payload: JSON.stringify(report) });
    expect(r.statusCode).toBe(204);

    const text = await metricsText(app);
    expect(metric(text, 'csp_violation_total', { app: 'web', directive: 'style-src' })).toBe(1);
    expect(text).not.toContain(PII);
    expect(text).not.toContain('evil.example');
  });

  test('V-T56 ④ 정상 Sentry 봉투는 204와 path="err" accepted, 깨진 봉투는 204와 invalid다', async () => {
    const { app } = await harness();
    const payload = JSON.stringify({ message: `boom ${PII}`, level: 'error' });
    const good = sentryEnvelope(payload);
    const r = await send(app, '/_t/err', { headers: { ...APP, 'content-type': 'application/x-sentry-envelope' }, payload: good });
    expect(r.statusCode).toBe(204);
    expect(r.payload).toBe('');

    for (const broken of [
      'not-an-envelope',
      sentryEnvelope(payload, { length: Buffer.byteLength(payload) + 1 }),
      '{"event_id":"x"}\nnot-json\n{}',
    ]) {
      const bad = await send(app, '/_t/err', { headers: { ...APP, 'content-type': 'application/x-sentry-envelope' }, payload: broken });
      expect(bad.statusCode).toBe(204);
    }

    const text = await metricsText(app);
    expect(metric(text, 'telemetry_ingest_requests_total', { path: 'err', result: 'accepted' })).toBe(1);
    expect(metric(text, 'telemetry_ingest_requests_total', { path: 'err', result: 'invalid' })).toBe(3);
    expect(metric(text, 'telemetry_ingest_dropped_samples_total', { path: 'err', reason: 'invalid' })).toBe(3);
    expect(text).not.toContain(PII);
  });

  test('V-T56 ④ text/plain 대체 본문도 받아 204로 끝낸다', async () => {
    const { app } = await harness();
    const r = await send(app, '/_t/err', { headers: { ...APP, 'content-type': 'text/plain' }, payload: `sendBeacon fallback ${PII}` });
    expect(r.statusCode).toBe(204);
    expect(r.payload).toBe('');

    const text = await metricsText(app);
    expect(metric(text, 'telemetry_ingest_requests_total', { path: 'err', result: 'accepted' })).toBe(1);
    expect(text).not.toContain(PII);
  });

  test('V-T56 ④ 본문·주소·사용자 식별값은 지표 라벨과 로그에 남지 않는다', async () => {
    const { app, logs } = await harness();
    const csp = [
      {
        type: 'csp-violation',
        url: URL_WITH_QUERY,
        body: { effectiveDirective: 'connect-src', blockedURL: `https://evil.example/${PII}`, documentURL: URL_WITH_QUERY, sample: PII },
      },
    ];
    await send(app, '/_t/csp', { headers: { ...APP, 'content-type': 'application/reports+json' }, payload: JSON.stringify(csp) });
    await send(app, '/_t/err', { headers: { ...APP, 'content-type': 'application/x-sentry-envelope' }, payload: sentryEnvelope(JSON.stringify({ message: PII })) });
    await send(app, '/_t/err', { headers: { ...APP, 'content-type': 'text/plain' }, payload: PII });

    const text = await metricsText(app);
    for (const leaked of [PII, 'evil.example', 'peaket.example/search', 'documentURL', 'blockedURL']) {
      expect(text, `지표에 ${leaked}가 있다`).not.toContain(leaked);
    }
    expect([...labelNames(text, 'csp_violation_total')].sort()).toEqual(['app', 'directive']);
    expect([...labelNames(text, 'telemetry_ingest_requests_total')].sort()).toEqual(['path', 'result']);
    expect([...labelNames(text, 'telemetry_ingest_dropped_samples_total')].sort()).toEqual(['path', 'reason']);

    const logged = logs.text();
    expect(logged).not.toContain(PII);
    expect(logged).not.toContain('evil.example');
    expect(logged).not.toContain('peaket.example/search');
  });
});
