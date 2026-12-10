// F0112S ③ 수집기가 봉투를 검사·가림해 DSN이 있을 때만 Sentry로 넘기고, CSP·게이트웨이 계약은 그대로다
// (F-01-12-sentry, OPS-070, ADR-0439 결정 1·7의 후속, docs/observability.md §11, docs/api/guidelines.md §9,
// docs/verification.md V-T56 ③·④, 계획 docs/review/plans/F-01-12-sentry.md §3.4).
// 이 파일은 전달자 하나를 직접 부른다. 바깥 경계(fetch)만 가짜로 두고, 봉투 해석·가림·큐·한도는 진짜를 지난다.
import { describe, expect, test, vi } from 'vitest';
import { maskPiiText } from '@peaket/platform';
import { createSentryForwarder } from '../src/sentry-forward';

// 공개 키는 16진수다(플랫폼 isSentryDsn의 `^\w+$`). `public-key`처럼 `-`가 있으면 틀린 DSN이다.
const DSN = 'https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/123';
const EVIL_DSN = 'https://attacker@evil.example/9';
const PII = {
  email: 'fan.secret@example.com',
  phone: '010-5555-0199',
  card: '4111 1111 1111 1111',
  query: 'query-secret-3302',
  cookie: 'cookie-secret-7781',
  header: 'header-secret-9917',
  body: 'body-secret-4410',
  ip: '203.0.113.77',
  accountRef: 'acct_ref_22',
  breadcrumb: 'crumb-secret-5510',
  extra: 'extra-secret-6104',
  serverName: 'server-secret-7201',
};

interface EnvelopeItem {
  type: string;
  body: string;
  header?: Record<string, unknown>;
}

/** Sentry 봉투: 머리 줄, 항목 머리·본문 반복 */
function envelope(items: EnvelopeItem[], header: Record<string, unknown> = {}): string {
  const head = JSON.stringify({ event_id: 'a'.repeat(32), sent_at: '2026-12-11T00:00:00.000Z', ...header });
  return [head, ...items.map((item) => `${JSON.stringify({ type: item.type, length: Buffer.byteLength(item.body, 'utf8'), ...item.header })}\n${item.body}`)].join('\n');
}

function eventBody(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    event_id: 'a'.repeat(32),
    timestamp: 1_766_000_000,
    platform: 'javascript',
    level: 'error',
    release: 'dpl-123',
    environment: 'production',
    message: `알림 ${PII.email}`,
    exception: {
      values: [
        {
          type: 'Error',
          value: `주문 실패 ${PII.email} ${PII.phone} 카드 ${PII.card}`,
          stacktrace: { frames: [{ filename: 'https://www.peaket.example/_next/static/chunk.js', function: 'checkout' }] },
        },
      ],
    },
    fingerprint: ['checkout', PII.phone],
    transaction: `결제 ${PII.card}`,
    tags: { browserTraceId: 'b'.repeat(32) },
    user: { id: PII.accountRef, email: PII.email, ip_address: PII.ip, username: 'fan' },
    request: {
      url: `https://www.peaket.example/events/evt-1?token=${PII.query}`,
      query_string: `token=${PII.query}`,
      cookies: { sid: PII.cookie },
      headers: { 'x-fan-note': PII.header },
      data: { note: PII.body, email: PII.email },
    },
    breadcrumbs: [{ message: PII.breadcrumb }],
    extra: { note: PII.extra },
    server_name: PII.serverName,
    contexts: {
      browser: { name: 'Chrome', version: '141' },
      os: { name: 'Windows' },
      device: { family: 'Desktop' },
      trace: { trace_id: 'c'.repeat(32), span_id: 'd'.repeat(16) },
      request: { url: `https://www.peaket.example/events/evt-1?token=${PII.query}`, cookies: { sid: PII.cookie } },
      runtime: { name: 'node' },
    },
    sdk: { name: 'sentry.javascript.browser', version: '11.15.0' },
    ...overrides,
  });
}

/** 보낸 봉투 글 → 머리·항목(항목 본문은 JSON 한 줄이다) */
function parseEnvelope(text: string): { header: Record<string, unknown>; items: Array<{ header: Record<string, unknown>; body: unknown; raw: string }> } {
  const lines = text.split('\n');
  const header = JSON.parse(lines[0]!) as Record<string, unknown>;
  const items: Array<{ header: Record<string, unknown>; body: unknown; raw: string }> = [];
  for (let i = 1; i < lines.length; i += 2) {
    if (lines[i] === undefined || lines[i] === '') continue;
    const meta = JSON.parse(lines[i]!) as Record<string, unknown>;
    const raw = lines[i + 1] ?? '';
    items.push({ header: meta, body: JSON.parse(raw) as unknown, raw });
  }
  return { header, items };
}

interface FetchCall {
  url: string;
  init: RequestInit;
}

/** fetch 호출을 정확히 기록하고 정해진 답을 준다 */
function recordingFetch(respond: (call: FetchCall) => Promise<Response> = async () => new Response(null, { status: 204 })) {
  const calls: FetchCall[] = [];
  const fn = vi.fn<typeof fetch>(async (input, init) => {
    calls.push({ url: String(input), init: init ?? {} });
    return respond(calls.at(-1)!);
  });
  return { fn, calls };
}

describe('F0112S ③ 전달자 끄기·형식', () => {
  test('F0112S ③ DSN이 없거나 빈 값이면 disabled만 돌려주고 네트워크 호출이 0이다', async () => {
    for (const dsn of [undefined, '', '   ']) {
      const fetch = recordingFetch();
      const forwarder = createSentryForwarder({ dsn, env: 'ci', fetch: fetch.fn });
      const result = await forwarder.forward(envelope([{ type: 'event', body: eventBody() }]));
      expect(result.result, JSON.stringify(dsn)).toBe('disabled');
      expect(fetch.calls, JSON.stringify(dsn)).toHaveLength(0);
      await forwarder.close();
    }
  });

  test('F0112S ③ 항목이 event 하나도 없거나 봉투 형식이 틀리면 invalid이고 네트워크 호출이 0이다', async () => {
    const cases: string[] = [
      'not-an-envelope',
      '{"event_id":"x"}\nnot-json\n{}',
      envelope([{ type: 'attachment', body: 'file-bytes' }]),
      envelope([{ type: 'session', body: '{"sid":"x"}' }]),
      envelope([{ type: 'replay_event', body: '{"replay_id":"x"}' }]),
      envelope([{ type: 'client_report', body: '{"discarded_events":[]}' }]),
      envelope([{ type: 'check_in', body: '{"check_in_id":"x"}' }]),
      envelope([{ type: 'profile', body: '{"profile_id":"x"}' }]),
      envelope([{ type: 'log', body: '{"items":[]}' }]),
    ];
    for (const body of cases) {
      const fetch = recordingFetch();
      const forwarder = createSentryForwarder({ dsn: DSN, env: 'ci', fetch: fetch.fn });
      expect((await forwarder.forward(body)).result, body.slice(0, 60)).toBe('invalid');
      expect(fetch.calls).toHaveLength(0);
      await forwarder.close();
    }
  });

  test('F0112S ③ event 항목만 넘기고 attachment·session·replay_event·client_report·check_in·profile·log는 버린다', async () => {
    const fetch = recordingFetch();
    const forwarder = createSentryForwarder({ dsn: DSN, env: 'ci', fetch: fetch.fn });
    const body = envelope([
      { type: 'attachment', body: 'file-bytes' },
      { type: 'event', body: eventBody() },
      { type: 'session', body: '{"sid":"x"}' },
      { type: 'replay_event', body: '{"replay_id":"x"}' },
      { type: 'client_report', body: '{"discarded_events":[]}' },
      { type: 'check_in', body: '{"check_in_id":"x"}' },
      { type: 'profile', body: '{"profile_id":"x"}' },
      { type: 'log', body: '{"items":[]}' },
    ]);
    expect((await forwarder.forward(body)).result).toBe('forwarded');
    expect(fetch.calls).toHaveLength(1);
    const sent = parseEnvelope(String(fetch.calls[0]!.init.body));
    expect(sent.items.map((i) => i.header.type)).toEqual(['event']);
    await forwarder.close();
  });
});

describe('F0112S ③ 전달 목적지·머리', () => {
  test('F0112S ③ 봉투 머리의 dsn은 무시·덮어쓰고 설정 DSN으로만 POST한다(위조 DSN SSRF 0)', async () => {
    const fetch = recordingFetch();
    const forwarder = createSentryForwarder({ dsn: DSN, env: 'ci', fetch: fetch.fn });
    const body = envelope([{ type: 'event', body: eventBody() }], { dsn: EVIL_DSN });
    expect((await forwarder.forward(body)).result).toBe('forwarded');
    expect(fetch.calls).toHaveLength(1);
    const [{ url, init }] = fetch.calls;
    expect(new URL(url).host).toBe('o1.ingest.sentry.io');
    expect(url).toContain('/123/');
    expect(url).toContain('/envelope/');
    expect(url).not.toContain('evil.example');
    expect(String(init.body)).not.toContain('evil.example');
    const sent = parseEnvelope(String(init.body));
    expect(sent.header.dsn).toBe(DSN);
    await forwarder.close();
  });

  test('F0112S ③ 전달 요청은 POST·application/x-sentry-envelope·쿠키 없음·리디렉션 금지·추적 머리 없음이다', async () => {
    const fetch = recordingFetch();
    const forwarder = createSentryForwarder({ dsn: DSN, env: 'ci', fetch: fetch.fn });
    await forwarder.forward(envelope([{ type: 'event', body: eventBody() }]));
    const [{ init }] = fetch.calls;
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('omit');
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const headers = new Headers(init.headers);
    expect(headers.get('content-type')).toBe('application/x-sentry-envelope');
    for (const absent of ['cookie', 'authorization', 'sentry-trace', 'baggage', 'traceparent', 'x-peaket-app']) {
      expect(headers.get(absent), absent).toBeNull();
    }
    await forwarder.close();
  });
});

describe('F0112S ③ 가림', () => {
  test('F0112S ③ 이벤트는 서버 lockEvent와 같은 칸 거름·글 가림을 거치고 사용자는 accountRef뿐이다', async () => {
    const fetch = recordingFetch();
    const forwarder = createSentryForwarder({ dsn: DSN, env: 'ci', fetch: fetch.fn });
    await forwarder.forward(envelope([{ type: 'event', body: eventBody() }]));
    const sent = parseEnvelope(String(fetch.calls[0]!.init.body));
    const [item] = sent.items;
    const event = item!.body as Record<string, unknown>;
    const text = JSON.stringify(event);

    // 가명 식별값(accountRef)만 user.id 하나에 남긴다(계획 §3.2). 그 밖의 표지는 사건 글 어디에도 없어야 한다.
    for (const [what, value] of Object.entries(PII)) {
      if (what === 'accountRef') continue;
      expect(text, what).not.toContain(value);
    }
    expect(event.request).toBeUndefined();
    expect(event.breadcrumbs).toBeUndefined();
    expect(event.extra).toBeUndefined();
    expect(event.server_name).toBeUndefined();
    // 사용자 칸은 가명 id 하나뿐이다(이메일·IP·닉네임은 지운다)
    expect(event.user).toEqual({ id: PII.accountRef });
    expect(text.split(PII.accountRef), '가명 id가 user.id 밖으로 번졌다').toHaveLength(2);
    expect(Object.keys((event.contexts ?? {}) as Record<string, unknown>).sort()).toEqual(['browser', 'device', 'os', 'trace']);
    const sdk = event.sdk as { settings?: unknown } | undefined;
    expect(sdk?.settings).toEqual({ infer_ip: 'never' });
    expect((event.tags as Record<string, unknown> | undefined)?.browserTraceId).toBe('b'.repeat(32));

    // 글은 서버 가림 함수와 같은 결과다(값을 지우지 않고 [REDACTED]로 바꾼다)
    const values = (event.exception as { values: Array<{ value: string }> }).values;
    expect(values[0]!.value).toBe(maskPiiText(`주문 실패 ${PII.email} ${PII.phone} 카드 ${PII.card}`));
    expect(event.message).toBe(maskPiiText(`알림 ${PII.email}`));
    expect(event.fingerprint).toEqual(['checkout', maskPiiText(PII.phone)]);
    expect(event.transaction).toBe(maskPiiText(`결제 ${PII.card}`));
    await forwarder.close();
  });
});

describe('F0112S ③ 실패·큐·한도', () => {
  test('F0112S ③ 5xx·3xx·예외·시간 초과는 재시도 없이 버리고 failed다', async () => {
    const cases: Array<[string, (call: FetchCall) => Promise<Response>]> = [
      ['500', async () => new Response(null, { status: 500 })],
      ['302', async () => new Response(null, { status: 302, headers: { location: 'https://evil.example/' } })],
      ['예외', async () => Promise.reject(new TypeError('끊김'))],
      ['시간 초과', async () => Promise.reject(new DOMException('The operation was aborted.', 'AbortError'))],
    ];
    for (const [why, respond] of cases) {
      const fetch = recordingFetch(respond);
      const forwarder = createSentryForwarder({ dsn: DSN, env: 'ci', fetch: fetch.fn });
      expect((await forwarder.forward(envelope([{ type: 'event', body: eventBody() }]))).result, why).toBe('failed');
      expect(fetch.calls, why).toHaveLength(1);
      await forwarder.close();
    }
  });

  test('F0112S ③ 동시에 네 건까지만 보내고 다섯째는 앞의 하나가 끝날 때까지 기다린다', async () => {
    const pending: Array<() => void> = [];
    const fetch = recordingFetch(
      () =>
        new Promise<Response>((resolve) => {
          pending.push(() => resolve(new Response(null, { status: 204 })));
        }),
    );
    const forwarder = createSentryForwarder({ dsn: DSN, env: 'ci', fetch: fetch.fn });
    const body = envelope([{ type: 'event', body: eventBody() }]);
    const sends = [forwarder.forward(body), forwarder.forward(body), forwarder.forward(body), forwarder.forward(body), forwarder.forward(body)];
    await vi.waitFor(() => expect(fetch.calls).toHaveLength(4));
    pending.shift()!();
    await vi.waitFor(() => expect(fetch.calls).toHaveLength(5));
    for (const release of pending.splice(0)) release();
    const results = await Promise.all(sends);
    expect(results.map((r) => r.result)).toEqual(['forwarded', 'forwarded', 'forwarded', 'forwarded', 'forwarded']);
    await forwarder.close();
  });

  test('F0112S ③ 큐가 차면 새 봉투를 버리고 overflow다(요청 처리를 기다리게 하지 않는다)', async () => {
    const pending: Array<() => void> = [];
    const fetch = recordingFetch(
      () =>
        new Promise<Response>((resolve) => {
          pending.push(() => resolve(new Response(null, { status: 204 })));
        }),
    );
    const forwarder = createSentryForwarder({ dsn: DSN, env: 'ci', fetch: fetch.fn, bufferSize: 1, concurrency: 1 });
    const body = envelope([{ type: 'event', body: eventBody() }]);
    const first = forwarder.forward(body);
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    const second = forwarder.forward(body);
    const third = await forwarder.forward(body);
    expect(third.result).toBe('overflow');
    pending.shift()!();
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    pending.shift()!();
    const results = await Promise.all([first, second]);
    expect(results.map((r) => r.result)).toEqual(['forwarded', 'forwarded']);
    await forwarder.close();
  });

  test('F0112S ③ 초당 50건 [가정]을 넘으면 rate_limited로 버린다', async () => {
    const fetch = recordingFetch();
    const forwarder = createSentryForwarder({ dsn: DSN, env: 'ci', fetch: fetch.fn, now: () => 1_000 });
    const body = envelope([{ type: 'event', body: eventBody() }]);
    const results = await Promise.all(Array.from({ length: 51 }, () => forwarder.forward(body)));
    expect(results.filter((r) => r.result === 'forwarded')).toHaveLength(50);
    expect(results.filter((r) => r.result === 'rate_limited')).toHaveLength(1);
    expect(fetch.calls).toHaveLength(50);
    await forwarder.close();
  });
});
