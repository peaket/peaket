// F0112S ① [V-T39 ②] 브라우저 오류 SDK의 수집 잠금·표본·가림은 서버 잠금과 같고 개인정보를 싣지 않는다
// (F-01-12-sentry, OPS-070, ADR-0439·ADR-0356 결정 7, docs/observability.md §11, docs/frontend.md §5.16,
// docs/verification.md V-T39 ②, docs/security/asvs/frontend.md 14.2.3).
// 정본에서 가져온 값: 터널 `/_t/err`, 잠금(`sendDefaultPii: false`, `dataCollection` 일곱, `maxBreadcrumbs: 0`),
// 표본 웹 0.1·나머지 1.0 [가정], 허용 통합 넷, 가림 표시 `[REDACTED]`.
// 가짜는 경계 둘뿐이다: SDK `init`(네트워크를 열지 않는다)과 `fetch`(호출 0을 센다). 업무 로직(가림·경로 틀)은 진짜를 부른다.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ERROR_SAMPLE_RATES,
  SENTRY_TUNNEL,
  browserBeforeSend,
  browserSentryOptions,
  startBrowserErrorReporting,
  type BrowserErrorDeps,
  type BrowserErrorEvent,
} from '../src/sentry';
import { PII_TEXT_PATTERNS as BROWSER_PII_TEXT_PATTERNS, maskPiiText as browserMaskPiiText } from '../src/pii-text';
import { PII_TEXT_PATTERNS as SERVER_PII_TEXT_PATTERNS, maskPiiText as serverMaskPiiText } from '../../platform/src/pii-text';

const REPO = new URL('../../../', import.meta.url);
const readJson = (rel: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(rel, REPO), 'utf8')) as Record<string, unknown>;
const readText = (rel: string): string => readFileSync(new URL(rel, REPO), 'utf8');

const TELEMETRY_PKG = readJson('packages/telemetry/package.json');
const PLATFORM_PKG = readJson('packages/platform/package.json');
const LOCK = readText('pnpm-lock.yaml');

// 공개 키는 16진수다(서버 isSentryDsn의 `^\w+$`). `public-key`처럼 `-`가 있으면 틀린 DSN이다.
const DSN = 'https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/123';
const ROUTES = ['/events/[id]', '/booking/[eventId]/seats', '/my/tickets/[ticketId]', '/'];

/** 정본의 잠금 값(observability §11). 시험 값은 상수와 다르게 고른다 */
const LOCKED_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
} as const;

/** `browserSentryOptions`가 돌려주어야 하는 모양. SDK 판의 타입 이름이 바뀌어도 잠금 값은 이 모양으로 본다 */
interface OptionsLike {
  dsn?: string;
  release?: string;
  environment?: string;
  tunnel?: string;
  sendDefaultPii?: boolean;
  dataCollection?: unknown;
  maxBreadcrumbs?: number;
  autoSessionTracking?: boolean;
  sendClientReports?: boolean;
  attachStacktrace?: boolean;
  tracesSampleRate?: number;
  tracePropagationTargets?: readonly unknown[];
  defaultIntegrations?: boolean;
  enableLogs?: boolean;
  integrations: ReadonlyArray<{ name?: string }>;
  sampleRate?: number;
  beforeSend?: unknown;
}

type Init = NonNullable<BrowserErrorDeps['init']>;

/** 시험용 init: SDK를 띄우지 않고 넘어온 설정만 기록한다(네트워크를 열지 않는다) */
function fakeInit() {
  const calls: Parameters<Init>[] = [];
  const init = vi.fn<Init>((...args) => void calls.push(args));
  return { init, calls };
}

function fakeFetch() {
  return vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
}

/** 사건 하나. 허용 칸 밖(요청·쿠키·머리·본문·쿼리·이동 기록·추가 칸)에 표지를 가득 넣는다 */
function eventWithSecrets(overrides: Record<string, unknown> = {}): BrowserErrorEvent {
  return {
    event_id: 'a'.repeat(32),
    timestamp: 1_766_000_000,
    platform: 'javascript',
    level: 'error',
    release: 'dpl-123',
    environment: 'production',
    exception: {
      values: [
        {
          type: 'Error',
          value: '주문 실패 fan.secret@example.com 010-5555-0199 카드 4111 1111 1111 1111',
          stacktrace: { frames: [{ filename: 'https://www.peaket.example/_next/static/chunk.js', function: 'checkout' }] },
        },
      ],
    },
    message: '알림 fan.secret@example.com',
    fingerprint: ['checkout', '+821055550199'],
    transaction: '결제 4111-1111-1111-1111',
    tags: { browserTraceId: 'b'.repeat(32) },
    user: { id: 'AcctRef22_AcctRef22-Ab', email: 'fan.secret@example.com', ip_address: '203.0.113.77', username: 'fan' },
    request: {
      url: 'https://www.peaket.example/events/evt-lumen-1025?token=query-secret#frag',
      query_string: 'token=query-secret',
      cookies: { sid: 'cookie-secret' },
      headers: { 'x-fan-note': 'header-secret' },
      data: { email: 'fan.secret@example.com', phone: '010-5555-0199' },
    },
    breadcrumbs: [{ message: 'crumb-secret' }],
    extra: { note: 'extra-secret' },
    server_name: 'server-secret',
    contexts: {
      browser: { name: 'Chrome', version: '141' },
      os: { name: 'Windows' },
      device: { family: 'Desktop' },
      trace: { trace_id: 'c'.repeat(32), span_id: 'd'.repeat(16) },
      request: { url: 'https://www.peaket.example/events/evt-lumen-1025?token=query-secret', cookies: { sid: 'cookie-secret' } },
      runtime: { name: 'node' },
    },
    sdk: { name: 'sentry.javascript.browser', version: '11.15.0' },
    ...overrides,
  };
}

describe('F0112S ① [V-T39 ②] SDK 판·잠금', () => {
  it('F0112S ① [V-T39 ②] 브라우저와 서버 SDK는 같은 판(11.15.0)이고 텔레메트리 패키지가 sentry 하위 경로를 낸다', () => {
    // 정본: observability §11 'SDK 판은 브라우저와 서버 모두 Sentry JavaScript SDK 10.57.0 이상(같은 판)'.
    // 이 묶음은 서버 @sentry/core 11.15.0과 같은 판을 고른다(계획 §11.1).
    expect((TELEMETRY_PKG.dependencies as Record<string, string> | undefined)?.['@sentry/browser']).toBe('11.15.0');
    expect((PLATFORM_PKG.dependencies as Record<string, string> | undefined)?.['@sentry/core']).toBe('11.15.0');
    expect(LOCK).toContain("'@sentry/browser@11.15.0'");
    expect(LOCK).toContain("'@sentry/core@11.15.0'");

    const exported = (TELEMETRY_PKG.exports as Record<string, unknown> | undefined)?.['./sentry'];
    const target = typeof exported === 'string' ? exported : (exported as { default?: unknown; import?: unknown } | undefined)?.default ?? (exported as { import?: unknown } | undefined)?.import;
    expect(target).toBe('./src/sentry.ts');
    // 공용 모듈은 환경 변수를 읽지 않는다. DSN은 앱이 공개 값으로만 넘긴다(서버 DSN A가 브라우저로 새지 않게)
    expect(readText('packages/telemetry/src/sentry.ts')).not.toContain('PEAKET_SENTRY_DSN');
  });

  it('F0112S ① [V-T39 ②] 수집 잠금은 코드에 고정되고 터널·릴리스·환경·표본을 정본대로 넘긴다', () => {
    const options: OptionsLike = browserSentryOptions({ app: 'web', dsn: DSN, environment: 'production', release: 'dpl-123', routes: ROUTES });
    expect(SENTRY_TUNNEL).toBe('/_t/err');
    expect(options.dsn).toBe(DSN);
    expect(options.environment).toBe('production');
    expect(options.release).toBe('dpl-123');
    expect(options.tunnel).toBe('/_t/err');
    expect(options.sendDefaultPii).toBe(false);
    expect(options.dataCollection).toEqual(LOCKED_DATA_COLLECTION);
    expect(options.maxBreadcrumbs).toBe(0);
    expect(options.autoSessionTracking).toBe(false);
    expect(options.sendClientReports).toBe(false);
    expect(options.attachStacktrace).toBe(false);
    expect(options.enableLogs).toBe(false);
    // 성능 추적·전파는 켜지 않는다(browserTracing·sentry-trace·baggage)
    expect(options.tracesSampleRate).toBeUndefined();
    expect(options.tracePropagationTargets).toEqual([]);
    // 기본 통합을 켜면 breadcrumbs·httpContext·replay가 따라온다
    expect(options.defaultIntegrations).toBe(false);
    expect(typeof options.beforeSend).toBe('function');
  });

  it('F0112S ① [V-T39 ②] 허용 통합은 globalHandlers·dedupe·functionToString·linkedErrors뿐이고 추적·녹화·httpContext가 없다', () => {
    const options: OptionsLike = browserSentryOptions({ app: 'web', dsn: DSN, environment: 'production', routes: ROUTES });
    const names = options.integrations.map((i) => i.name).sort();
    expect(names).toEqual(['Dedupe', 'FunctionToString', 'GlobalHandlers', 'LinkedErrors']);
    for (const forbidden of ['BrowserTracing', 'Replay', 'HttpContext', 'Breadcrumbs', 'CaptureConsole', 'ExtraErrorData']) {
      expect(names, forbidden).not.toContain(forbidden);
    }
  });

  it('F0112S ① [V-T39 ②] 앱별 기본 오류 표본은 웹 0.1·나머지 1.0 [가정]이고 0보다 크고 1 이하다', () => {
    expect(DEFAULT_ERROR_SAMPLE_RATES).toEqual({ web: 0.1, partner: 1, console: 1, scanner: 1 });
    for (const [app, rate] of Object.entries(DEFAULT_ERROR_SAMPLE_RATES)) {
      const options: OptionsLike = browserSentryOptions({ app: app as keyof typeof DEFAULT_ERROR_SAMPLE_RATES, dsn: DSN, environment: 'production', routes: ROUTES });
      expect(options.sampleRate, app).toBe(rate);
      expect(rate, app).toBeGreaterThan(0);
      expect(rate, app).toBeLessThanOrEqual(1);
    }
    // 인자로 바꾼 표본도 그대로 쓴다
    const custom: OptionsLike = browserSentryOptions({ app: 'web', dsn: DSN, environment: 'production', routes: ROUTES, sampleRate: 0.25 });
    expect(custom.sampleRate).toBe(0.25);
  });
});

describe('F0112S ① [V-T39 ②] 끄는 조건·네트워크 0', () => {
  it('F0112S ① [V-T39 ②] DSN이 없거나 꼴이 틀리거나 local·ci 밖의 http://면 SDK를 만들지 않고 네트워크 호출도 0이다', () => {
    const base = { app: 'web' as const, environment: 'production', routes: ROUTES };
    const offCases: Array<[string | undefined, 'no-dsn' | 'invalid-dsn', string]> = [
      [undefined, 'no-dsn', '없음'],
      ['', 'no-dsn', '빈 값'],
      ['   ', 'no-dsn', '공백'],
      ['not a url', 'invalid-dsn', '주소 아님'],
      ['https://example.com/1', 'invalid-dsn', '공개 키 없음'],
      ['https://public@example.com/foo', 'invalid-dsn', '프로젝트 번호 자리'],
      ['https://public@example.com/1?x=1', 'invalid-dsn', '쿼리'],
      ['https://public@example.com/1#frag', 'invalid-dsn', '조각'],
      ['ftp://public@example.com/1', 'invalid-dsn', '스킴'],
      ['http://public@example.com/1', 'invalid-dsn', '운영 http'],
    ];
    for (const [dsn, reason, why] of offCases) {
      const { init } = fakeInit();
      const fetchFn = fakeFetch();
      const started = startBrowserErrorReporting({ ...base, dsn, deps: { init, fetch: fetchFn, href: 'https://www.peaket.example/' } });
      expect(started.enabled, why).toBe(false);
      expect(started.reason, why).toBe(reason);
      expect(init, why).not.toHaveBeenCalled();
      expect(fetchFn, why).not.toHaveBeenCalled();
      started.close();
    }

    // local·ci에서는 http:// 가짜 수신기를 받는다(서버 isSentryDsn과 같은 규칙)
    for (const environment of ['local', 'ci']) {
      const { init, calls } = fakeInit();
      const started = startBrowserErrorReporting({
        ...base,
        environment,
        dsn: 'http://public@127.0.0.1:9999/1',
        deps: { init, fetch: fakeFetch(), href: 'https://www.peaket.example/' },
      });
      expect(started.enabled, environment).toBe(true);
      expect(started.reason, environment).toBe('enabled');
      expect(calls, environment).toHaveLength(1);
      expect((calls[0]![0] as OptionsLike).tunnel).toBe('/_t/err');
      started.close();
    }
  });

  it('F0112S ① [V-T39 ②] 표본이 0 이하·1 초과·숫자가 아니면 시작하지 않고 init을 부르지 않는다', () => {
    for (const rate of [0, -0.5, 1.0001, Number.NaN, Number.POSITIVE_INFINITY]) {
      const { init } = fakeInit();
      const started = startBrowserErrorReporting({ app: 'web', dsn: DSN, environment: 'production', routes: ROUTES, sampleRate: rate, deps: { init, fetch: fakeFetch(), href: 'https://www.peaket.example/' } });
      expect(started.enabled, String(rate)).toBe(false);
      expect(init, String(rate)).not.toHaveBeenCalled();
      started.close();
    }
    for (const rate of [0.0001, 0.5, 1]) {
      const { init, calls } = fakeInit();
      const started = startBrowserErrorReporting({ app: 'web', dsn: DSN, environment: 'production', routes: ROUTES, sampleRate: rate, deps: { init, fetch: fakeFetch(), href: 'https://www.peaket.example/' } });
      expect(started.enabled, String(rate)).toBe(true);
      expect((calls[0]![0] as OptionsLike).sampleRate, String(rate)).toBe(rate);
      started.close();
    }
  });

  it('F0112S ① [V-T39 ②] DSN이 있으면 init을 한 번 부르고 close는 두 번 불러도 던지지 않는다', () => {
    const { init, calls } = fakeInit();
    const started = startBrowserErrorReporting({ app: 'partner', dsn: DSN, environment: 'staging', release: 'dpl-9', routes: ROUTES, deps: { init, fetch: fakeFetch(), href: 'https://partner.peaket.example/' } });
    expect(started.enabled).toBe(true);
    expect(started.reason).toBe('enabled');
    expect(init).toHaveBeenCalledTimes(1);
    expect((calls[0]![0] as OptionsLike).dsn).toBe(DSN);
    started.close();
    started.close();
  });
});

describe('F0112S ① [V-T39 ②] beforeSend 가림', () => {
  it('F0112S ① [V-T39 ②] 요청·이동 기록·추가 칸·서버 이름을 지우고 사용자는 id만, 문맥은 browser·os·device·trace만 남긴다', () => {
    const out = browserBeforeSend(eventWithSecrets(), { routes: ROUTES, href: 'https://www.peaket.example/' });
    if (out === null) throw new Error('일반 오류 사건이 버려졌다');
    expect(out.request).toBeUndefined();
    expect(out.breadcrumbs).toBeUndefined();
    expect(out.extra).toBeUndefined();
    expect(out.server_name).toBeUndefined();
    expect(out.user).toEqual({ id: 'AcctRef22_AcctRef22-Ab' });
    expect(Object.keys(out.contexts ?? {}).sort()).toEqual(['browser', 'device', 'os', 'trace']);
    expect(out.sdk).toEqual({ name: 'sentry.javascript.browser', version: '11.15.0', settings: { infer_ip: 'never' } });
    // 허용 칸은 남긴다(묶기·찾기에 쓴다)
    expect(out.event_id).toBe('a'.repeat(32));
    expect(out.level).toBe('error');
    expect(out.release).toBe('dpl-123');
    expect(out.environment).toBe('production');
    expect(out.tags?.browserTraceId).toBe('b'.repeat(32));
  });

  it('F0112S ① [V-T39 ②] 이메일·전화·카드 글은 [REDACTED]로 바뀌고 쿼리 주소·쿠키·머리·본문 값은 사건 어디에도 없다', () => {
    const out = browserBeforeSend(eventWithSecrets(), { routes: ROUTES, href: 'https://www.peaket.example/' });
    if (out === null) throw new Error('일반 오류 사건이 버려졌다');
    const text = JSON.stringify(out);
    for (const leaked of [
      'fan.secret@example.com',
      '010-5555-0199',
      '+821055550199',
      '4111 1111 1111 1111',
      '4111-1111-1111-1111',
      'query-secret',
      'token=',
      'cookie-secret',
      'header-secret',
      'crumb-secret',
      'extra-secret',
      'server-secret',
      '203.0.113.77',
      'evt-lumen-1025',
    ]) {
      expect(text, leaked).not.toContain(leaked);
    }
    expect(text).toContain('[REDACTED]');
    const [exception] = out.exception?.values ?? [];
    expect(exception?.value).toBe('주문 실패 [REDACTED] [REDACTED] 카드 [REDACTED]');
    expect(out.message).toBe('알림 [REDACTED]');
    expect(out.fingerprint).toEqual(['checkout', '[REDACTED]']);
    // 이름은 보통 주소 경로라 버린다. 같은 뜻이 tags.route에 있다(FIX-sentry-frame-url-2026-12-14)
    expect(out.transaction).toBeUndefined();
  });

  it('F0112S ① [V-T39 ②] 경로는 사건의 요청 주소나 location.href에서 경로 템플릿으로 바꿔 route 태그에 싣고, 모르는 틀은 (unknown)이다', () => {
    const fromRequest = browserBeforeSend(eventWithSecrets(), { routes: ROUTES, href: 'https://www.peaket.example/' });
    if (fromRequest === null) throw new Error('사건이 버려졌다');
    expect(fromRequest.tags?.route).toBe('/events/[id]');

    const noRequest = eventWithSecrets();
    delete noRequest.request;
    const fromHref = browserBeforeSend(noRequest, { routes: ROUTES, href: 'https://www.peaket.example/my/tickets/t-1?ref=mail#top' });
    if (fromHref === null) throw new Error('사건이 버려졌다');
    expect(fromHref.tags?.route).toBe('/my/tickets/[ticketId]');
    expect(JSON.stringify(fromHref)).not.toContain('ref=mail');

    const unknown = eventWithSecrets({ request: { url: 'https://www.peaket.example/some/user-42/secret?token=query-secret' } });
    const unknownOut = browserBeforeSend(unknown, { routes: ROUTES, href: 'https://www.peaket.example/' });
    if (unknownOut === null) throw new Error('사건이 버려졌다');
    expect(unknownOut.tags?.route).toBe('(unknown)');
    expect(JSON.stringify(unknownOut)).not.toContain('user-42');
  });

  it('F0112S ① [V-T39 ②] 사용자 id가 없거나 글자가 아니면 user를 지우고, 빈 글자 id도 싣지 않는다', () => {
    for (const user of [undefined, {}, { id: '' }, { id: 42 }, { email: 'fan@example.com' }]) {
      const input = eventWithSecrets();
      if (user === undefined) delete input.user;
      else input.user = user;
      const out = browserBeforeSend(input, { routes: ROUTES, href: 'https://www.peaket.example/' });
      if (out === null) throw new Error('사건이 버려졌다');
      expect(out.user, JSON.stringify(user)).toBeUndefined();
    }
  });

  it('F0112S ① [V-T39 ②] ResizeObserver·AbortError·확장 프로그램 출처 오류는 보내지 않는다', () => {
    const cases: BrowserErrorEvent[] = [
      eventWithSecrets({ exception: { values: [{ type: 'Error', value: 'ResizeObserver loop limit exceeded' }] } }),
      eventWithSecrets({ exception: { values: [{ type: 'AbortError', value: 'The user aborted a request.' }] } }),
      eventWithSecrets({ exception: { values: [{ type: 'Error', value: 'boom', stacktrace: { frames: [{ filename: 'chrome-extension://abcdef/content.js' }] } }] } }),
      eventWithSecrets({ exception: { values: [{ type: 'Error', value: 'boom', stacktrace: { frames: [{ filename: 'moz-extension://abcdef/content.js' }] } }] } }),
      eventWithSecrets({ exception: { values: [{ type: 'Error', value: 'boom', stacktrace: { frames: [{ filename: 'safari-extension://abcdef/content.js' }] } }] } }),
    ];
    for (const event of cases) {
      expect(browserBeforeSend(event, { routes: ROUTES, href: 'https://www.peaket.example/' }), JSON.stringify(event.exception)).toBeNull();
    }
  });
});

describe('F0112S ① [V-T39 ②] 개인정보 꼴 대조', () => {
  it('F0112S ① [V-T39 ②] 브라우저 가림 규칙은 pii-patterns.json과 서버 규칙에 글자까지 같다', () => {
    const source = JSON.parse(readText('packages/platform/src/pii-patterns.json')) as { patterns: unknown[] };
    expect(BROWSER_PII_TEXT_PATTERNS).toEqual(source.patterns);
    expect(SERVER_PII_TEXT_PATTERNS).toEqual(source.patterns);
    expect(BROWSER_PII_TEXT_PATTERNS).toEqual(SERVER_PII_TEXT_PATTERNS);
  });

  it('F0112S ① [V-T39 ②] 같은 입력은 브라우저와 서버 가림이 같은 결과를 낸다', () => {
    const inputs = [
      '메일 fan.secret@example.com 로그인',
      '전화 +821055550199',
      '전화 010-5555-0199',
      '카드 4111 1111 1111 1111 끝',
      '카드 4111111111111111 끝',
      '계좌 /bank-accounts/123-456-789/holder 조회',
      '섞임 fan@example.com 010-1234-5678 4111-1111-1111-1111',
    ];
    for (const input of inputs) expect(browserMaskPiiText(input), input).toBe(serverMaskPiiText(input));
    expect(browserMaskPiiText('fan@example.com')).toBe('[REDACTED]');
    expect(browserMaskPiiText(42)).toBe(42);
  });
});

describe('F0112L ③ SDK가 늦게 켜질 때 모아 둔 오류를 같은 잠금으로 넘긴다', () => {
  type Capture = NonNullable<BrowserErrorDeps['capture']>;
  type Queued = NonNullable<Parameters<typeof startBrowserErrorReporting>[0]['queued']>;

  // 사건의 칸은 브라우저의 ErrorEvent(error·message)·PromiseRejectionEvent(reason)와 같다(Node에는 두 클래스가 없다)
  const errorEvent = (error: unknown, message: string) => Object.assign(new Event('error'), { error, message }) as ErrorEvent;
  const rejection = (reason: unknown) => Object.assign(new Event('unhandledrejection'), { reason }) as PromiseRejectionEvent;

  /** 부른 차례를 한 줄로 적는 바깥 경계 셋 */
  function boundary(events: ReturnType<Queued>) {
    const order: string[] = [];
    const captured: Array<Parameters<Capture>> = [];
    const init = vi.fn<Init>(() => void order.push('init'));
    const queued = vi.fn<Queued>(() => {
      order.push('queued');
      return events;
    });
    const capture = vi.fn<Capture>((...args) => {
      order.push('capture');
      captured.push(args);
    });
    const fetcher = fakeFetch();
    return { order, captured, init, queued, capture, fetcher, deps: { init, capture, fetch: fetcher, href: 'https://www.peaket.example/' } };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('F0112L ③ 차례는 init → queued → capture이고, 값과 handled: false·종류를 난 차례로 넘기며 스스로 보내지 않는다', () => {
    const error = new Error('첫 화면 오류');
    const reason = new TypeError('거절 이유');
    const b = boundary([errorEvent(error, 'Uncaught Error: 첫 화면 오류'), errorEvent(null, 'Script error.'), rejection(reason), rejection('글자뿐인 거절')]);
    const started = startBrowserErrorReporting({ app: 'web', dsn: DSN, environment: 'ci', routes: ROUTES, queued: b.queued, deps: b.deps });

    expect(started.enabled).toBe(true);
    // SDK가 자기 듣기를 건(init) 뒤에 시작 조각의 듣기를 떼야(queued) 비는 틈이 없다
    expect(b.order).toEqual(['init', 'queued', 'capture', 'capture', 'capture', 'capture']);
    const onerror = { mechanism: { handled: false, type: 'auto.browser.global_handlers.onerror' } };
    const onunhandledrejection = { mechanism: { handled: false, type: 'auto.browser.global_handlers.onunhandledrejection' } };
    expect(b.captured).toEqual([
      [error, onerror],
      ['Script error.', onerror],
      [reason, onunhandledrejection],
      ['글자뿐인 거절', onunhandledrejection],
    ]);
    expect(b.captured[0]![0]).toBe(error);
    expect(b.captured[2]![0]).toBe(reason);
    // 대기열은 SDK의 가림·표본을 거쳐야 한다. 이 모듈이 직접 보내지 않는다
    expect(b.fetcher).not.toHaveBeenCalled();
    started.close();
  });

  it('F0112L ③ 모아 둔 오류가 없으면 capture를 부르지 않고, queued를 주지 않아도 켜진다', () => {
    const b = boundary([]);
    expect(startBrowserErrorReporting({ app: 'scanner', dsn: DSN, environment: 'ci', routes: ROUTES, queued: b.queued, deps: b.deps }).enabled).toBe(true);
    expect(b.order).toEqual(['init', 'queued']);
    const alone = boundary([]);
    expect(startBrowserErrorReporting({ app: 'scanner', dsn: DSN, environment: 'ci', routes: ROUTES, deps: alone.deps }).enabled).toBe(true);
    expect(alone.order).toEqual(['init']);
  });

  it('F0112L ③ DSN 없음·틀린 꼴·틀린 표본·init 예외면 대기열을 비우기만 하고 하나도 보내지 않는다', () => {
    const cases: Array<[string, { dsn?: string; sampleRate?: number; initThrows?: boolean }, string]> = [
      ['DSN 없음', { dsn: undefined }, 'no-dsn'],
      ['DSN 공백', { dsn: '   ' }, 'no-dsn'],
      ['틀린 DSN', { dsn: 'https://o1.ingest.sentry.io/123' }, 'invalid-dsn'],
      ['표본 0', { dsn: DSN, sampleRate: 0 }, 'invalid-sample-rate'],
      ['표본 1 초과', { dsn: DSN, sampleRate: 1.5 }, 'invalid-sample-rate'],
      ['init 예외', { dsn: DSN, initThrows: true }, 'invalid-dsn'],
    ];
    for (const [name, { dsn, sampleRate, initThrows }, reason] of cases) {
      const b = boundary([errorEvent(new Error('남은 오류'), '남은 오류'), rejection('남은 거절')]);
      if (initThrows) {
        b.init.mockImplementation(() => {
          throw new Error('SDK가 설정을 거절했다');
        });
      }
      const started = startBrowserErrorReporting({
        app: 'web', dsn, environment: 'production', routes: ROUTES, queued: b.queued, deps: b.deps,
        ...(sampleRate === undefined ? {} : { sampleRate }),
      });
      expect(started.enabled, name).toBe(false);
      expect(started.reason, name).toBe(reason);
      expect(b.queued, name).toHaveBeenCalledTimes(1);
      expect(b.capture, name).not.toHaveBeenCalled();
      expect(b.fetcher, name).not.toHaveBeenCalled();
    }
  });

  it('F0112L ③ 바깥 경계를 바꾸지 않은 진짜 SDK로도 모아 둔 오류가 가림을 거쳐 같은 출처 터널로 간다', async () => {
    const bodies: Array<{ url: string; body: string }> = [];
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
      bodies.push({ url: String(input), body: typeof init?.body === 'string' ? init.body : new TextDecoder().decode(init?.body as Uint8Array) });
      return new Response(null, { status: 204 });
    }));
    const started = startBrowserErrorReporting({
      app: 'scanner', dsn: DSN, environment: 'ci', routes: ROUTES,
      queued: () => [errorEvent(new Error('입장 실패 fan.secret@example.com 010-5555-0199'), '입장 실패'), rejection(new Error('거절 4111 1111 1111 1111'))],
    });
    expect(started.enabled).toBe(true);
    await vi.waitFor(() => expect(bodies).toHaveLength(2));
    started.close();
    expect(bodies.map((b) => new URL(b.url, 'https://www.peaket.example').pathname)).toEqual(['/_t/err', '/_t/err']);
    const events = bodies.map((b) => {
      expect(b.body).not.toMatch(/fan\.secret@example\.com|010-5555-0199|4111 1111 1111 1111/);
      const item = b.body.split('\n').map((line) => JSON.parse(line) as Record<string, unknown>).find((o) => 'exception' in o);
      return item as unknown as { exception: { values: Array<{ value: string; mechanism: { handled: boolean; type: string } }> } };
    });
    expect(events.map((e) => e.exception.values[0]!.value)).toEqual(['입장 실패 [REDACTED] [REDACTED]', '거절 [REDACTED]']);
    expect(events.map((e) => e.exception.values[0]!.mechanism)).toEqual([
      { handled: false, type: 'auto.browser.global_handlers.onerror' },
      { handled: false, type: 'auto.browser.global_handlers.onunhandledrejection' },
    ]);
  });
});

describe('F0112U ④ 스택 줄의 화면 주소는 경로 틀로 바뀌어 나간다', () => {
  const PAGE = 'https://www.peaket.example/events/evt-lumen-1025?token=query-secret&q=아이유#frag-secret';
  const LEAKS = ['evt-lumen-1025', 'query-secret', 'token=', 'frag-secret', '아이유', encodeURIComponent('아이유'), 'fan.secret@example.com', '010-5555-0199'];

  it('F0112U ④ beforeSend는 프레임과 글의 화면 주소를 바꾸고 모르는 안쪽 칸을 버린다', () => {
    const event = eventWithSecrets({
      exception: {
        values: [{ type: 'Error', value: `이동 실패 ${PAGE}`, mechanism: { type: 'generic', handled: false, data: { url: PAGE } }, stacktrace: { frames: [{ filename: PAGE, function: '?', lineno: 3, colno: 4, in_app: true, abs_path: PAGE, vars: { PAGE } }] } }],
      },
      contexts: { trace: { trace_id: 'c'.repeat(32), span_id: 'd'.repeat(16), data: { 'url.full': PAGE } } },
      tags: { browserTraceId: 'b'.repeat(32), path: PAGE },
    });
    const out = browserBeforeSend(event, { routes: ROUTES, href: PAGE });
    if (out === null) throw new Error('일반 오류 사건이 버려졌다');
    const text = JSON.stringify(out);
    for (const leak of LEAKS) expect(text.includes(leak), `${leak}이 남았다: ${text.slice(0, 800)}`).toBe(false);
    expect(out.exception?.values).toEqual([
      { type: 'Error', value: '이동 실패 app:///events/[id]', mechanism: { type: 'generic', handled: false }, stacktrace: { frames: [{ filename: 'app:///events/[id]', function: '?', lineno: 3, colno: 4, in_app: true }] } },
    ]);
    expect(out.contexts).toEqual({ trace: { trace_id: 'c'.repeat(32), span_id: 'd'.repeat(16) } });
    expect(out.tags).toEqual({ browserTraceId: 'b'.repeat(32), route: '/events/[id]' });
  });

  it('F0112U ④ 사파리 웹 확장 프로그램의 오류는 보내지 않는다', () => {
    const from = (filename: string) => browserBeforeSend(eventWithSecrets({ exception: { values: [{ type: 'Error', value: 'x', stacktrace: { frames: [{ filename }] } }] } }), { routes: ROUTES, href: PAGE });
    expect(from('safari-web-extension://1234-5678/content.js')).toBeNull();
    expect(from('https://www.peaket.example/assets/a.js')).not.toBeNull();
  });
});
