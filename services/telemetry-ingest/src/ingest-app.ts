// 텔레메트리 수집기 조립(계획 docs/review/plans/F-01-12-local.md §3~§8, ADR-0439, 시험 V-T56 ②③④).
// main.ts와 시험이 같은 함수를 부른다. 서비스는 Fastify 앱 포트와 관리 포트(/metrics)만 두고 DB·Kafka·Sentry 저장소가 없다.
// 본문·주소·사용자 식별값은 로그와 지표 라벨에 남기지 않는다. 경로·결과·버린 수만 남긴다.
// 검사에서 걸린 본문은(상한 초과 413 말고는) 204 빈 응답으로 버리고 지표 result로 센다(보내는 쪽이 응답 내용을 읽지 않는다).
import { Buffer } from 'node:buffer';
import type { Writable } from 'node:stream';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { createPlatformLogger, loadPlatformConfig, namelessProblem, PROBLEM_CONTENT_TYPE, systemClock } from '@peaket/platform';
import { CSP_MEDIA, ingestCsp } from './csp.js';
import {
  BODY_LIMIT_BYTES,
  type DropReason,
  type IngestPath,
  type IngestResult,
  SERVICE,
  TelemetryMetrics,
} from './metrics.js';
import { EventKeyLru, HEADER_APPS, ingestRumSamples, parseRumSamples, RouteLabels } from './rum.js';
import { isSentryEnvelope } from './sentry.js';
import { createSentryForwarder } from './sentry-forward.js';

export { BODY_LIMIT_BYTES, SERVICE } from './metrics.js';
export { HEADER_APPS } from './rum.js';

/** 세 입구의 경로와 지표 path 라벨(계획 §4) */
const ROUTES: ReadonlyArray<{ url: string; path: IngestPath }> = [
  { url: '/_t/rum', path: 'rum' },
  { url: '/_t/csp', path: 'csp' },
  { url: '/_t/err', path: 'err' },
];

/** 입구마다 받는 미디어 타입. 여기 없는 타입은 본문을 들여다보지 않고 415로 거절한다(text/plain은 sendBeacon 대체 본문) */
const ACCEPTED_MEDIA: Record<IngestPath, ReadonlySet<string>> = {
  rum: new Set(['application/json']),
  csp: new Set([CSP_MEDIA.reports, CSP_MEDIA.legacy]),
  err: new Set(['application/x-sentry-envelope', 'text/plain']),
};

export interface BuildTelemetryIngestOptions {
  /** 기본 process.env. 수집기는 DB·Kafka가 없어 PEAKET_ENV만 있으면 뜬다 */
  env?: Record<string, string | undefined>;
  /** 로그 목적지. 기본 표준 출력(시험은 Writable을 넘겨 본문이 새지 않는지 본다) */
  logDestination?: Writable;
  /** F0112S ③: Sentry 전달의 바깥 경계(fetch)만 가짜로 둔다 */
  sentryFetch?: typeof fetch;
  /** F0112S ③: 초당 한도를 결정적으로 보기 위한 시계 */
  sentryNow?: () => number;
}

export interface TelemetryIngestService {
  /** 앱 포트(Fastify). 시험은 inject로 부른다 */
  http: FastifyInstance;
  /** 관리 포트(/metrics, /livez, /ready). 시험은 inject로 부른다 */
  management: FastifyInstance;
  listen(host?: string): Promise<{ port: number; managementPort: number }>;
  close(): Promise<void>;
}

export interface TelemetryIngestApp {
  service: TelemetryIngestService;
}

/** `application/json; charset=utf-8`에서 `;` 뒤를 떼고 소문자로 맞춘다 */
const mediaTypeOf = (header: string | string[] | undefined): string | undefined =>
  typeof header === 'string' ? header.split(';', 1)[0]?.trim().toLowerCase() : undefined;

/** x-peaket-app이 열거 값일 때만 돌려준다. 없거나 모르는 값이면 undefined다(app_rejected로 센다) */
const headerAppOf = (request: FastifyRequest): string | undefined => {
  const value = request.headers['x-peaket-app'];
  return typeof value === 'string' && HEADER_APPS.has(value) ? value : undefined;
};

/** 본문 파서가 모든 미디어 타입을 글자로 받으므로, 글자가 아니면 본문이 없는 것으로 본다 */
const bodyTextOf = (body: unknown): string => (typeof body === 'string' ? body : '');

/** 포트가 0(빈 포트)이면 실제로 연 포트를 돌려준다 */
const portOf = (server: FastifyInstance): number => {
  const address = server.server.address();
  return typeof address === 'object' && address ? address.port : 0;
};

/** 받지 않은 요청의 답(다른 서비스의 이름 없는 오류와 같은 Problem) */
const refuse = (reply: FastifyReply, status: number): FastifyReply =>
  reply.code(status).header('cache-control', 'no-store').type(PROBLEM_CONTENT_TYPE).send(JSON.stringify(namelessProblem(status)));

/** 어떤 미디어 타입이든 본문을 글자로 받게 한다 */
function acceptBodiesAsText(http: FastifyInstance): void {
  // 본문은 형식과 관계없이 글자로 받아 이 서비스가 직접 검사한다(깨진 JSON도 400이 아니라 204 invalid가 된다).
  // 모르는 미디어 타입도 '*'가 받아 415로 세게 한다.
  http.removeAllContentTypeParsers();
  const textParser = (_request: FastifyRequest, body: string, done: (error: Error | null, body?: string) => void) => done(null, body);
  for (const media of ['application/json', CSP_MEDIA.reports, CSP_MEDIA.legacy, 'application/x-sentry-envelope', 'text/plain']) {
    http.addContentTypeParser(media, { parseAs: 'string' }, textParser);
  }
  http.addContentTypeParser('*', { parseAs: 'string' }, textParser);
}

/** 관리 포트: 지표와 살아 있음·준비 확인 */
function createManagement(metrics: TelemetryMetrics): FastifyInstance {
  const management = Fastify({ logger: false });
  management.get('/metrics', async (_request, reply) => {
    reply.header('content-type', metrics.registry.contentType);
    return metrics.registry.metrics();
  });
  management.get('/livez', async () => ({ status: 'live' }));
  management.get('/ready', async () => ({ status: 'ready' }));
  return management;
}

export async function buildTelemetryIngest(options: BuildTelemetryIngestOptions = {}): Promise<TelemetryIngestApp> {
  const env = options.env ?? process.env;
  const config = loadPlatformConfig(env);
  const logger = createPlatformLogger({
    service: SERVICE,
    env: config.env,
    version: config.version,
    az: env.PEAKET_AZ,
    pod: env.PEAKET_POD,
    clock: systemClock,
    level: config.logLevel,
    ...(options.logDestination ? { destination: options.logDestination } : {}),
  });

  const metrics = new TelemetryMetrics();
  const routeLabels = new RouteLabels();
  const eventKeys = new EventKeyLru();
  // /_t/err 전달자. DSN(PEAKET_SENTRY_DSN)이 비면 네트워크 호출 없이 disabled만 센다(ADR-0439 결정 7 후속)
  const sentryForwarder = createSentryForwarder({
    dsn: env.PEAKET_SENTRY_DSN,
    env: config.env,
    ...(options.sentryFetch ? { fetch: options.sentryFetch } : {}),
    ...(options.sentryNow ? { now: options.sentryNow } : {}),
  });

  const http = Fastify({ logger: false, bodyLimit: BODY_LIMIT_BYTES });
  acceptBodiesAsText(http);

  http.setErrorHandler((error: FastifyError, request, reply) => {
    // 본문 상한 초과(413)는 라우트 처리기보다 먼저 걸러진다. 그래서 여기서 경로별 결과를 대신 센다.
    if (error.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      const path = ROUTES.find((r) => r.url === request.url)?.path;
      if (path) metrics.request(path, 'invalid');
      return refuse(reply, 413);
    }
    const status = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
    return refuse(reply, status);
  });

  /** 요청 하나의 결과를 세고 로그 한 줄을 남긴다. 까닭·수만 남기고 본문은 남기지 않는다. 응답은 늘 204 빈 본문이다 */
  const finish = (reply: FastifyReply, path: IngestPath, result: IngestResult, dropped: Array<{ reason: DropReason; count: number }> = []) => {
    metrics.request(path, result);
    let droppedCount = 0;
    for (const d of dropped) {
      metrics.dropped(path, d.reason, d.count);
      droppedCount += d.count;
    }
    logger.info(
      { kind: 'telemetry-ingest', event: 'telemetry_ingest', path, result, ...(droppedCount > 0 ? { dropped: droppedCount } : {}) },
      '화면 텔레메트리 요청을 처리했다',
    );
    return reply.code(204).header('cache-control', 'no-store').send();
  };

  const ingestRum = (request: FastifyRequest, reply: FastifyReply, body: string) => {
    const samples = parseRumSamples(body);
    if (!samples) return finish(reply, 'rum', 'invalid', [{ reason: 'invalid', count: 1 }]);
    const outcome = ingestRumSamples(samples, headerAppOf(request), metrics, routeLabels, eventKeys);
    return finish(reply, 'rum', outcome.result, outcome.dropped);
  };

  const ingestCspReport = (request: FastifyRequest, reply: FastifyReply, body: string, media: string) => {
    const app = headerAppOf(request);
    if (!app) return finish(reply, 'csp', 'app_rejected', [{ reason: 'app', count: 1 }]);
    const violations = ingestCsp(body, media, app, metrics);
    if (violations === undefined) return finish(reply, 'csp', 'invalid', [{ reason: 'invalid', count: 1 }]);
    return finish(reply, 'csp', 'accepted');
  };

  const ingestBrowserError = (request: FastifyRequest, reply: FastifyReply, body: string, media: string) => {
    const app = headerAppOf(request);
    if (!app) return finish(reply, 'err', 'app_rejected', [{ reason: 'app', count: 1 }]);
    if (media === 'text/plain') return finish(reply, 'err', 'accepted');
    if (!isSentryEnvelope(body)) return finish(reply, 'err', 'invalid', [{ reason: 'invalid', count: 1 }]);
    // 204를 먼저 돌려주고 전달은 큐에 넣어 비동기로 한다(요청 처리에 네트워크 왕복을 넣지 않는다)
    void sentryForwarder.forward(body).then((forwarded) => {
      metrics.sentryForward.inc({ result: forwarded.result });
      if (forwarded.sent) metrics.sentryForwardSeconds.observe({}, forwarded.durationMs / 1_000);
      // 오류 도구의 사건을 우리 추적과 잇는 줄. 사건 쪽에는 추적 ID가 없다(ADR-0552)
      if (forwarded.result === 'forwarded') for (const link of forwarded.links ?? []) logger.info({ kind: 'browser-error', app, ...link }, '브라우저 오류 사건을 넘겼다');
    });
    return finish(reply, 'err', 'accepted');
  };

  /** 세 입구의 공통 처리. 메서드(405) → 미디어 타입(415) → 본문(204) 차례다. */
  const ingest = async (request: FastifyRequest, reply: FastifyReply, path: IngestPath) => {
    if (request.method !== 'POST') {
      metrics.request(path, 'unsupported');
      return refuse(reply.header('allow', 'POST'), 405);
    }

    const media = mediaTypeOf(request.headers['content-type']);
    if (!media || !ACCEPTED_MEDIA[path].has(media)) {
      metrics.request(path, 'unsupported');
      return refuse(reply, 415);
    }

    const body = bodyTextOf(request.body);
    metrics.observeBody(path, Buffer.byteLength(body, 'utf8'));

    switch (path) {
      case 'rum':
        return ingestRum(request, reply, body);
      case 'csp':
        return ingestCspReport(request, reply, body, media);
      case 'err':
        return ingestBrowserError(request, reply, body, media);
    }
  };

  // 메서드를 모두 걸어 두는 까닭은, Fastify가 메서드가 다르면 404를 내기 때문이다.
  // 이렇게 해야 405 + `allow: POST`로 "경로는 있는데 메서드가 틀렸다"를 알린다.
  for (const route of ROUTES) {
    http.route({
      method: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      url: route.url,
      bodyLimit: BODY_LIMIT_BYTES,
      handler: (request, reply) => ingest(request, reply, route.path),
    });
  }
  await http.ready();

  const management = createManagement(metrics);
  await management.ready();

  return {
    service: {
      http,
      management,
      async listen(host = '0.0.0.0') {
        await http.listen({ port: config.port, host });
        await management.listen({ port: config.managementPort, host });
        return { port: portOf(http), managementPort: portOf(management) };
      },
      async close() {
        await sentryForwarder.close();
        await http.close();
        await management.close();
      },
    },
  };
}
