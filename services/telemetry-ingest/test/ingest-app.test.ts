// F0112S ③ 수집기가 봉투를 검사·가림해 DSN이 있을 때만 Sentry로 넘기고, 응답은 먼저 204다
// (F-01-12-sentry, OPS-070, ADR-0439, docs/observability.md §11, docs/api/guidelines.md §9,
// docs/verification.md V-T56 ③·④, 계획 docs/review/plans/F-01-12-sentry.md §3.4).
// 앱은 Fastify inject로 진짜를 부르고, 바깥 경계(fetch)만 가짜로 둔다. 요청 처리 시간에 전달을 기다리지 않는지 본다.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { buildApp, logSink, metric, metricsText, PII, sentryEnvelope, URL_WITH_QUERY, type TelemetryIngestApp } from './support.js';

const DSN = 'http://public@127.0.0.1:9999/1';
const APP = { 'x-peaket-app': 'web' };
const ENVELOPE = { ...APP, 'content-type': 'application/x-sentry-envelope' };

const apps: TelemetryIngestApp[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.service.close();
});

async function harness(options: Parameters<typeof buildApp>[1] = {}) {
  const logs = logSink();
  const app = await buildApp(logs.stream, options);
  apps.push(app);
  return { app, logs };
}

/** 사건 본문 하나. 개인정보 표지를 허용 칸 밖(요청·쿠키·머리·본문·사용자)에 넣는다 */
function eventBody(): string {
  return JSON.stringify({
    event_id: 'a'.repeat(32),
    level: 'error',
    platform: 'javascript',
    message: `실패 ${PII}`,
    exception: { values: [{ type: 'Error', value: `주문 실패 ${PII}` }] },
    user: { id: 'AcctRef22_AcctRef22-Ab', email: PII, ip_address: '203.0.113.77' },
    request: { url: URL_WITH_QUERY, cookies: { sid: PII }, headers: { 'x-note': PII }, data: { note: PII } },
    contexts: { browser: { name: 'Chrome' }, device: { family: 'Desktop' } },
    sdk: { name: 'sentry.javascript.browser', version: '11.15.0' },
  });
}

function forwardedEvent(body: unknown): Record<string, unknown> {
  const lines = String(body).split('\n');
  return JSON.parse(lines[2]!) as Record<string, unknown>;
}

describe('F0112S ③ 수집기 전달', () => {
  test('F0112S ③ DSN이 없으면 204·전달 0이고 disabled만 센다', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    const { app } = await harness({ sentryFetch: fetchFn });
    const res = await app.service.http.inject({ method: 'POST', url: '/_t/err', headers: ENVELOPE, payload: sentryEnvelope(eventBody()) });
    expect(res.statusCode).toBe(204);
    expect(res.payload).toBe('');
    expect(fetchFn).not.toHaveBeenCalled();
    await vi.waitFor(async () => {
      const text = await metricsText(app);
      expect(metric(text, 'telemetry_ingest_sentry_forward_total', { result: 'disabled' })).toBe(1);
    });
  });

  test('F0112S ③ 유효 봉투는 204를 먼저 돌려주고, 전달은 요청을 기다리게 하지 않는다', async () => {
    let release!: () => void;
    const fetchFn = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(new Response(null, { status: 204 }));
        }),
    );
    const { app } = await harness({ env: { PEAKET_SENTRY_DSN: DSN }, sentryFetch: fetchFn });
    const res = await app.service.http.inject({ method: 'POST', url: '/_t/err', headers: ENVELOPE, payload: sentryEnvelope(eventBody()) });
    // fetch가 아직 답하지 않았는데도 204다(요청 처리에 네트워크 왕복을 넣지 않는다)
    expect(res.statusCode).toBe(204);
    expect(res.payload).toBe('');
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1));
    release();
    await vi.waitFor(async () => {
      const text = await metricsText(app);
      expect(metric(text, 'telemetry_ingest_sentry_forward_total', { result: 'forwarded' })).toBe(1);
      expect(metric(text, 'telemetry_ingest_sentry_forward_seconds_count', {})).toBe(1);
    });
  });

  test('F0112S ③ event 항목이 없는 봉투는 204로 버리고 invalid만 세며 전달하지 않는다', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    const { app } = await harness({ env: { PEAKET_SENTRY_DSN: DSN }, sentryFetch: fetchFn });
    const session = '{"sid":1}';
    const body = `{"event_id":"${'a'.repeat(32)}"}\n${JSON.stringify({ type: 'session', length: Buffer.byteLength(session, 'utf8') })}\n${session}`;
    const res = await app.service.http.inject({ method: 'POST', url: '/_t/err', headers: ENVELOPE, payload: body });
    expect(res.statusCode).toBe(204);
    expect(fetchFn).not.toHaveBeenCalled();
    await vi.waitFor(async () => {
      const text = await metricsText(app);
      expect(metric(text, 'telemetry_ingest_sentry_forward_total', { result: 'invalid' })).toBe(1);
    });
  });

  test('F0112S ③ 전달 사건은 서버 가림을 지나고, 본문·식별값은 로그·지표 라벨에 남지 않는다', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    const { app, logs } = await harness({ env: { PEAKET_SENTRY_DSN: DSN }, sentryFetch: fetchFn });
    const res = await app.service.http.inject({ method: 'POST', url: '/_t/err', headers: ENVELOPE, payload: sentryEnvelope(eventBody()) });
    expect(res.statusCode).toBe(204);
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1));

    const sent = forwardedEvent(fetchFn.mock.calls[0]![1]?.body);
    const text = JSON.stringify(sent);
    for (const leaked of [PII, 'peaket.example/search', '203.0.113.77']) expect(text, leaked).not.toContain(leaked);
    expect(sent.request).toBeUndefined();
    // 사용자 식별값은 서버 lockEvent와 같이 가명 accountRef 하나뿐이다(이메일·IP는 없다)
    expect(sent.user).toEqual({ id: 'AcctRef22_AcctRef22-Ab' });
    expect(sent.contexts).toEqual({ browser: { name: 'Chrome' }, device: { family: 'Desktop' } });
    expect(JSON.stringify(sent.exception)).toContain('[REDACTED]');

    const metrics = await metricsText(app);
    for (const leaked of [PII, 'peaket.example/search', '203.0.113.77', 'AcctRef22_AcctRef22-Ab']) expect(metrics, leaked).not.toContain(leaked);
    const logged = logs.text();
    for (const leaked of [PII, 'peaket.example/search', '203.0.113.77', 'AcctRef22_AcctRef22-Ab']) expect(logged, leaked).not.toContain(leaked);
  });

  test('F0112S ③ 전달이 5xx로 실패하면 failed를 세고 재시도하지 않는다', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => new Response(null, { status: 500 }));
    const { app } = await harness({ env: { PEAKET_SENTRY_DSN: DSN }, sentryFetch: fetchFn });
    const res = await app.service.http.inject({ method: 'POST', url: '/_t/err', headers: ENVELOPE, payload: sentryEnvelope(eventBody()) });
    expect(res.statusCode).toBe(204);
    await vi.waitFor(async () => {
      const text = await metricsText(app);
      expect(metric(text, 'telemetry_ingest_sentry_forward_total', { result: 'failed' })).toBe(1);
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  test('F0112S ③ text/plain 대체 본문은 봉투가 아니므로 전달하지 않고 지금처럼 204·accepted다', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    const { app } = await harness({ env: { PEAKET_SENTRY_DSN: DSN }, sentryFetch: fetchFn });
    const res = await app.service.http.inject({ method: 'POST', url: '/_t/err', headers: { ...APP, 'content-type': 'text/plain' }, payload: `sendBeacon ${PII}` });
    expect(res.statusCode).toBe(204);
    expect(fetchFn).not.toHaveBeenCalled();
    const text = await metricsText(app);
    expect(metric(text, 'telemetry_ingest_requests_total', { path: 'err', result: 'accepted' })).toBe(1);
  });
});

describe('F0112U ⑤ 긴 글이 든 봉투', () => {
  // real-time: 요청 하나가 이벤트 루프를 멈추지 않는지 본다. 5초는 정상과 두 자릿수 넘게 떨어진 상한이다 FIX-sentry-frame-url-2026-12-14
  test('F0112U ⑤ 본문 상한에 가까운 봉투도 5초 안에 204로 답하고 전달한다', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    const { app } = await harness({ env: { PEAKET_SENTRY_DSN: DSN }, sentryFetch: fetchFn });
    const payload = sentryEnvelope(JSON.stringify({ event_id: 'a'.repeat(32), platform: 'javascript', level: 'error', message: 'a'.repeat(60_000) }));
    expect(Buffer.byteLength(payload)).toBeLessThan(65_536);
    const started = performance.now();
    const res = await app.service.http.inject({ method: 'POST', url: '/_t/err', headers: ENVELOPE, payload });
    expect(res.statusCode).toBe(204);
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1));
    expect(performance.now() - started).toBeLessThan(5_000);
  }, 120_000);
});
