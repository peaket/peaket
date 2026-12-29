// T=0·판매 중 탭 지표 위젯의 Prometheus 원천(d5 §7.2 '위젯의 연결 판단' 표, docs/observability.md §8 '관제 지표 위젯의 원천 이름').
// - 쿼리는 이 파일에 고정한다(화면이 임의 쿼리를 보내지 못한다).
// - 위젯 하나를 쿼리 하나로 묻는다. 위젯마다 1초에 한 번 읽으므로, 칸마다 나누면 지표 창고가 받는 요청이 칸 수만큼 는다.
// - 회차 이름표가 있는 것은 funnel_stage_total·funnel_baseline_ratio뿐이다. 나머지는 모든 회차를 합친 값이고 화면이 그렇게 적는다.
// - 카운터 시계열은 처음 셀 때 생긴다. 그래서 '시계열 없음'은 원천 서비스가 긁히고 있을 때만 0이고, 아니면 받지 못한 값(null)이다(ADR-0069 결정 1, 온세일 SLO 규칙과 같은 꼴).
import type { WidgetReadQuery, WidgetSource } from '../domain/ports.js';
import { WidgetSourceUnavailable } from '../domain/ports.js';
import { FUNNEL_WIDGET_STAGES, WIDGET_PROVIDERS, type WidgetHistory, type WidgetKey, type WidgetValue } from '../domain/widgets.js';
import { CDN_RULES } from '../../readiness/index.js';
import { HISTORY_STEP_SECONDS, widgetHistoryOf } from './widget-history.js';
import { BUDGET_RULES, type PrometheusQuery } from './prometheus-judgement-sources.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 지표를 내는 서비스(up의 app 이름표, prometheus/scrape-*.yaml) */
type App = 'admission-ctrl' | 'identity-svc' | 'queue-svc' | 'purchase-svc' | 'payment-svc' | 'ticket-svc' | 'trust-svc';
type Stage = (typeof FUNNEL_WIDGET_STAGES)[number];

/** 칸 이름 → 식. 식의 결과는 이름표 없는 값 하나다 */
type Parts = Readonly<Record<string, string>>;

const isScraped = (app: App): string => `(max(up{app="${app}"}) == 1)`;
const countOf = (app: App, selector: string, window: string): string => `((sum(increase(${selector}[${window}])) or vector(0)) and on() ${isScraped(app)})`;
const quantileOf = (q: number, metric: string, matchers: string, window: string): string => `histogram_quantile(${q}, sum by (le) (rate(${metric}_bucket${matchers}[${window}])))`;

/** 서비스 HTTP 경로 하나의 초당 요청·p99·5xx 비율(최근 1분). 원천 이름은 온세일 SLO 기록 규칙(rules/slo-onsale.yaml)과 같다 */
function requestParts(app: App, route: string, method: 'GET' | 'POST' = 'POST'): Parts {
  const METRIC = 'http_server_request_duration_seconds';
  const all = `service="${app}",route="${route}",method="${method}"`;
  const perSecond = `sum(rate(${METRIC}_count{${all}}[1m]))`;
  return {
    perSecond: `((${perSecond} or vector(0)) and on() ${isScraped(app)})`,
    p99Seconds: quantileOf(0.99, METRIC, `{${all}}`, '1m'),
    errorRatio: `((sum(rate(${METRIC}_count{${all},status_class="5xx"}[1m])) or vector(0)) / (${perSecond} > 0))`,
  };
}

const STAGE_APP: Record<Stage, App> = { admitted: 'queue-svc', first_hold: 'purchase-svc', payment_accepted: 'purchase-svc', approved: 'payment-svc', issued: 'ticket-svc' };
/** 기준선이 있는 단계(ops-svc funnel-baseline의 transition). 나머지 두 단계는 기준선을 재지 않는다 */
const STAGE_BASELINE: Partial<Record<Stage, string>> = { first_hold: 'admitted_to_first_hold', payment_accepted: 'first_hold_to_payment_accepted' };

const stageCount = (eventId: string, stage: Stage, window: string): string => countOf(STAGE_APP[stage], `funnel_stage_total{event_id="${eventId}",stage="${stage}"}`, window);
const verdicts = (matchers: string): string => countOf('trust-svc', `trust_verdicts_total${matchers}`, '5m');
const submissions = (results: string): string => countOf('queue-svc', `queue_verification_submissions_total{result=~"${results}"}`, '5m');

const PROVIDER_APP: Record<(typeof WIDGET_PROVIDERS)[number], App> = { 'identity-provider': 'identity-svc', 'human-check': 'trust-svc' };
const providerParts = (provider: (typeof WIDGET_PROVIDERS)[number]): Parts => ({
  [`calls_${provider}`]: countOf(PROVIDER_APP[provider], `dependency_requests_total{dependency="${provider}"}`, '5m'),
  [`failed_${provider}`]: countOf(PROVIDER_APP[provider], `dependency_requests_total{dependency="${provider}",outcome=~"error|timeout"}`, '5m'),
  [`p99_${provider}`]: quantileOf(0.99, 'dependency_request_duration_seconds', `{dependency="${provider}"}`, '5m'),
});

/** 대기 순번 결과를 게시한 결과(admission_batch_publish_total의 status) */
const publishes = (statuses: string, window: string): string => countOf('admission-ctrl', `admission_batch_publish_total{status=~"${statuses}"}`, window);

const stateFileParts = requestParts('queue-svc', '/v1/queues/{eventId}/segment-states/{file}', 'GET');

const PASSED = 'passed|passed_without_human_check';

type BoardKey = Extract<
  WidgetKey,
  | 'queue-entry-throughput.summary'
  | 'purchase-seat-hold.summary'
  | 'purchase-payment-budget.summary'
  | 'bot-block.summary'
  | 'verification.summary'
  | 'purchase-funnel.summary'
  | 'queue-order.summary'
  | 'queue-file.summary'
  | 'queue-cdn-edge.summary'
  | 'providers.summary'
>;

/** 위젯 키 → 칸 이름별 식 */
export const BOARD_PARTS: Record<BoardKey, (eventId: string) => Parts> = {
  'queue-entry-throughput.summary': (eventId) => ({ ...requestParts('queue-svc', '/v1/queues/{eventId}/entries'), admittedPerMinute: stageCount(eventId, 'admitted', '1m') }),
  'purchase-seat-hold.summary': () => requestParts('purchase-svc', '/v1/events/{eventId}/holds'),
  'purchase-payment-budget.summary': (eventId) => ({
    confirmedCount: countOf('payment-svc', 'payment_confirm_resolution_seconds_count', '5m'),
    confirmP99Seconds: quantileOf(0.99, 'payment_confirm_resolution_seconds', '', '5m'),
    allowed: `max(${BUDGET_RULES.allowed}{event_id="${eventId}",journey="payment_confirm"})`,
    used: `max(${BUDGET_RULES.used}{event_id="${eventId}",journey="payment_confirm"})`,
  }),
  'bot-block.summary': () => ({
    verdictCount: verdicts(''),
    challengeCount: verdicts('{verdict="CHALLENGE"}'),
    blockListHits: countOf('trust-svc', 'trust_block_list_hits_total{signal="BLOCK_LIST"}', '5m'),
    honeypotHits: countOf('trust-svc', 'trust_honeypot_hits_total', '5m'),
  }),
  'verification.summary': () => ({
    challengeCount: verdicts('{verdict="CHALLENGE"}'),
    judgedCount: submissions(`${PASSED}|challenge_failed|reverify_required|person_mismatch`),
    passedCount: submissions(PASSED),
    unavailableCount: submissions('unavailable'),
    appealCount: countOf('queue-svc', 'queue_verification_appeals_total{result="accepted"}', '5m'),
  }),
  'purchase-funnel.summary': (eventId) => ({
    ...Object.fromEntries(FUNNEL_WIDGET_STAGES.map((stage) => [stage, stageCount(eventId, stage, '5m')])),
    ...Object.fromEntries(Object.entries(STAGE_BASELINE).map(([stage, transition]) => [`baseline_${stage}`, `max(funnel_baseline_ratio{event_id="${eventId}",transition="${transition}"})`])),
  }),
  'queue-order.summary': () => ({
    beforeTurnCount: countOf('queue-svc', 'queue_admit_before_turn_total', '1h'),
    systemFailedCount: countOf('queue-svc', 'queue_turn_entry_failed_total{cause="system"}', '1h'),
    userExpiredCount: countOf('queue-svc', 'queue_turn_entry_failed_total{cause="user"}', '1h'),
    etaRatioP90: quantileOf(0.9, 'queue_eta_error_ratio', '', '5m'),
  }),
  'queue-file.summary': () => ({
    publishedCount: publishes('PUBLISHED|REPAIRED', '1h'),
    waitingCount: publishes('WAITING_BEACON|WAITING_REPLICA', '1m'),
    stoppedCount: countOf('admission-ctrl', 'queue_shuffle_beacon_stopped_total', '1h'),
    rootDiscloseP99Seconds: quantileOf(0.99, 'queue_shuffle_root_disclose_seconds', '', '1h'),
    revealFailedCount: countOf('admission-ctrl', 'queue_shuffle_seed_reveal_total{status="ERROR"}', '1h'),
  }),
  // CloudFront 값은 1분 합계·평균이고 늦게 온다(exporters/yace.yaml). 같은 배포를 두 작업이 가져와 max로 하나만 쓴다
  'queue-cdn-edge.summary': () => ({
    cdnPerSecond: 'max(aws_cloudfront_requests_sum{distribution="queue"}) / 60',
    hitRatio: `max(${CDN_RULES.ratio})`,
    edgeErrorRatio: 'max(aws_cloudfront_502_error_rate_average{distribution="queue"} + aws_cloudfront_504_error_rate_average{distribution="queue"}) / 100',
    quotaRatio: 'max(cdn_quota_utilization_ratio{distribution="queue"})',
    originPerSecond: stateFileParts.perSecond!,
    originErrorRatio: stateFileParts.errorRatio!,
    mirrorFailedCount: countOf('queue-svc', 'queue_state_mirror_failures_total', '5m'),
  }),
  'providers.summary': () => Object.assign({}, ...WIDGET_PROVIDERS.map(providerParts)) as Parts,
};

/** 그래프로 그리는 칸. 이름은 BOARD_PARTS의 칸이자 위젯 값의 칸이다 */
export const HISTORY_PARTS: Partial<Record<BoardKey, readonly string[]>> = {
  'queue-entry-throughput.summary': ['perSecond', 'p99Seconds', 'admittedPerMinute'],
  'purchase-seat-hold.summary': ['perSecond', 'p99Seconds'],
  'purchase-payment-budget.summary': ['confirmedCount', 'confirmP99Seconds'],
  'bot-block.summary': ['verdictCount', 'challengeCount'],
  'queue-cdn-edge.summary': ['originPerSecond'],
};

const BOARD_KEYS = Object.keys(BOARD_PARTS) as BoardKey[];
const isBoardKey = (key: WidgetKey): key is BoardKey => (BOARD_KEYS as readonly WidgetKey[]).includes(key);

/** 칸마다 part 이름표를 붙여 한 쿼리로 잇는다 */
export const joinParts = (parts: Parts): string =>
  Object.entries(parts)
    .map(([name, expr]) => `label_replace(${expr}, "part", "${name}", "", "")`)
    .join(' or ');

/** increase는 창 끝을 늘려 셈해 정수가 아니다. 드문 사건을 0으로 깎지 않게 올린다 */
const toCount = (v: number | null): number | null => (v === null ? null : Math.max(0, Math.ceil(v - 1e-9)));

type ReadPart = (name: string) => number | null;

function funnelStages(part: ReadPart) {
  return FUNNEL_WIDGET_STAGES.map((stage, i) => {
    const count = part(stage);
    const before = i === 0 ? null : part(FUNNEL_WIDGET_STAGES[i - 1]!);
    return {
      stage,
      count: toCount(count),
      ratio: count !== null && before !== null && before > 0 ? count / before : null,
      baseline: part(`baseline_${stage}`),
    };
  });
}

export class PrometheusBoardSource implements WidgetSource {
  readonly keys: readonly WidgetKey[] = BOARD_KEYS;
  constructor(
    private readonly prom: Pick<PrometheusQuery, 'instant' | 'range'>,
    private readonly o: { readonly hasCdn: boolean } = { hasCdn: true },
  ) {}

  async read(key: WidgetKey, q: WidgetReadQuery): Promise<WidgetValue> {
    if (!isBoardKey(key)) throw new WidgetSourceUnavailable(`이 원천의 키가 아니다: ${key}`);
    if (q.eventId === null || !UUID.test(q.eventId)) throw new WidgetSourceUnavailable('회차가 없다');
    const parts = BOARD_PARTS[key](q.eventId.toLowerCase());
    const [samples, history] = await Promise.all([this.prom.instant(joinParts(parts), q.nowMs), this.#history(key, parts, q.range)]);
    const values = new Map(samples.map((s) => [s.metric.part ?? '', Number(s.value?.[1] ?? Number.NaN)]));
    const part: ReadPart = (name) => {
      const v = values.get(name);
      return v !== undefined && Number.isFinite(v) ? v : null;
    };
    const count: ReadPart = (name) => toCount(part(name));
    const base = { source: 'prometheus' as const, at: new Date(q.nowMs).toISOString(), eventId: q.eventId, ...(history ? { history } : {}) };
    const requests = () => ({ perSecond: part('perSecond'), p99Seconds: part('p99Seconds'), errorRatio: part('errorRatio') });
    switch (key) {
      case 'queue-entry-throughput.summary':
        return { ...base, widgetKey: key, ...requests(), admittedPerMinute: count('admittedPerMinute') };
      case 'purchase-seat-hold.summary':
        return { ...base, widgetKey: key, ...requests() };
      case 'purchase-payment-budget.summary':
        return { ...base, widgetKey: key, confirmedCount: count('confirmedCount'), confirmP99Seconds: part('confirmP99Seconds'), allowed: part('allowed'), used: part('used') };
      case 'bot-block.summary':
        return { ...base, widgetKey: key, verdictCount: count('verdictCount'), challengeCount: count('challengeCount'), blockListHits: count('blockListHits'), honeypotHits: count('honeypotHits') };
      case 'verification.summary':
        return {
          ...base,
          widgetKey: key,
          challengeCount: count('challengeCount'),
          judgedCount: count('judgedCount'),
          passedCount: count('passedCount'),
          unavailableCount: count('unavailableCount'),
          appealCount: count('appealCount'),
        };
      case 'purchase-funnel.summary':
        return { ...base, widgetKey: key, stages: funnelStages(part) };
      case 'queue-order.summary':
        return {
          ...base,
          widgetKey: key,
          beforeTurnCount: count('beforeTurnCount'),
          systemFailedCount: count('systemFailedCount'),
          userExpiredCount: count('userExpiredCount'),
          etaRatioP90: part('etaRatioP90'),
        };
      case 'queue-file.summary':
        return {
          ...base,
          widgetKey: key,
          publishedCount: count('publishedCount'),
          waitingCount: count('waitingCount'),
          stoppedCount: count('stoppedCount'),
          rootDiscloseP99Seconds: part('rootDiscloseP99Seconds'),
          revealFailedCount: count('revealFailedCount'),
        };
      case 'queue-cdn-edge.summary': {
        const cdn: ReadPart = (name) => (this.o.hasCdn ? part(name) : null);
        return {
          ...base,
          widgetKey: key,
          hasCdn: this.o.hasCdn,
          cdnPerSecond: cdn('cdnPerSecond'),
          hitRatio: cdn('hitRatio'),
          edgeErrorRatio: cdn('edgeErrorRatio'),
          quotaRatio: cdn('quotaRatio'),
          originPerSecond: part('originPerSecond'),
          originErrorRatio: part('originErrorRatio'),
          mirrorFailedCount: count('mirrorFailedCount'),
        };
      }
      case 'providers.summary':
        return {
          ...base,
          widgetKey: key,
          providers: WIDGET_PROVIDERS.map((provider) => ({ provider, callCount: count(`calls_${provider}`), failedCount: count(`failed_${provider}`), p99Seconds: part(`p99_${provider}`) })),
        };
    }
  }

  /** 그래프의 지난 값. 읽지 못하면 싣지 않는다(지금 값은 그대로 보인다) */
  async #history(key: BoardKey, parts: Parts, range: WidgetReadQuery['range']): Promise<WidgetHistory | undefined> {
    const names = HISTORY_PARTS[key];
    if (!range || !names) return undefined;
    const drawn = Object.fromEntries(names.map((name) => [name, parts[name]!]));
    try {
      return widgetHistoryOf(await this.prom.range(joinParts(drawn), { ...range, stepSeconds: HISTORY_STEP_SECONDS }), names, range);
    } catch {
      return undefined;
    }
  }
}

/** 화면 체감 속도의 p75(팬 웹, 최근 15분)와 네트워크 신호. 재전송 비율 1%는 [가정]이다(ADR-0067 결정: 기준값은 wbs 4.1.1에서 확정) */
export const DIAGNOSTICS_PARTS: Parts = {
  inp: quantileOf(0.75, 'rum_inp_seconds', '{app="web"}', '15m'),
  lcp: quantileOf(0.75, 'rum_lcp_seconds', '{app="web"}', '15m'),
  listenOverflows: 'sum(increase(node_netstat_TcpExt_ListenOverflows[5m]))',
  retransRatio: '(sum(rate(node_netstat_Tcp_RetransSegs[5m])) / (sum(rate(node_netstat_Tcp_OutSegs[5m])) > 0))',
};
export const RETRANS_WARN_RATIO = 0.01;

const TOP_QUERIES = 'topk(5, sum by (datname, queryid) (increase(pg_stat_statements_seconds_total[15m])))';
/** 최근 15분에 DB 시간을 가장 많이 쓴 쿼리 다섯과 그 호출 수(observability §8 '쿼리 통계 예외', 문장은 싣지 않는다) */
export const SLOW_QUERY_QUERIES = {
  seconds: TOP_QUERIES,
  calls: `sum by (datname, queryid) (increase(pg_stat_statements_calls_total[15m])) and on (datname, queryid) ${TOP_QUERIES}`,
} as const;

const toMs = (seconds: number | null): number | null => (seconds === null ? null : seconds * 1_000);

function networkOf(listenOverflows: number | null, retransRatio: number | null): 'ok' | 'warn' | 'unknown' {
  if ((listenOverflows ?? 0) > 0 || (retransRatio ?? 0) > RETRANS_WARN_RATIO) return 'warn';
  return listenOverflows === null || retransRatio === null ? 'unknown' : 'ok';
}

/** 진단 힌트(RUM·느린 쿼리·네트워크). 원천마다 따로 비므로 받은 칸만 싣는다 */
export class PrometheusDiagnosticsSource implements WidgetSource {
  readonly keys: readonly WidgetKey[] = ['ops-diagnostics.summary'];
  constructor(private readonly prom: Pick<PrometheusQuery, 'instant'>) {}

  async read(_key: WidgetKey, q: WidgetReadQuery): Promise<WidgetValue> {
    const [parts, seconds, calls] = await Promise.all([joinParts(DIAGNOSTICS_PARTS), SLOW_QUERY_QUERIES.seconds, SLOW_QUERY_QUERIES.calls].map((x) => this.prom.instant(x, q.nowMs)));
    const part: ReadPart = (name) => {
      const v = Number(parts!.find((s) => s.metric.part === name)?.value?.[1] ?? Number.NaN);
      return Number.isFinite(v) ? v : null;
    };
    const idOf = (m: Record<string, string>) => `${m.datname ?? ''}\u0000${m.queryid ?? ''}`;
    const callsOf = new Map(calls!.map((s) => [idOf(s.metric), Number(s.value?.[1])]));
    const slowQueries = seconds!
      .map((s) => ({ metric: s.metric, seconds: Number(s.value?.[1]), calls: callsOf.get(idOf(s.metric)) ?? 0 }))
      .filter((s) => s.seconds > 0 && s.calls > 0)
      .sort((a, b) => b.seconds - a.seconds)
      .map((s) => ({ queryId: s.metric.queryid ?? '', db: s.metric.datname ?? '', calls: Math.round(s.calls), meanMs: (s.seconds / s.calls) * 1_000, maxMs: null }));
    return {
      widgetKey: 'ops-diagnostics.summary',
      source: 'prometheus',
      at: new Date(q.nowMs).toISOString(),
      eventId: q.eventId,
      rumInpP75Ms: toMs(part('inp')),
      rumLcpP75Ms: toMs(part('lcp')),
      slowQueries: seconds!.length === 0 ? null : slowQueries,
      network: networkOf(part('listenOverflows'), part('retransRatio')),
    };
  }
}

/** 지표 창고 주소가 없을 때(local·시험): 이 파일의 위젯은 늘 원천 실패 값 */
export class UnavailableBoardSource implements WidgetSource {
  readonly keys: readonly WidgetKey[] = [...BOARD_KEYS, 'ops-diagnostics.summary', 'ops-auto-actions.list'];
  async read(): Promise<WidgetValue> {
    throw new WidgetSourceUnavailable('PEAKET_PROMETHEUS_URL이 없다');
  }
}

/** 오류 도구를 잇지 않은 환경: '새로 생긴 오류'는 늘 원천 실패 값 */
export class UnavailableErrorsSource implements WidgetSource {
  readonly keys: readonly WidgetKey[] = ['errors.summary'];
  async read(): Promise<WidgetValue> {
    throw new WidgetSourceUnavailable('오류 도구의 주소·토큰·조직 이름이 없다');
  }
}
