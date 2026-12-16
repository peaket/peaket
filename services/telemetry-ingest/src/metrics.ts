// 수집기 지표(계획 docs/review/plans/F-01-12-local.md §6, ADR-0439 결정 6). 이름·라벨은 정본 그대로이고
// 주소·쿼리·사용자 식별값은 라벨로 쓰지 않는다. 경로 라벨 상한(앱마다 200)은 부르는 쪽(rum.ts)이 지킨다.
import { Counter, Histogram, LATENCY_BUCKETS_SECONDS, PlatformMetrics } from '@peaket/platform';

export const SERVICE = 'telemetry-ingest';

/** 본문 상한 65,536바이트(64KiB). 게이트웨이 requestBuffer.limit: 64Ki와 같은 값이다(계획 §4·§7.1) */
export const BODY_LIMIT_BYTES = 65_536;

/** 앱마다 서로 다른 경로 라벨 상한 [가정](계획 §6, docs/observability.md §8) */
export const ROUTE_LABEL_LIMIT = 200;

/** 입구 셋의 지표 path 라벨 */
export type IngestPath = 'rum' | 'csp' | 'err';
/** 요청 하나의 결과(result 라벨). unsupported는 405·415처럼 표본을 읽기 전에 거절한 경우다 */
export type IngestResult = 'accepted' | 'invalid' | 'app_rejected' | 'route_rejected' | 'duplicate' | 'unsupported';
/** 버리거나 고친 까닭(reason 라벨). route는 버리지 않고 경로 라벨을 `_other`로 모은 표본이다 */
export type DropReason = 'invalid' | 'app' | 'route' | 'duplicate';

/** CLS는 무단위 히스토그램이고 칸은 0·0.1·0.25·0.5·1이다(계획 §6) */
const CLS_BUCKETS = [0, 0.1, 0.25, 0.5, 1];
/** 본문 크기 칸. 64KiB 상한 근처를 볼 수 있게 둔다 */
const BODY_BYTES_BUCKETS = [1_024, 4_096, 16_384, 32_768, 65_536];

/**
 * 수집기가 내는 지표 묶음. 이름·라벨은 정본(계획 §6) 그대로이고, 여기서 새 이름을 만들지 않는다.
 * 관리 포트 /metrics가 이 묶음의 레지스트리를 그대로 낸다.
 */
export class TelemetryMetrics {
  /** 관리 포트 /metrics가 내는 레지스트리(서비스 지표 묶음과 같은 것을 쓴다) */
  readonly registry: PlatformMetrics['registry'];

  readonly requests: Counter<'path' | 'result'>;
  readonly droppedSamples: Counter<'path' | 'reason'>;
  readonly bodyBytes: Histogram<'path'>;

  readonly lcp: Histogram<'app' | 'route' | 'device_class'>;
  readonly inp: Histogram<'app' | 'route' | 'device_class'>;
  readonly fcp: Histogram<'app' | 'route' | 'device_class'>;
  readonly ttfb: Histogram<'app' | 'route' | 'device_class'>;
  readonly cls: Histogram<'app' | 'route' | 'device_class'>;

  readonly longTask: Counter<'app' | 'route'>;
  readonly jsError: Counter<'app' | 'route'>;
  readonly apiFail: Counter<'app' | 'route' | 'class'>;

  readonly queueReflect: Histogram<'app' | 'route'>;
  readonly seatDeltaE2e: Histogram<'app' | 'route'>;
  readonly seatmapReady: Histogram<'app' | 'route'>;
  readonly paymentConfirm: Histogram<'app' | 'route'>;
  readonly scannerJudge: Histogram<'app' | 'route'>;
  readonly wsReconnect: Counter<'app' | 'route'>;

  /** Sentry 봉투 전달 결과(F-01-12-sentry, 계획 §3.4). forwarded·failed·disabled·invalid·overflow·rate_limited */
  readonly sentryForward: Counter<'result'>;
  readonly sentryForwardSeconds: Histogram<string>;

  readonly remoteLoadFailed: Counter<'app' | 'route' | 'remote' | 'reason'>;
  readonly cspViolation: Counter<'app' | 'directive'>;
  readonly searchResultsShown: Counter<'app' | 'route' | 'zero'>;
  readonly searchSuggestShown: Counter<'app' | 'route'>;
  readonly searchSuggestSelected: Counter<'app' | 'route' | 'kind' | 'position'>;
  readonly searchResultClick: Counter<'app' | 'route' | 'position_bucket'>;
  readonly searchRequery: Counter<'app' | 'route'>;

  constructor(service = SERVICE) {
    const base = new PlatformMetrics(service);
    this.registry = base.registry;
    const registers = [this.registry];
    const histogram = <L extends string>(name: string, help: string, labelNames: readonly L[], buckets?: number[]) =>
      new Histogram<L>({ name, help, labelNames, ...(buckets ? { buckets } : {}), registers });

    this.requests = new Counter({
      name: 'telemetry_ingest_requests_total',
      help: '수집기가 받은 HTTP 요청 수(경로·결과별). 배열 원소가 여럿이어도 요청 하나는 1이다',
      labelNames: ['path', 'result'],
      registers,
    });
    this.droppedSamples = new Counter({
      name: 'telemetry_ingest_dropped_samples_total',
      help: '지표로 바꾸지 않은 표본 수(경로·까닭별)',
      labelNames: ['path', 'reason'],
      registers,
    });
    this.bodyBytes = histogram('telemetry_ingest_body_bytes', '받은 본문 크기(바이트, 경로별)', ['path'], BODY_BYTES_BUCKETS);

    this.lcp = histogram('rum_lcp_seconds', 'LCP(초)', ['app', 'route', 'device_class'], [...LATENCY_BUCKETS_SECONDS]);
    this.inp = histogram('rum_inp_seconds', 'INP(초)', ['app', 'route', 'device_class'], [...LATENCY_BUCKETS_SECONDS]);
    this.fcp = histogram('rum_fcp_seconds', 'FCP(초)', ['app', 'route', 'device_class'], [...LATENCY_BUCKETS_SECONDS]);
    this.ttfb = histogram('rum_ttfb_seconds', 'TTFB(초)', ['app', 'route', 'device_class'], [...LATENCY_BUCKETS_SECONDS]);
    this.cls = histogram('rum_cls', 'CLS(무단위)', ['app', 'route', 'device_class'], CLS_BUCKETS);

    this.longTask = new Counter({ name: 'rum_long_task_total', help: '긴 작업 수', labelNames: ['app', 'route'], registers });
    this.jsError = new Counter({ name: 'rum_js_error_total', help: '자바스크립트 오류 수', labelNames: ['app', 'route'], registers });
    this.apiFail = new Counter({ name: 'rum_api_fail_total', help: 'API 실패 수(분류별)', labelNames: ['app', 'route', 'class'], registers });

    this.queueReflect = histogram('queue_reflect_seconds', '대기열 반영 지연(초)', ['app', 'route'], [...LATENCY_BUCKETS_SECONDS]);
    this.seatDeltaE2e = histogram('seat_delta_e2e_seconds', '좌석 델타 종단 지연(초)', ['app', 'route'], [...LATENCY_BUCKETS_SECONDS]);
    this.seatmapReady = histogram('seatmap_ready_seconds', '좌석도 준비 지연(초)', ['app', 'route'], [...LATENCY_BUCKETS_SECONDS]);
    this.paymentConfirm = histogram('payment_confirm_seconds', '결제 확인 지연(초)', ['app', 'route'], [...LATENCY_BUCKETS_SECONDS]);
    this.scannerJudge = histogram('scanner_judge_seconds', '스캐너 판정 지연(초)', ['app', 'route'], [...LATENCY_BUCKETS_SECONDS]);
    this.wsReconnect = new Counter({ name: 'ws_reconnect_total', help: 'WebSocket 다시 연결 수', labelNames: ['app', 'route'], registers });

    this.sentryForward = new Counter({
      name: 'telemetry_ingest_sentry_forward_total',
      help: 'Sentry 봉투 전달 결과(결과별). 본문·주소·사용자 식별값은 라벨에 쓰지 않는다',
      labelNames: ['result'],
      registers,
    });
    this.sentryForwardSeconds = new Histogram<string>({
      name: 'telemetry_ingest_sentry_forward_seconds',
      help: 'Sentry 봉투 전달 요청 지연(초, 보낸 사건만)',
      labelNames: [],
      buckets: [...LATENCY_BUCKETS_SECONDS],
      registers,
    });

    this.remoteLoadFailed = new Counter({
      name: 'remote_load_failed_total',
      help: '원격 위젯 불러오기 실패 수(원격·까닭별, ADR-0361 결정 5)',
      labelNames: ['app', 'route', 'remote', 'reason'],
      registers,
    });
    this.cspViolation = new Counter({
      name: 'csp_violation_total',
      help: 'CSP 위반 수(앱·지시어별). 주소·문서 주소는 라벨에 쓰지 않는다',
      labelNames: ['app', 'directive'],
      registers,
    });
    this.searchResultsShown = new Counter({
      name: 'search_results_shown_total',
      help: '검색 결과를 보여 준 수(결과 없음 여부별, ADR-0271 결정 20)',
      labelNames: ['app', 'route', 'zero'],
      registers,
    });
    this.searchSuggestShown = new Counter({ name: 'search_suggest_shown_total', help: '검색 자동완성을 보여 준 수', labelNames: ['app', 'route'], registers });
    this.searchSuggestSelected = new Counter({
      name: 'search_suggest_selected_total',
      help: '검색 자동완성을 고른 수(종류·순위별)',
      labelNames: ['app', 'route', 'kind', 'position'],
      registers,
    });
    this.searchResultClick = new Counter({
      name: 'search_result_click_total',
      help: '검색 결과를 누른 수(순위 묶음별)',
      labelNames: ['app', 'route', 'position_bucket'],
      registers,
    });
    this.searchRequery = new Counter({ name: 'search_requery_total', help: '같은 화면에서 다시 검색한 수', labelNames: ['app', 'route'], registers });

    // 라벨 집합이 정해진 지표는 0으로 미리 둔다(대시보드가 없는 시계열과 0을 헷갈리지 않게, docs/observability.md §8).
    for (const path of ['rum', 'csp', 'err'] as const) {
      for (const result of ['accepted', 'invalid', 'app_rejected', 'route_rejected', 'duplicate', 'unsupported'] as const)
        this.requests.inc({ path, result }, 0);
      for (const reason of ['invalid', 'app', 'route', 'duplicate'] as const) this.droppedSamples.inc({ path, reason }, 0);
    }
    for (const result of ['forwarded', 'failed', 'disabled', 'invalid', 'overflow', 'rate_limited'] as const) this.sentryForward.inc({ result }, 0);
  }

  request(path: IngestPath, result: IngestResult): void {
    this.requests.inc({ path, result });
  }

  dropped(path: IngestPath, reason: DropReason, count = 1): void {
    if (count > 0) this.droppedSamples.inc({ path, reason }, count);
  }

  observeBody(path: IngestPath, bytes: number): void {
    this.bodyBytes.observe({ path }, bytes);
  }

  csp(app: string, directive: string): void {
    this.cspViolation.inc({ app, directive });
  }
}
