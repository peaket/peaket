// 서버 오류 수집(Sentry 호환 받는 곳, docs/observability.md §11, ADR-0356 결정 4, V-T39 ①).
// - 켜는 곳은 createService 하나다. 받는 곳 주소(DSN)는 PEAKET_SENTRY_DSN이고, 비면 끈다(네트워크 호출 없음).
// - 수집 설정 잠금(사용자 정보·본문·쿠키·머리·쿼리를 모으지 않음, beforeSend 마스킹)은 이 파일 안에 고정한다.
//   이용자 가명(accountRef)과 추적 ID도 나라 밖으로 보내지 않는다(ADR-0552). 잇는 값은 우리 로그 줄에 적는 사건 ID(errorEventId)다.
//   인자로 바꾸지 못한다(서비스마다 설정이 달라지지 않게).
// - Sentry 패키지는 @sentry/core 하나다. @sentry/node처럼 자기 OpenTelemetry 설정·자동 계측을 띄우지 않는다(ADR-0356 결정 4).
// - 보내는 요청에는 추적 문맥을 싣지 않고 span도 만들지 않는다(바깥 호출 규칙, docs/api/guidelines.md §8, V-T31 ③).
// - 받는 곳이 멈추면 사건을 버린다. 요청을 기다리게 하지 않는다(observability §11 '가용성의 기준').
// 시험은 test/error-reporting.test.ts다.
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { context } from '@opentelemetry/api';
import { suppressTracing } from '@opentelemetry/core';
import {
  Scope,
  createStackParser,
  createTransport,
  type ErrorEvent,
  type Transport,
  type TransportMakeRequestResponse,
  type TransportRequest,
  type BaseTransportOptions,
} from '@sentry/core';
import { ServerRuntimeClient, nodeStackLineParser } from '@sentry/core/server';
import { DrizzleQueryError } from 'drizzle-orm';
import { createPlatformLogger, redactDeep, type ErrorLine, type PlatformLogger, type PlatformLoggerOptions } from './log.js';
import { maskLongPiiText } from './pii-text.js';
import { REQUEST_ABORTED_MSG, REQUEST_MSG, queryErrorInfo } from './request-log.js';
import { isSentryDsn } from './sentry-dsn.js';
import { withoutTracePropagation } from './trace-boundary.js';

/** 받는 곳 주소 환경 변수. 조직이 없는 동안은 모든 환경에서 비어 있다(ADR-0139 결정 3) */
export const SENTRY_DSN_ENV = 'PEAKET_SENTRY_DSN';
/** 끝낼 때 남은 사건을 보내는 시간(ms) [가정](ADR-0356 결정 4) */
export const ERROR_REPORTING_FLUSH_MS = 2_000;
/** 사건 하나를 보내는 요청의 시한(ms). 넘으면 버린다 */
const SEND_TIMEOUT_MS = 5_000;
/** 보내지 못하고 쌓아 두는 사건의 상한. 넘으면 버린다(Sentry 기본 64) */
const BUFFER_SIZE = 64;
/** 같은 실패를 다시 보내기까지의 간격(ms) [가정](ADR-0663). 1초마다 도는 작업이 계속 실패해도 월 사건 한도를 태우지 않게 한다 */
export const ERROR_LINE_REPEAT_MS = 10 * 60_000;
/** 간격을 재려고 기억하는 실패 종류의 상한. 넘으면 가장 오래된 것부터 잊는다 */
const ERROR_LINE_MEMORY = 500;

export interface ErrorReportContext {
  /** 경로 틀(예: /v1/orders/:orderId). 값이 든 경로는 넣지 않는다 */
  route?: string;
}

export interface ErrorReporting {
  readonly enabled: boolean;
  /** 켬·끔의 까닭(시작 로그 줄의 reason): enabled, no-dsn, invalid-dsn */
  readonly reason: 'enabled' | 'no-dsn' | 'invalid-dsn';
  /** 예상하지 못한 오류 하나를 보내고 사건 ID를 준다(부르는 쪽이 자기 로그 줄에 적는다). 던지지 않는다. 꺼져 있으면 아무것도 하지 않는다 */
  capture(error: unknown, ctx: ErrorReportContext): string | undefined;
  /**
   * error·fatal 로그 한 줄을 사건으로 보낸다(배경 작업·소비자처럼 요청 밖에서 잡힌 실패, ADR-0663). 던지지 않는다.
   * 로그의 글과 종류를 나타내는 칸만 보내고, 주문·회차 같은 ID 칸은 보내지 않는다
   */
  captureLine(line: ErrorLine): void;
  /** 남은 사건을 timeoutMs까지 보낸다(넘으면 버린다). 던지지 않는다 */
  flush(timeoutMs: number): Promise<void>;
  /** 남은 사건을 timeoutMs까지 보내고 끈다(createService의 close가 부른다) */
  close(timeoutMs?: number): Promise<void>;
}

const DISABLED_CAPTURE = (): undefined => undefined;

/**
 * 수집 설정 잠금(observability §11). Sentry 기본값은 사용자 IP·쿼리 문자열·서버 요청 본문을 보낸다.
 * 이 SDK는 요청 자료 통합을 싣지 않아 자동으로 모으는 값이 없지만, 판이 바뀌어도 약해지지 않게 끄는 값을 모두 적는다
 */
const LOCKED = {
  sendDefaultPii: false,
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    graphQL: { document: false, variables: false },
    genAI: { inputs: false, outputs: false },
  },
  // 성능 추적·프로파일·화면 녹화는 켜지 않는다(ADR-0356 결정 4)
  traceLifecycle: 'static',
  sendClientReports: false,
  maxBreadcrumbs: 0,
  attachStacktrace: false,
} as const;

/** 로그 줄에서 태그로 옮기는 칸. 무엇이 실패했는지를 나타내는 이름만 둔다 */
const LINE_TAGS = ['kind', 'severity', 'event', 'method', 'stage', 'step', 'code', 'dep', 'loop', 'pg'] as const;
/** 태그로 옮겨도 되는 값의 꼴: 짧은 이름. 문장과 UUID는 옮기지 않는다 */
const TAG_VALUE = /^(?![0-9a-f]{8}-[0-9a-f]{4}-)[A-Za-z][\w.:/-]{0,63}$/;

const lineTags = (fields: ErrorLine['fields']): [string, string][] =>
  LINE_TAGS.flatMap((key) => {
    const value = fields[key];
    return typeof value === 'string' && TAG_VALUE.test(value) ? [[key, value] as [string, string]] : [];
  });

/** 같은 실패를 간격 안에 한 번만 통과시킨다 */
function onceEvery(intervalMs: number, now: () => number): (key: string) => boolean {
  const last = new Map<string, number>();
  return (key) => {
    const at = now();
    const seen = last.get(key);
    if (seen !== undefined && at - seen < intervalMs) return false;
    last.delete(key);
    last.set(key, at);
    if (last.size > ERROR_LINE_MEMORY) last.delete(last.keys().next().value!);
    return true;
  };
}

/** 우리 로그·추적과 이어지는 태그. 나라 밖으로 보내지 않는다(ADR-0552) */
const LINK_TAGS: ReadonlySet<string> = new Set(['traceId', 'browserTraceId', 'accountRef', 'pidRef', 'sidRef']);

/** 사건에 남기는 칸. 나머지(request·breadcrumbs·extra·user 등)는 지운다 */
const KEPT_EVENT_KEYS = new Set([
  'event_id', 'timestamp', 'platform', 'level', 'logger', 'release', 'environment', 'dist', 'server_name',
  'exception', 'tags', 'contexts', 'sdk', 'fingerprint', 'transaction', 'modules', 'message', 'type',
]);

/**
 * 사건의 글(오류 글 exception value·연결된 원인 오류의 글, message, 지문, transaction, 이동 기록 글) 속 이메일·전화번호·카드 번호 꼴을 가린다
 * (오류 수집 가림 꼴, pii-text.ts, observability §7, 리뷰 RV012-5). 긴 글은 가리기 전에 자른다. redactDeep이 만든 사본을 바꾼다
 */
function maskEventText(e: Record<string, unknown>): void {
  const exception = e.exception as { values?: { value?: unknown }[] } | undefined;
  for (const v of exception?.values ?? []) if (v && typeof v === 'object') v.value = maskLongPiiText(v.value);
  if (typeof e.message === 'string') e.message = maskLongPiiText(e.message);
  else if (e.message && typeof e.message === 'object') {
    const m = e.message as Record<string, unknown>;
    for (const k of ['message', 'formatted']) m[k] = maskLongPiiText(m[k]);
    if (Array.isArray(m.params)) m.params = m.params.map((p) => maskLongPiiText(p));
  }
  if (Array.isArray(e.fingerprint)) e.fingerprint = e.fingerprint.map((f) => maskLongPiiText(f));
  e.transaction = maskLongPiiText(e.transaction);
  // 이동 기록은 위 칸 거름에서 지우지만, 칸 목록이 바뀌어도 글이 그대로 나가지 않게 같이 가린다
  if (Array.isArray(e.breadcrumbs)) for (const b of e.breadcrumbs) if (b && typeof b === 'object') (b as Record<string, unknown>).message = maskLongPiiText((b as Record<string, unknown>).message);
  if (e.transaction === undefined) delete e.transaction;
}

/** beforeSend: 칸 거름(이용자 가명과 추적 ID도 뺀다, ADR-0552) → 로그와 같은 가림(redactDeep, observability §7)과 글 속 개인정보 꼴 가림 → 받는 곳이 IP를 짐작하지 않게 */
export function lockEvent(event: ErrorEvent): ErrorEvent {
  const kept: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(event)) if (KEPT_EVENT_KEYS.has(k)) kept[k] = v;
  if (event.tags) kept.tags = Object.fromEntries(Object.entries(event.tags).filter(([k]) => !LINK_TAGS.has(k)));
  // 요청 문맥(contexts.request 등)과 trace 문맥은 싣지 않는다. 실행 환경(runtime·os·browser·device)만 남긴다.
  // browser·device는 브라우저 사건을 수집기가 다시 가릴 때 쓴다(packages/telemetry의 beforeSend와 같은 허용 칸, F-01-12-sentry).
  const contexts = (event.contexts ?? {}) as Record<string, unknown>;
  kept.contexts = Object.fromEntries(Object.entries(contexts).filter(([k]) => k === 'runtime' || k === 'os' || k === 'browser' || k === 'device'));
  const masked = redactDeep(kept) as Record<string, unknown>;
  maskEventText(masked);
  const sdk = (masked.sdk ?? {}) as Record<string, unknown>;
  masked.sdk = { ...sdk, settings: { infer_ip: 'never' } };
  return masked as unknown as ErrorEvent;
}

/**
 * 보낼 오류. 쿼리 오류는 메시지에 매개변수 값이 들어 있어(Drizzle 'params: …') 로그와 같이 값을 뺀 사본으로 바꾼다(request-log의 queryErrorInfo).
 * 원인 사슬(cause)과 Error의 덧붙인 칸은 이 SDK가 싣지 않는다(연결 오류·추가 자료 통합을 켜지 않는다)
 */
export function reportableError(error: unknown): unknown {
  if (!(error instanceof DrizzleQueryError)) return error;
  const info = queryErrorInfo(error);
  const copy = new Error(info.message);
  copy.name = info.type;
  copy.stack = info.stack ?? `${info.type}: ${info.message}`;
  return copy;
}

/** node:http(s)로 보낸다. 추적 문맥을 싣지 않고 span을 만들지 않는다. 시한을 넘기거나 실패하면 버린다 */
function makeRequest(url: string) {
  const target = new URL(url);
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
  return (req: TransportRequest): PromiseLike<TransportMakeRequestResponse> =>
    withoutTracePropagation(() =>
      context.with(suppressTracing(context.active()), () =>
        new Promise<TransportMakeRequestResponse>((resolve, reject) => {
          const body = typeof req.body === 'string' ? Buffer.from(req.body) : Buffer.from(req.body);
          const r = send(
            target,
            { method: 'POST', timeout: SEND_TIMEOUT_MS, headers: { 'content-type': 'application/x-sentry-envelope', 'content-length': String(body.length) } },
            (res) => {
              res.resume();
              res.on('end', () =>
                resolve({
                  statusCode: res.statusCode,
                  headers: {
                    'retry-after': (res.headers['retry-after'] as string | undefined) ?? null,
                    'x-sentry-rate-limits': (res.headers['x-sentry-rate-limits'] as string | undefined) ?? null,
                  },
                }),
              );
              res.on('error', reject);
            },
          );
          r.on('timeout', () => r.destroy(new Error('오류 수집 요청 시한 초과')));
          r.on('error', reject);
          r.end(body);
        }),
      ),
    );
}

function makeTransport(options: BaseTransportOptions): Transport {
  return createTransport({ ...options, bufferSize: BUFFER_SIZE }, makeRequest(options.url));
}

// --- 프로세스 단위: 켜 둔 수집기와 처리되지 않은 예외 ---

const active = new Set<ErrorReporting & { captureFatal(error: unknown, origin: string): void }>();
let fatalListener: ((error: unknown, origin: string) => void) | undefined;

/**
 * 처리되지 않은 예외 처리기를 프로세스에 한 번만 단다. 켜 둔 수집기마다 사건을 보낸다.
 * 다른 처리기가 없으면 스택을 찍고 남은 사건을 보낸 뒤 끝 코드 1로 끝낸다(있으면 그쪽이 정한다).
 */
function installFatalHook(): void {
  if (fatalListener) return;
  const listener = (error: unknown, origin: string): void => {
    for (const r of active) r.captureFatal(error, origin);
    // 다른 처리기가 있으면 그쪽이 정한다. 우리 것뿐이면 Node 기본 동작(스택을 찍고 종료 코드 1)을 따르되, 남은 사건을 2초까지 보낸 뒤 끝낸다
    if (process.listenerCount('uncaughtException') > 1) return;
    const text = error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`) : String(error);
    process.stderr.write(`${origin === 'unhandledRejection' ? '처리되지 않은 거절' : '처리되지 않은 예외'}: ${text}\n`);
    void flushErrorReporting(ERROR_REPORTING_FLUSH_MS).finally(() => process.exit(1));
  };
  fatalListener = listener;
  // 'unhandledRejection' 처리기가 없으면 Node(기본 --unhandled-rejections=throw)가 거절도 이 사건으로 올린다(origin unhandledRejection)
  process.on('uncaughtException', listener);
}

function uninstallFatalHook(): void {
  if (fatalListener && active.size === 0) {
    process.removeListener('uncaughtException', fatalListener);
    fatalListener = undefined;
  }
}

/** 켜 둔 수집기 모두의 남은 사건을 보낸다(종료 차례 shutdownInOrder의 마지막 단계). 던지지 않는다 */
export async function flushErrorReporting(timeoutMs: number = ERROR_REPORTING_FLUSH_MS): Promise<void> {
  await Promise.all([...active].map((r) => r.flush(timeoutMs)));
}

const disabled = (reason: 'no-dsn' | 'invalid-dsn'): ErrorReporting => ({
  enabled: false,
  reason,
  capture: DISABLED_CAPTURE,
  captureLine: () => {},
  flush: async () => {},
  close: async () => {},
});

/**
 * 오류 수집을 켠다. PEAKET_SENTRY_DSN이 비면 끈 수집기(네트워크 호출 없음)를 돌려준다. 형식이 틀린 DSN과 local·ci 밖의 http:// DSN도 끈다(reason invalid-dsn).
 * 잠금 설정은 인자로 받지 않는다
 */
export function startErrorReporting(env: Record<string, string | undefined>, o: { service: string; version: string; environment: string; now?: () => number }): ErrorReporting {
  const dsn = env[SENTRY_DSN_ENV]?.trim();
  if (!dsn) return disabled('no-dsn');
  if (!isSentryDsn(dsn, o.environment)) return disabled('invalid-dsn');

  const client = new ServerRuntimeClient({
    ...LOCKED,
    dataCollection: { ...LOCKED.dataCollection, httpBodies: [] },
    dsn,
    release: `${o.service}@${o.version}`,
    environment: o.environment,
    platform: 'node',
    runtime: { name: 'node', version: process.version },
    integrations: [],
    defaultIntegrations: false,
    stackParser: createStackParser(nodeStackLineParser()),
    transport: makeTransport,
    beforeSend: (event) => lockEvent(event),
    beforeBreadcrumb: () => null,
  });
  client.init();
  let open = true;
  const isDue = onceEvery(ERROR_LINE_REPEAT_MS, o.now ?? Date.now);

  const send = (error: unknown, scope: Scope, mechanism: string): string | undefined => {
    if (!open) return undefined;
    try {
      const reportable = reportableError(error);
      return client.captureException(reportable, { originalException: reportable, mechanism: { type: mechanism, handled: false } }, scope);
    } catch {
      // 수집 실패로 요청 처리가 바뀌지 않게 삼킨다
      return undefined;
    }
  };

  const reporting = {
    enabled: true as const,
    reason: 'enabled' as const,
    capture(error: unknown, ctx: ErrorReportContext): string | undefined {
      const scope = new Scope();
      scope.setTag('service', o.service);
      if (ctx.route) scope.setTag('route', ctx.route);
      return send(error, scope, 'peaket.problem-filter');
    },
    captureLine(line: ErrorLine): void {
      if (!open || line.msg === REQUEST_MSG || line.msg === REQUEST_ABORTED_MSG) return;
      const { err } = line.fields;
      const tags = lineTags(line.fields);
      const errorName = err instanceof Error ? err.name : undefined;
      if (!isDue(JSON.stringify([line.msg, tags, errorName]))) return;
      const scope = new Scope();
      scope.setTag('service', o.service);
      for (const [key, value] of tags) scope.setTag(key, value);
      scope.setLevel(line.level);
      if (err instanceof Error) {
        // 글이 같은 오류라도 어느 작업의 실패인지로 나눠 묶는다
        scope.setFingerprint(['{{ default }}', line.msg]);
        scope.setTransactionName(line.msg);
        send(err, scope, 'peaket.log-line');
        return;
      }
      try {
        client.captureEvent({ message: line.msg, level: line.level, fingerprint: [o.service, line.msg, ...tags.map(([, value]) => value)] }, undefined, scope);
      } catch {
        // 수집 실패로 작업이 바뀌지 않게 삼킨다
      }
    },
    captureFatal(error: unknown, origin: string): void {
      const scope = new Scope();
      scope.setTag('service', o.service);
      scope.setTag('origin', origin === 'unhandledRejection' ? 'unhandledRejection' : 'uncaughtException');
      send(error, scope, `peaket.${origin === 'unhandledRejection' ? 'unhandled-rejection' : 'uncaught-exception'}`);
    },
    async flush(timeoutMs: number): Promise<void> {
      try {
        await client.flush(timeoutMs);
      } catch {
        // 보내지 못한 사건은 버린다
      }
    },
    async close(timeoutMs: number = ERROR_REPORTING_FLUSH_MS): Promise<void> {
      if (!open) return;
      active.delete(reporting);
      uninstallFatalHook();
      try {
        await client.close(timeoutMs);
      } catch {
        // 보내지 못한 사건은 버린다
      }
      open = false;
    },
  };
  active.add(reporting);
  installFatalHook();
  return reporting;
}

/**
 * 오류 수집이 이어진 서비스 로거. error·fatal 줄이 오류 도구에도 간다(ADR-0663).
 * 시작 로그 한 줄에 켬·끔과 까닭만 남긴다(DSN은 남기지 않는다). 끝낼 때 errorReporting.close()를 부른다
 */
export function createReportingLogger(o: Omit<PlatformLoggerOptions, 'onErrorLine'>, env: Record<string, string | undefined>): { logger: PlatformLogger; errorReporting: ErrorReporting } {
  const errorReporting = startErrorReporting(env, { service: o.service, version: o.version, environment: o.env, now: () => o.clock.now() });
  const logger = createPlatformLogger({ ...o, onErrorLine: (line) => errorReporting.captureLine(line) });
  const line = { kind: 'error-reporting', enabled: errorReporting.enabled, reason: errorReporting.reason };
  if (errorReporting.reason === 'invalid-dsn') logger.warn(line, `오류 수집을 끈다(PEAKET_SENTRY_DSN 꼴이 틀렸거나 ${o.env}에서 https가 아니다)`);
  else logger.info(line, errorReporting.enabled ? '오류 수집을 켰다' : '오류 수집을 끈다(PEAKET_SENTRY_DSN이 비었다)');
  return { logger, errorReporting };
}
