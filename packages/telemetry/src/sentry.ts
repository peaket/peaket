// 브라우저 오류 수집(F-01-12-sentry, OPS-070, ADR-0439 결정 7 후속, ADR-0356 결정 7, docs/observability.md §11,
// docs/frontend.md §5.16, docs/security/asvs/frontend.md 14.2.3, 시험 F0112S ①②·[V-T39 ②]).
// - 이 파일 하나가 브라우저 SDK 초기화·수집 잠금·가림·터널을 잠근다. 앱은 공개 DSN만 넘기고 설정을 바꾸지 못한다.
// - 오류는 같은 출처 터널 `/_t/err`로만 보낸다(CSP connect-src에 Sentry 출처를 넣지 않는다).
// - 사용자 정보·쿠키·머리·본문·쿼리를 모으지 않고, beforeSend가 허용 칸만 남긴 뒤 서버와 같은 꼴로 이메일·전화번호·카드번호를 가린다.
// - SDK가 오기 전에 난 오류는 시작 조각(./sentry-lazy)이 모아 두고, init 다음에 captureException으로 넘겨 같은 가림·표본을 거친다(FIX-sentry-lazy-2026-12-14).
// - 환경 변수를 직접 읽지 않는다. DSN은 앱이 공개 값으로만 넘긴다(서버 키가 브라우저 묶음으로 새지 않게).
import {
  captureException as captureSdkException,
  close as closeSdk,
  dedupeIntegration,
  functionToStringIntegration,
  globalHandlersIntegration,
  init as initSdk,
  linkedErrorsIntegration,
  type BrowserOptions,
} from '@sentry/browser';
import { isSentryDsn } from '@peaket/platform/sentry-dsn';
import { maskPiiText } from './pii-text';
import type { QueuedErrorEvent, TakeQueuedErrors } from './sentry-lazy';

export type BrowserApp = 'web' | 'partner' | 'console' | 'scanner';

/** 같은 출처 오류 터널. 수집기(services/telemetry-ingest)가 받아 검사·가림한 뒤 Sentry로 넘긴다 */
export const SENTRY_TUNNEL = '/_t/err';

/** 앱별 기본 오류 표본. 값은 빌드 환경 변수로만 바꾸고 기본값은 코드에 고정한다(계획 §3.1, 웹 0.1은 무료 등급 보호) */
export const DEFAULT_ERROR_SAMPLE_RATES: Readonly<Record<BrowserApp, number>> = Object.freeze({ web: 0.1, partner: 1, console: 1, scanner: 1 });

/** 전역 듣기가 잡은 오류라고 SDK에 알리는 표시(우리 코드가 처리한 오류가 아니다) */
export interface CaptureHint {
  mechanism: { handled: false; type: string };
}

/** 시험용 바깥 경계. SDK를 띄우지 않고 init·capture·fetch·href를 바꿔 끼운다 */
export interface BrowserErrorDeps {
  init(o: unknown): void;
  capture?(error: unknown, hint: CaptureHint): void;
  fetch: typeof fetch;
  href: string;
}

export interface BrowserErrorOptions {
  app: BrowserApp;
  dsn: string | undefined;
  /** local | ci | staging | production */
  environment: string;
  /** 배포 ID(dpl). 없으면 생략 */
  release?: string;
  /** 경로 템플릿 목록(예: /events/[id]) */
  routes: readonly string[];
  /** 오류 사건 표본. 0보다 크고 1 이하만 받는다. 기본값은 앱별 상수 */
  sampleRate?: number;
  /** 시작 조각이 모아 둔 오류를 꺼내는 함수. 켜지 못하면 꺼내서 버린다 */
  queued?: TakeQueuedErrors;
  /** 시험용. 기본은 window.location·document·fetch */
  deps?: BrowserErrorDeps;
}

/** Sentry 사건 모양 가운데 이 모듈이 읽는 칸. 시험이 가림을 직접 본다 */
export interface BrowserErrorEvent {
  event_id?: string;
  timestamp?: number;
  platform?: string;
  level?: string;
  release?: string;
  environment?: string;
  exception?: {
    values?: Array<{
      type?: unknown;
      value?: unknown;
      stacktrace?: { frames?: Array<{ filename?: unknown; [key: string]: unknown }>; [key: string]: unknown };
      [key: string]: unknown;
    }>;
  };
  message?: unknown;
  fingerprint?: unknown[];
  transaction?: unknown;
  tags?: Record<string, string>;
  user?: { id?: unknown; [key: string]: unknown };
  request?: { url?: unknown; [key: string]: unknown };
  breadcrumbs?: unknown[];
  extra?: Record<string, unknown>;
  server_name?: string;
  contexts?: Record<string, unknown>;
  sdk?: { name?: string; version?: string; settings?: unknown; [key: string]: unknown };
  [key: string]: unknown;
}

/** `browserSentryOptions`가 돌려주는 모양. SDK 판의 타입 이름이 바뀌어도 잠금 값은 이 모양으로 본다 */
export interface BrowserSentryOptions {
  dsn?: string | undefined;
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
  beforeSend?: (event: BrowserErrorEvent) => BrowserErrorEvent | null;
}

export type BrowserErrorStart =
  | { enabled: false; reason: 'no-dsn' | 'invalid-dsn' | 'invalid-sample-rate'; close(): void }
  | { enabled: true; reason: 'enabled'; close(): void };

/** 수집 잠금(코드에 고정, 인자로 못 바꿈). Sentry 기본값은 사용자 IP·쿠키·머리·본문·쿼리를 모은다 */
const LOCKED_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
} as const;

/** 허용하는 통합 넷. 기본 통합을 켜면 breadcrumbs·httpContext·replay가 따라온다 */
function allowedIntegrations() {
  return [globalHandlersIntegration(), dedupeIntegration(), functionToStringIntegration(), linkedErrorsIntegration()];
}

/** 사건에 남기는 칸. request·breadcrumbs·extra·server_name·user의 다른 칸은 지운다 */
const KEPT_EVENT_KEYS: readonly string[] = [
  'event_id', 'timestamp', 'platform', 'level', 'release', 'environment',
  'exception', 'tags', 'contexts', 'sdk', 'fingerprint', 'transaction', 'message',
];

/** 남기는 문맥. 브라우저 사건에는 실행 환경(runtime)이 없고, 서버 사건에는 browser·device가 없다 */
const KEPT_CONTEXTS = new Set(['browser', 'os', 'device', 'trace']);

/** 버리는 확장 프로그램 출처. 우리 코드가 아닌 오류가 쿼터를 태우지 않게 한다 */
const EXTENSION_ORIGIN = /^(?:chrome-extension|moz-extension|safari-extension):/;

function currentHref(deps?: BrowserErrorDeps): string {
  if (deps) return deps.href;
  return typeof window !== 'undefined' ? window.location.href : '';
}

function segmentsOf(pathname: string): string[] {
  return pathname.split('/').filter((s) => s.length > 0);
}

/**
 * 실제 주소를 경로 템플릿으로 바꾼다. 틀이 여럿 맞으면 고정 조각이 많은 틀을 고른다(예: /events/new가 /events/[id]보다 먼저).
 * 모르는 틀은 `(unknown)`이다. 쿼리·조각은 쓰지 않는다
 */
export function routeTemplate(url: string, routes: readonly string[]): string {
  let pathname: string;
  try {
    pathname = new URL(url, 'https://peaket.invalid/').pathname;
  } catch {
    return '(unknown)';
  }
  const actual = segmentsOf(pathname);
  let best: string | undefined;
  let bestFixed = -1;
  for (const route of routes) {
    const want = segmentsOf(route);
    if (want.length !== actual.length) continue;
    let fixed = 0;
    let matches = true;
    for (let i = 0; i < want.length; i += 1) {
      const segment = want[i]!;
      if (/^\[.+\]$/.test(segment)) continue;
      if (segment !== actual[i]) {
        matches = false;
        break;
      }
      fixed += 1;
    }
    if (matches && fixed > bestFixed) {
      best = route;
      bestFixed = fixed;
    }
  }
  return best ?? '(unknown)';
}

/** API 4xx·5xx 실패는 RUM apiFail이 세므로 중복 집계하지 않는다. 브라우저가 낸 런타임 오류만 보낸다 */
function shouldDrop(event: BrowserErrorEvent): boolean {
  for (const value of event.exception?.values ?? []) {
    if (value?.type === 'AbortError') return true;
    if (typeof value?.value === 'string' && value.value.startsWith('ResizeObserver loop')) return true;
    for (const frame of value?.stacktrace?.frames ?? []) {
      if (typeof frame?.filename === 'string' && EXTENSION_ORIGIN.test(frame.filename)) return true;
    }
  }
  return false;
}

function maskEventText(event: Record<string, unknown>): void {
  const exception = event.exception as { values?: Array<{ value?: unknown }> } | undefined;
  for (const value of exception?.values ?? []) if (value && typeof value === 'object') value.value = maskPiiText(value.value);
  const message = event.message;
  if (typeof message === 'string') event.message = maskPiiText(message);
  else if (message && typeof message === 'object') {
    const m = message as Record<string, unknown>;
    for (const key of ['message', 'formatted']) m[key] = maskPiiText(m[key]);
    if (Array.isArray(m.params)) m.params = m.params.map((p) => maskPiiText(p));
  }
  if (Array.isArray(event.fingerprint)) event.fingerprint = event.fingerprint.map((f) => maskPiiText(f));
  event.transaction = maskPiiText(event.transaction);
  if (event.transaction === undefined) delete event.transaction;
}

/**
 * beforeSend: 허용 칸만 남기고 → 사용자는 id(가명 accountRef)만 → 경로는 템플릿 태그 하나로 → 이메일·전화번호·카드번호 꼴 가림.
 * 버릴 사건은 null이다
 */
export function browserBeforeSend(event: BrowserErrorEvent, o: { routes: readonly string[]; href: string }): BrowserErrorEvent | null {
  if (shouldDrop(event)) return null;

  const kept: Record<string, unknown> = {};
  for (const key of KEPT_EVENT_KEYS) if (key in event) kept[key] = event[key];

  const id = event.user?.id;
  if (typeof id === 'string' && id.length > 0) kept.user = { id };
  else delete kept.user;

  const contexts = (event.contexts ?? {}) as Record<string, unknown>;
  kept.contexts = Object.fromEntries(Object.entries(contexts).filter(([key]) => KEPT_CONTEXTS.has(key)));

  const sdk = (event.sdk ?? {}) as Record<string, unknown>;
  kept.sdk = { ...sdk, settings: { infer_ip: 'never' } };

  const sourceUrl = typeof event.request?.url === 'string' ? event.request.url : o.href;
  const tags = { ...(event.tags ?? {}), route: routeTemplate(sourceUrl, o.routes) };
  kept.tags = tags;

  maskEventText(kept);
  return kept as BrowserErrorEvent;
}

/**
 * SDK 옵션. 잠금 값은 인자로 바꾸지 못한다. 표본은 오류 사건 표본이고 성능 표본(tracesSampleRate)은 켜지 않는다
 */
export function browserSentryOptions(o: BrowserErrorOptions): BrowserSentryOptions {
  const sampleRate = o.sampleRate ?? DEFAULT_ERROR_SAMPLE_RATES[o.app];
  const href = currentHref(o.deps);
  return {
    dsn: o.dsn,
    environment: o.environment,
    ...(o.release ? { release: o.release } : {}),
    tunnel: SENTRY_TUNNEL,
    sendDefaultPii: false,
    dataCollection: LOCKED_DATA_COLLECTION,
    maxBreadcrumbs: 0,
    attachStacktrace: false,
    autoSessionTracking: false,
    sendClientReports: false,
    enableLogs: false,
    tracePropagationTargets: [],
    defaultIntegrations: false,
    integrations: allowedIntegrations(),
    sampleRate,
    beforeSend: (event: BrowserErrorEvent) => browserBeforeSend(event, { routes: o.routes, href }),
  };
}

function disabled(reason: 'no-dsn' | 'invalid-dsn' | 'invalid-sample-rate'): BrowserErrorStart {
  return { enabled: false, reason, close: () => {} };
}

function isSampleRate(value: number): boolean {
  return Number.isFinite(value) && value > 0 && value <= 1;
}

/** 모아 둔 사건에서 오류 값과 종류를 꺼낸다. 종류 이름은 SDK의 전역 듣기가 쓰는 것과 같다 */
function captureQueuedError(event: QueuedErrorEvent, capture: NonNullable<BrowserErrorDeps['capture']>): void {
  if ('reason' in event) capture(event.reason, { mechanism: { handled: false, type: 'auto.browser.global_handlers.onunhandledrejection' } });
  else capture(event.error ?? event.message, { mechanism: { handled: false, type: 'auto.browser.global_handlers.onerror' } });
}

/**
 * 오류 수집을 켜고, 그 전에 모아 둔 오류를 넘긴다. DSN이 없거나 꼴이 틀리거나 표본이 범위 밖이면 SDK를 만들지 않고 네트워크 호출도 없다.
 * Sentry는 켜기/끄기 로그를 스스로 남기므로 이 모듈은 DSN 값을 출력하지 않는다
 */
export function startBrowserErrorReporting(o: BrowserErrorOptions): BrowserErrorStart {
  const started = startSdk(o);
  // SDK가 자기 듣기를 건 뒤에 꺼내야 비는 틈이 없다. 켜지 못했어도 꺼내서 시작 조각의 듣기를 멈춘다
  const queued = o.queued?.() ?? [];
  if (!started.enabled) return started;
  const capture = o.deps ? o.deps.capture : captureSdkException;
  if (capture) for (const event of queued) captureQueuedError(event, capture);
  return started;
}

function startSdk(o: BrowserErrorOptions): BrowserErrorStart {
  const dsn = o.dsn?.trim();
  if (!dsn) return disabled('no-dsn');
  if (!isSentryDsn(dsn, o.environment)) return disabled('invalid-dsn');
  const sampleRate = o.sampleRate ?? DEFAULT_ERROR_SAMPLE_RATES[o.app];
  if (!isSampleRate(sampleRate)) return disabled('invalid-sample-rate');

  let closed = false;
  try {
    const options = browserSentryOptions({ ...o, dsn, sampleRate });
    if (o.deps) o.deps.init(options);
    else initSdk(options as unknown as BrowserOptions);
  } catch {
    // SDK가 설정을 거절해도 앱은 계속 돈다. DSN 값은 남기지 않는다
    return disabled('invalid-dsn');
  }

  return {
    enabled: true,
    reason: 'enabled',
    close(): void {
      if (closed) return;
      closed = true;
      // 시험은 init을 바꿔 끼우므로 SDK를 닫지 않는다
      if (o.deps) return;
      try {
        void closeSdk(2_000);
      } catch {
        // 닫기 실패로 화면이 멈추지 않게 삼킨다
      }
    },
  };
}
