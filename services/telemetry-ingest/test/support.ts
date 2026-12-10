// 화면 텔레메트리 수집기 시험 도우미(F-01-12-local, V-T56 ②③④).
// 시험은 실제 앱(Fastify inject)과 관리 포트 /metrics를 부른다. 가짜는 로그 목적지뿐이다.
// 시험 담당이 정한 앱 인터페이스(계획 §8.5): ../src/ingest-app.js의 buildTelemetryIngest({ env, logDestination })가
// buildTelemetryIngest({ env, logDestination }) → { service }를 돌려주고, service는 http·management를 가진다.
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';

export interface InjectResponse {
  statusCode: number;
  headers: Record<string, string | string[] | number | undefined>;
  payload: string;
}

export interface InjectOptions {
  method?: string;
  url: string;
  headers?: Record<string, string>;
  payload?: string | Buffer;
}

export interface FastifyLike {
  inject(options: InjectOptions): Promise<InjectResponse>;
}

export interface TelemetryServiceLike {
  http: FastifyLike;
  management: FastifyLike;
  close(): Promise<void>;
  /** 구현이 비동기 처리기를 두면 시험이 기다릴 수 있게 한다(없어도 된다) */
  idle?(): Promise<void>;
}

export interface TelemetryIngestApp {
  service: TelemetryServiceLike;
}

export interface BuildOptions {
  env?: Record<string, string | undefined>;
  logDestination?: Writable;
  /** F0112S ③: Sentry 전달의 바깥 경계(fetch)만 가짜로 둔다. 기본은 진짜 fetch(테스트는 네트워크를 열지 않는다) */
  sentryFetch?: typeof fetch;
  /** F0112S ③: 초당 한도·시한을 결정적으로 보기 위한 시계 */
  sentryNow?: () => number;
}

/** 시험 환경 값. 수집기는 DB·Kafka가 없어 PEAKET_ENV만 있으면 뜬다 */
export const ENV: Record<string, string> = { PEAKET_ENV: 'ci', PEAKET_LOG_SAMPLE_ONE_IN: '1' };

/**
 * 앱 모듈을 동적으로 읽는다. 서비스가 아직 없으면 이 시험은 '모듈이 없다'로 실패한다(계획 §실패 확인).
 * 정적 import를 쓰지 않는 까닭은, 구현 전 기준 트리에서 실패 까닭을 한 줄로 남기기 위해서다.
 */
export async function buildApp(logDestination?: Writable, options: Omit<BuildOptions, 'logDestination'> = {}): Promise<TelemetryIngestApp> {
  const mod = await import('../src/ingest-app.js');
  if (typeof mod.buildTelemetryIngest !== 'function') {
    throw new Error("services/telemetry-ingest/src/ingest-app.js가 buildTelemetryIngest를 내보내지 않는다(계획 §8.5)");
  }
  const { env, ...rest } = options;
  return mod.buildTelemetryIngest({ env: { ...ENV, ...env }, ...(logDestination ? { logDestination } : {}), ...rest });
}

/** 요청 하나. 204 응답도 payload가 빈 문자열이어야 한다 */
export async function send(app: TelemetryIngestApp, url: string, init: Omit<InjectOptions, 'url'> = {}): Promise<InjectResponse> {
  const res = await app.service.http.inject({
    method: init.method ?? 'POST',
    url,
    headers: init.headers ?? {},
    ...(init.payload === undefined ? {} : { payload: init.payload }),
  });
  await app.service.idle?.();
  return res;
}

export async function metricsText(app: TelemetryIngestApp): Promise<string> {
  const res = await app.service.management.inject({ method: 'GET', url: '/metrics' });
  return res.payload;
}

export interface Logs {
  stream: Writable;
  text(): string;
  lines(): Record<string, unknown>[];
}

/** 서비스 로거 목적지(본문·PII가 새는지 본다) */
export function logSink(): Logs {
  let text = '';
  const stream = new Writable({
    write(chunk, _enc, cb) {
      text += String(chunk);
      cb();
    },
  });
  return {
    stream,
    text: () => text,
    lines: () =>
      text
        .split('\n')
        .filter((line) => line.startsWith('{'))
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

/**
 * Prometheus 글자 꼴에서 이름·라벨이 맞는 한 줄의 값. 그런 줄이 없으면 0이다.
 * 라벨 순서에 기대지 않는다. 히스토그램은 이름에 `_count`·`_sum`·`_bucket`을 붙여 부른다.
 */
export function metric(text: string, name: string, labels: Record<string, string>): number {
  for (const line of text.split('\n')) {
    if (line.startsWith('#') || line.trim() === '') continue;
    const m = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{(.*)\})?\s+(\S+)/.exec(line);
    if (!m || m[1] !== name) continue;
    const got = Object.fromEntries([...(m[2] ?? '').matchAll(/([a-zA-Z_][a-zA-Z0-9_]*)="((?:[^"\\]|\\.)*)"/g)].map((x) => [x[1], x[2]]));
    if (Object.entries(labels).every(([k, v]) => got[k] === v)) return Number(m[3]);
  }
  return 0;
}

/** 히스토그램 한 칸의 누적 수(bucket) */
export function histogramBucket(text: string, name: string, le: string, labels: Record<string, string>): number {
  return metric(text, `${name}_bucket`, { ...labels, le });
}

/** 시험 표본. eventKey는 매번 새 UUID다(같은 키가 필요한 시험은 같은 객체를 다시 보낸다) */
export function sample(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 2,
    eventKey: randomUUID(),
    app: 'web',
    route: '/search',
    deviceClass: 'desktop',
    ...overrides,
  };
}

/** RumSample 하나를 JSON 글로 */
export function rumBody(value: Record<string, unknown> | Array<Record<string, unknown>>): string {
  return JSON.stringify(value);
}

/** 글자 수(ASCII)를 정확히 n바이트로 맞춘 유효한 RumSample JSON. dpl을 늘려 길이를 맞춘다 */
export function rumBodyOfBytes(n: number): string {
  const base = { schemaVersion: 2, eventKey: randomUUID(), app: 'web', route: '/search', deviceClass: 'desktop', dpl: '' };
  const fixed = JSON.stringify(base).length;
  const pad = n - fixed;
  if (pad < 0) throw new Error(`본문 하한(${fixed}바이트)보다 작은 길이를 요청했다: ${n}`);
  return JSON.stringify({ ...base, dpl: 'a'.repeat(pad) });
}

/** Sentry 봉투: 머리 JSON 줄, 항목 머리 JSON 줄, 항목 본문(길이는 바이트) */
export function sentryEnvelope(payload: string, options: { length?: number; eventId?: string } = {}): string {
  const header = JSON.stringify({ event_id: options.eventId ?? randomUUID().replaceAll('-', ''), sent_at: '2026-12-05T10:00:00.000Z' });
  const item = JSON.stringify({ type: 'event', length: options.length ?? Buffer.byteLength(payload) });
  return `${header}\n${item}\n${payload}`;
}

/** 본문·라벨·로그에 나오면 안 되는 표지 */
export const PII = 'PII-SECRET-5f1c2a9d';
export const URL_WITH_QUERY = `https://www.peaket.example/search?q=${PII}#frag`;
