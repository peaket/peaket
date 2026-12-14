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
  accountRef: 'AcctRef22_AcctRef22-Ab',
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
    // 이름은 보통 주소 경로라 버린다(FIX-sentry-frame-url-2026-12-14, docs/observability.md §11)
    expect(event.transaction).toBeUndefined();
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

describe('F0112U ⑤ 수집기가 브라우저 사건을 허용 칸만으로 다시 만든다', () => {
  const ID = 'evt-lumen-1025';
  const PAGE = `https://www.peaket.example/events/${ID}?token=query-secret&q=아이유#frag-secret`;
  const LEAKS = [ID, 'query-secret', 'token=', 'frag-secret', '아이유', encodeURIComponent('아이유'), PII.email, PII.phone];
  interface Sent {
    header: Record<string, unknown>;
    event: Record<string, unknown> & { exception: { values: Array<Record<string, unknown> & { stacktrace: { frames: Array<Record<string, unknown>> } }> } };
    raw: string;
  }

  async function forwardOne(body: string): Promise<Sent> {
    const fetch = recordingFetch();
    const forwarder = createSentryForwarder({ dsn: DSN, env: 'ci', fetch: fetch.fn });
    expect((await forwarder.forward(body)).result).toBe('forwarded');
    await forwarder.close();
    const raw = String(fetch.calls[0]!.init.body);
    const sent = parseEnvelope(raw);
    return { header: sent.header, event: sent.items[0]!.body as Sent['event'], raw };
  }

  test('F0112U ⑤ 옛 판 브라우저가 보낸 사건의 화면 주소를 봉투 전체에서 지우고, 정적 파일·줄·칸은 남긴다', async () => {
    const { header, event, raw } = await forwardOne(
      envelope(
        [
          {
            type: 'event',
            body: eventBody({
              message: `알림 ${PAGE}`,
              exception: {
                values: [
                  {
                    type: 'Error',
                    value: `이동 실패 ${PAGE}`,
                    mechanism: { type: 'auto.browser.global_handlers.onerror', handled: false, data: { url: PAGE }, description: PAGE },
                    stacktrace: {
                      frames: [
                        { filename: PAGE, function: '?', lineno: 1, colno: 2, in_app: true, abs_path: PAGE, context_line: PAGE, vars: { url: PAGE } },
                        { filename: 'https://www.peaket.example/_next/static/chunks/a.js?dpl=d1', function: 'checkout', lineno: 10, colno: 5, in_app: true },
                      ],
                    },
                  },
                ],
              },
              fingerprint: ['checkout', PAGE],
              transaction: `/events/${ID}`,
              tags: { browserTraceId: 'b'.repeat(32), path: PAGE, route: `/events/${ID}` },
              contexts: { browser: { name: 'Chrome', version: '141', url: PAGE }, trace: { trace_id: 'c'.repeat(32), span_id: 'd'.repeat(16), data: { 'url.full': PAGE } } },
              sdk: { name: 'sentry.javascript.browser', version: '11.15.0', packages: [{ name: PAGE }], integrations: [PAGE] },
              debug_meta: { images: [{ code_file: PAGE }] },
              next_version_field: { deep: [PAGE] },
            }),
          },
        ],
        { event_id: PAGE, sent_at: PAGE, trace: { transaction: PAGE }, sdk: { name: PAGE } },
      ),
    );

    for (const leak of LEAKS) expect(raw.includes(leak), `${leak}이 넘긴 봉투에 있다: ${raw.slice(0, 1_200)}`).toBe(false);
    const [value] = event.exception.values;
    expect(event.exception.values).toHaveLength(1);
    expect(value).toEqual({
      type: 'Error',
      value: '이동 실패 https://www.peaket.example/(path)',
      mechanism: { type: 'auto.browser.global_handlers.onerror', handled: false },
      stacktrace: {
        frames: [
          { filename: 'https://www.peaket.example/(path)', function: '?', lineno: 1, colno: 2, in_app: true },
          { filename: 'https://www.peaket.example/_next/static/chunks/a.js', function: 'checkout', lineno: 10, colno: 5, in_app: true },
        ],
      },
    });
    expect(event.tags).toEqual({ browserTraceId: 'b'.repeat(32), route: '(unknown)' });
    expect(event.contexts).toEqual({ browser: { name: 'Chrome', version: '141' }, trace: { trace_id: 'c'.repeat(32), span_id: 'd'.repeat(16) } });
    expect(event.sdk).toEqual({ name: 'sentry.javascript.browser', version: '11.15.0', settings: { infer_ip: 'never' } });
    expect(Object.keys(event).sort()).toEqual(['contexts', 'environment', 'event_id', 'exception', 'fingerprint', 'level', 'message', 'platform', 'release', 'sdk', 'tags', 'timestamp', 'user']);
    // 봉투 머리도 꼴이 틀리면 옮기지 않는다: event_id는 빼고 sent_at은 수집기 시각이다
    expect(Object.keys(header).sort()).toEqual(['dsn', 'sent_at']);
    expect(header.sent_at).toBe(new Date(String(header.sent_at)).toISOString());
  });

  test('F0112U ⑤ 새 판 브라우저가 이미 바꾼 사건은 프레임·경로 틀·글·봉투 머리가 그대로다', async () => {
    const exception = {
      values: [
        {
          type: 'Error',
          value: '이동 실패 app:///events/[id]',
          mechanism: { type: 'auto.browser.global_handlers.onerror', handled: false },
          stacktrace: { frames: [{ filename: 'app:///events/[id]', function: '?', lineno: 1, colno: 2, in_app: true }, { filename: 'app:///(unknown)', function: '?' }, { filename: 'app:///(other)', function: '?' }] },
        },
      ],
    };
    const { header, event } = await forwardOne(envelope([{ type: 'event', body: eventBody({ message: '알림 app:///events/[id]', exception, tags: { route: '/events/[id]', browserTraceId: 'b'.repeat(32) } }) }]));
    expect(event.exception).toEqual(exception);
    expect(event.message).toBe('알림 app:///events/[id]');
    expect(event.tags).toEqual({ route: '/events/[id]', browserTraceId: 'b'.repeat(32) });
    expect(header).toEqual({ event_id: 'a'.repeat(32), sent_at: '2026-12-11T00:00:00.000Z', dsn: DSN });
  });

  test('F0112U ⑤ 지운 칸의 값은 다시 만든 사건의 글에도 남지 않는다(값 모으기가 다시 만들기보다 먼저다)', async () => {
    const { raw } = await forwardOne(envelope([{ type: 'event', body: eventBody({ message: `알림 ${PII.body} ${PII.cookie}`, fingerprint: [PII.extra] }) }]));
    for (const value of [PII.body, PII.cookie, PII.extra]) expect(raw.includes(value), value).toBe(false);
  });
});

describe('F0112U ⑤ 공개 입력이 전달을 멈추거나 글을 부풀리지 못한다', () => {
  /** 지우는 칸(extra)에만 값을 넣은 사건. 다른 지우는 칸은 비운다 */
  const bare = (patch: Record<string, unknown>) =>
    eventBody({ message: '짧은 글', exception: { values: [{ type: 'Error', value: 'x' }] }, fingerprint: ['checkout'], user: undefined, request: undefined, breadcrumbs: undefined, extra: undefined, server_name: undefined, contexts: {}, ...patch });

  async function run(body: string) {
    const fetch = recordingFetch();
    const forwarder = createSentryForwarder({ dsn: DSN, env: 'ci', fetch: fetch.fn });
    const started = performance.now();
    const { result } = await forwarder.forward(envelope([{ type: 'event', body }]));
    const ms = performance.now() - started;
    await forwarder.close();
    const sent = fetch.calls[0] ? (parseEnvelope(String(fetch.calls[0].init.body)).items[0]!.body as { message?: string; exception: { values: Array<{ value: string }> } }) : undefined;
    return { result, ms, calls: fetch.calls.length, sent };
  }

  // real-time: 자르기 전에 정규식을 걸면 수십 초 멈춘다(시험 리뷰 RV-02). 5초는 정상과 두 자릿수 넘게 떨어진 상한이다 FIX-sentry-frame-url-2026-12-14
  test.each([
    ['message', bare({ message: 'a'.repeat(60_000) })],
    ['예외 글', bare({ exception: { values: [{ type: 'Error', value: 'a'.repeat(60_000) }] } })],
  ])('F0112U ⑤ 봉투 상한(65,536바이트)에 가까운 %s도 5초 안에 잘라서 넘긴다', async (_what, body) => {
    const { result, ms, sent } = await run(body);
    expect(ms).toBeLessThan(5_000);
    expect(result).toBe('forwarded');
    expect(sent!.message!.length).toBeLessThanOrEqual(4_096);
    expect(sent!.exception.values[0]!.value.length).toBeLessThanOrEqual(4_096);
  }, 120_000);

  test('F0112U ⑤ 허용 칸으로 다시 만든 뒤에 lockEvent를 건다(로그인 정보가 든 주소도 출처만 남는다)', async () => {
    // 차례가 거꾸로면 이메일 꼴이 주소의 로그인 자리를 먼저 지워, 주소로 읽히지 않는다(정본 §11)
    const { result, sent } = await run(bare({ message: '이동 실패 https://u:p@www.peaket.example/events/evt-lumen-1025?token=query-secret' }));
    expect(result).toBe('forwarded');
    expect(sent!.message).toBe('이동 실패 https://www.peaket.example/(path)');
  });

  test('F0112U ⑤ 지울 값이 200개면 넘기고 201개면 넘기지 않고 invalid로 센다', async () => {
    // 200은 계획 '이메일 꼴' 절의 [가정]이다. 지울 값의 수 × 글 길이만큼 일이 든다
    const extra = (count: number) => ({ values: Array.from({ length: count }, (_, i) => `note-${String(i).padStart(4, '0')}`) });
    expect(await run(bare({ extra: extra(200) }))).toMatchObject({ result: 'forwarded', calls: 1 });
    expect(await run(bare({ extra: extra(201) }))).toMatchObject({ result: 'invalid', calls: 0 });
    // 같은 값은 하나로 센다
    expect(await run(bare({ extra: { values: Array.from({ length: 500 }, () => 'note-same') } }))).toMatchObject({ result: 'forwarded', calls: 1 });
  });

  test('F0112U ⑤ 지운 자리의 표시를 다음 값이 다시 찾지 않아 글이 부풀지 않는다', async () => {
    const mark = '[REDACTED]';
    const pieces: string[] = [];
    for (let length = 4; length <= mark.length; length += 1) for (let at = 0; at + length <= mark.length; at += 1) pieces.push(mark.slice(at, at + length));
    expect(pieces).toHaveLength(28);
    // 길이가 같은 값은 넣은 차례로 지울 수 있어 두 차례를 모두 본다
    for (const values of [['abcd', ...pieces], [...pieces, 'abcd']]) {
      const { result, sent } = await run(bare({ message: 'abcd'.repeat(1_000), extra: { values } }));
      expect(result).toBe('forwarded');
      expect(sent!.message!.length).toBeLessThanOrEqual(12_000);
      expect(sent!.message).not.toContain('abcd');
      expect(sent!.message).toContain(mark);
    }
    // 지운 자리를 잠깐 적어 두는 글자가 원문에 있어도 표시로 바뀌지 않는다
    const { sent } = await run(bare({ message: '앞\u0000뒤', extra: { values: ['abcd'] } }));
    expect(sent!.message).toBe('앞뒤');
  });
});
