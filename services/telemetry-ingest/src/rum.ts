// /_t/rum 처리(계획 docs/review/plans/F-01-12-local.md §4·§6, ADR-0439).
// 부르는 곳은 ingest-app.ts다(입구 셋 가운데 화면 성능 표본을 맡는다).
// 본문은 RumSample 하나 또는 배열이다(빈 배열은 지표 없이 성공). 앱은 x-peaket-app 머리(HTTP 헤더)가 정본이고,
// 본문 app이 queue-room이면 web으로 정규화한다. 경로 라벨은 화면 경로 템플릿(`/queue/[eventId]` 꼴)만 받고 앱마다 상한을 둔다.
import { RumSample, type RumSampleOutput } from '@peaket/contracts/asyncapi';
import {
  type DropReason,
  type IngestResult,
  type TelemetryMetrics,
  ROUTE_LABEL_LIMIT,
} from './metrics.js';

/** x-peaket-app이 가질 수 있는 값(CloudFront가 붙인다, 계획 §4 '공통 머리') */
export const HEADER_APPS = new Set(['web', 'partner', 'console', 'scanner']);
/** 본문 app 가운데 머리 값이 아닌 것의 정규화(계획 §6 '앱 라벨') */
const BODY_APP_ALIASES: Record<string, string> = { 'queue-room': 'web' };
/** 경로에 박힌 실제 ID(라벨로 쓰면 시계열이 끝없이 늘어난다)를 찾는 표식 */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export interface RumOutcome {
  result: IngestResult;
  dropped?: Array<{ reason: DropReason; count: number }>;
}

/** 본문 JSON을 RumSample 하나 또는 배열로 읽는다. 계약에 맞지 않으면 undefined다(배열은 원소 하나만 어긋나도 요청 전체를 버린다) */
export function parseRumSamples(text: string): RumSampleOutput[] | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  const items = Array.isArray(raw) ? raw : [raw];
  const out: RumSampleOutput[] = [];
  for (const item of items) {
    const parsed = RumSample.safeParse(item);
    if (!parsed.success) return undefined;
    out.push(parsed.data);
  }
  return out;
}

/** 본문 app을 머리 열거 값으로 정규화한다(계약이 열거를 보장한다) */
export function normalizeBodyApp(app: string): string {
  return BODY_APP_ALIASES[app] ?? app;
}

/**
 * 앱마다 경로 라벨 상한(200 [가정])을 지킨다. 경로에 실제 값이 들어오면 지표 시계열이 끝없이 늘어나므로,
 * `?`·`#`·UUID 같은 실제 값이 든 경로와 상한을 넘은 경로는 `_other`로 모은다.
 * 한 번 받아들인 라벨은 다시 세지 않는다(같은 경로가 반복되어도 상한을 먹지 않는다).
 */
export class RouteLabels {
  private readonly byApp = new Map<string, Set<string>>();

  constructor(private readonly limit = ROUTE_LABEL_LIMIT) {}

  label(app: string, route: string): { route: string; rejected: boolean } {
    if (!route.startsWith('/') || route.includes('?') || route.includes('#') || UUID.test(route)) {
      return { route: '_other', rejected: true };
    }
    let labels = this.byApp.get(app);
    if (!labels) {
      labels = new Set();
      this.byApp.set(app, labels);
    }
    if (labels.has(route)) return { route, rejected: false };
    if (labels.size >= this.limit) return { route: '_other', rejected: true };
    labels.add(route);
    return { route, rejected: false };
  }
}

/**
 * eventKey 중복 제거용 프로세스 안 LRU(Least Recently Used: 가장 오래 안 쓴 것부터 버리는 표, 10,000개·10분 [가정], 계획 §6).
 * 재전송·재시도로 같은 표본이 다시 와도 지표를 두 번 더하지 않는다.
 * 프로세스마다 따로 기억하므로 복제(파드) 사이의 중복은 남는 한계다(ADR-0439 결과와 트레이드오프).
 */
export class EventKeyLru {
  private readonly seenAt = new Map<string, number>();

  constructor(
    private readonly max = 10_000,
    private readonly ttlMs = 10 * 60 * 1000,
    private readonly now: () => number = Date.now,
  ) {}

  /** 처음 보는 키면 false, 이미 본 키면 true */
  duplicate(key: string): boolean {
    const at = this.now();
    const prev = this.seenAt.get(key);
    if (prev !== undefined && at - prev < this.ttlMs) {
      // Map은 넣은 차례를 지킨다. 다시 넣어 최근으로 옮긴다
      this.seenAt.delete(key);
      this.seenAt.set(key, at);
      return true;
    }
    this.seenAt.delete(key);
    this.seenAt.set(key, at);
    this.evict(at);
    return false;
  }

  /** 상한을 넘으면 넣은 차례가 오래된 키부터, 수명이 지난 키는 바로 버린다(Map이 넣은 차례를 지킨다) */
  private evict(now: number): void {
    for (const [key, at] of this.seenAt) {
      if (this.seenAt.size <= this.max && now - at < this.ttlMs) break;
      this.seenAt.delete(key);
    }
  }
}

/**
 * 검사가 끝난 표본들을 지표로 바꾸고 요청 결과를 고른다. 결과는 다음 차례다:
 * 빈 배열·정상 = accepted, 모두 중복 = duplicate, 경로 거절이 하나라도 있으면 route_rejected.
 * 앱이 어긋난 요청은 표본을 하나도 지표에 더하지 않는다(app_rejected).
 */
export function ingestRumSamples(
  samples: RumSampleOutput[],
  headerApp: string | undefined,
  metrics: TelemetryMetrics,
  routes: RouteLabels,
  keys: EventKeyLru,
): RumOutcome {
  if (!headerApp) return { result: 'app_rejected', dropped: [{ reason: 'app', count: Math.max(samples.length, 1) }] };
  if (samples.some((s) => normalizeBodyApp(s.app) !== headerApp)) {
    return { result: 'app_rejected', dropped: [{ reason: 'app', count: Math.max(samples.length, 1) }] };
  }
  if (samples.length === 0) return { result: 'accepted' };

  let accepted = 0;
  let duplicates = 0;
  let routeRejected = 0;
  for (const sample of samples) {
    if (keys.duplicate(sample.eventKey)) {
      duplicates += 1;
      continue;
    }
    const label = routes.label(headerApp, sample.route);
    if (label.rejected) routeRejected += 1;
    applySample(metrics, sample, headerApp, label.route);
    accepted += 1;
  }

  const dropped: Array<{ reason: DropReason; count: number }> = [];
  if (duplicates > 0) dropped.push({ reason: 'duplicate', count: duplicates });
  if (routeRejected > 0) dropped.push({ reason: 'route', count: routeRejected });
  const result: IngestResult = accepted === 0 && duplicates > 0 ? 'duplicate' : routeRejected > 0 ? 'route_rejected' : 'accepted';
  return { result, ...(dropped.length ? { dropped } : {}) };
}

/** 표본 하나를 계획 §6의 이름·라벨 지표로 바꾼다. sampleRate(표본 비율)를 곱해 추정하지 않고 받은 값을 그대로 센다 */
export function applySample(metrics: TelemetryMetrics, sample: RumSampleOutput, app: string, route: string): void {
  const deviceClass = sample.deviceClass ?? 'unknown';
  const labels = { app, route };
  const withDevice = { app, route, device_class: deviceClass };
  const observe = (metric: { observe(values: typeof withDevice, value: number): void }, value: number | undefined) => {
    if (value !== undefined) metric.observe(withDevice, value);
  };
  // marks는 밀리초로 오지만 지표 이름이 `_seconds`라 1000으로 나눠 초로 바꾼다.
  const observeRoute = (metric: { observe(values: { app: string; route: string }, value: number): void }, valueMs: number | undefined) => {
    if (valueMs !== undefined) metric.observe(labels, valueMs / 1000);
  };

  if (sample.metrics) {
    observe(metrics.lcp, sample.metrics.lcp);
    observe(metrics.inp, sample.metrics.inp);
    observe(metrics.fcp, sample.metrics.fcp);
    observe(metrics.ttfb, sample.metrics.ttfb);
    observe(metrics.cls, sample.metrics.cls);
  }
  if (sample.longTasks?.count !== undefined) metrics.longTask.inc(labels, sample.longTasks.count);
  if (sample.errors?.count !== undefined) metrics.jsError.inc(labels, sample.errors.count);
  if (sample.apiFail) {
    for (const kind of ['network', 'http4xx', 'http5xx', 'timeout'] as const) {
      const count = sample.apiFail[kind];
      if (count !== undefined) metrics.apiFail.inc({ ...labels, class: kind }, count);
    }
  }
  if (sample.marks) {
    observeRoute(metrics.queueReflect, sample.marks.queue_reflect_ms);
    observeRoute(metrics.seatDeltaE2e, sample.marks.seat_delta_e2e_ms);
    observeRoute(metrics.seatmapReady, sample.marks.seatmap_ready_ms);
    observeRoute(metrics.paymentConfirm, sample.marks.payment_confirm_ms);
    observeRoute(metrics.scannerJudge, sample.marks.scan_judge_ms);
    if (sample.marks.ws_reconnects !== undefined) metrics.wsReconnect.inc(labels, sample.marks.ws_reconnects);
  }
  for (const counter of sample.counters ?? []) {
    const value = counter.value;
    const c = counter.labels ?? {};
    switch (counter.name) {
      case 'search_results_shown_total':
        metrics.searchResultsShown.inc({ ...labels, zero: c.zero ?? 'false' }, value);
        break;
      case 'search_suggest_shown_total':
        metrics.searchSuggestShown.inc(labels, value);
        break;
      case 'search_suggest_selected_total':
        metrics.searchSuggestSelected.inc({ ...labels, kind: c.kind ?? 'unknown', position: c.position ?? 'unknown' }, value);
        break;
      case 'search_result_click_total':
        metrics.searchResultClick.inc({ ...labels, position_bucket: c.position_bucket ?? 'unknown' }, value);
        break;
      case 'search_requery_total':
        metrics.searchRequery.inc(labels, value);
        break;
      case 'remote_load_failed_total':
        metrics.remoteLoadFailed.inc({ ...labels, remote: c.remote ?? 'unknown', reason: c.reason ?? 'unknown' }, value);
        break;
    }
  }
}
