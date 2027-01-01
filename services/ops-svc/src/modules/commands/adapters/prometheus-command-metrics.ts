// 명령 4·5의 효과와 명령 3·11 정지 구간의 영향(ADR-0678 결정 2·3), 명령 2를 열어도 되는지 보는 핵심 지표(ADR-0721)를 지표 창고(Prometheus)에서 읽는다.
// - 쿼리는 이 파일에 고정한다. 회차 ID는 소문자 UUID만 넣는다.
// - 카운터 시계열은 처음 셀 때 생긴다. 그래서 '시계열 없음'은 그 서비스가 긁히고 있을 때만 0이고, 아니면 값이 없다(관제 위젯과 같은 규칙, prometheus-board-source.ts).
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import type { EffectMeasurement, TimeRange } from '../domain/command-effect.js';
import { READINESS_QUERIES } from '../../readiness/index.js';
import { CORE_METRIC_KEYS, type CoreMetricKey, type CoreMetrics } from '../domain/pause-release.js';
import type { CommandMetrics } from '../domain/ports.js';
import type { StopImpact, StopRange } from '../domain/stop-impact.js';
import { PROMETHEUS_URL_ENV } from './prometheus-settings-probe.js';

const QUERY_TIMEOUT_MS = 2_000;
/** 긁기 간격(15초)의 네 배보다 짧은 창에는 표본이 모자란다 */
const MIN_WINDOW_SECONDS = 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Parts = Readonly<Record<string, string>>;
interface Sample {
  readonly metric: Readonly<Record<string, string>>;
  readonly value: number;
}

const windowOf = ({ fromMs, toMs }: TimeRange): string => `${Math.max(MIN_WINDOW_SECONDS, Math.ceil((toMs - fromMs) / 1000))}s`;
const countIn = (window: string, app: string, selector: string): string => `((sum(increase(${selector}[${window}])) or vector(0)) and on() (max(up{app="${app}"}) == 1))`;

const PASSED = 'passed|passed_without_human_check';
const JUDGED = `${PASSED}|challenge_failed|reverify_required|person_mismatch`;

const effectParts = (window: string): Parts => ({
  entries: countIn(window, 'trust-svc', 'trust_verdicts_total{context="LOBBY_ENTRY"}'),
  challenged: countIn(window, 'trust-svc', 'trust_verdicts_total{context="LOBBY_ENTRY",verdict="CHALLENGE"}'),
  judged: countIn(window, 'queue-svc', `queue_verification_submissions_total{result=~"${JUDGED}"}`),
  passed: countIn(window, 'queue-svc', `queue_verification_submissions_total{result=~"${PASSED}"}`),
  objections: countIn(window, 'queue-svc', 'queue_verification_appeals_total{result="accepted"}'),
});

const stopParts = (window: string, eventIds: readonly string[]): Parts => ({
  completedPayments: countIn(window, 'payment-svc', `funnel_stage_total{stage="approved"${eventIds.length > 0 ? `,event_id=~"${eventIds.join('|')}"` : ''}}`),
  preTurnAdmissions: countIn(window, 'queue-svc', 'queue_admit_before_turn_total'),
  etaRatioP90: `histogram_quantile(0.9, sum by (le) (rate(queue_eta_error_ratio_bucket[${window}])))`,
});

const ENTRY_TO_PAYMENT_SERVERS = '{app=~"queue-svc|purchase-svc|payment-svc"}';
const ENTRY_TO_PAYMENT_JOURNEYS = '{journey=~"queue_entry|hold|payment_accept|payment_confirm"}';
/** 허용 실패의 3배까지는 연다 [가정]. 온세일 예산 SEV2의 기준과 같다(docs/observability.md §4) */
const ERROR_BUDGET_BURN_MAX = 3;

/**
 * 1이면 정상, 0이면 나쁨, 결과가 없으면 읽지 못함이다.
 * 처리량 급감(kind flow)과 예산 소진(kind slo)은 INCIDENTS에서 뺀다. 앞의 것은 입장을 멈춰서 생기고, 뒤의 것은 ERROR_RATE가 지금 값으로 본다
 */
const CORE_METRIC_QUERIES: Readonly<Record<CoreMetricKey, string>> = {
  SERVERS: `min(max by (app) (up${ENTRY_TO_PAYMENT_SERVERS})) * (count(count by (app) (up${ENTRY_TO_PAYMENT_SERVERS})) == bool 3)`,
  DATASTORES: READINESS_QUERIES.datastores,
  PAYMENT_PROVIDER: READINESS_QUERIES['payment-provider'],
  ERROR_RATE: `(count(peaket:slo_error_ratio:rate5m${ENTRY_TO_PAYMENT_JOURNEYS}) == bool 4) * (max(peaket:slo_error_ratio:rate5m${ENTRY_TO_PAYMENT_JOURNEYS} / on (journey) peaket:slo_error_budget:ratio) <= bool ${ERROR_BUDGET_BURN_MAX})`,
  INCIDENTS: '(count(ALERTS{alertstate="firing",severity="sev1",kind=~"invariant|cause|control"}) or vector(0)) == bool 0',
};

/** 칸마다 이름표를 붙여 한 쿼리로 묻는다(결과의 이름표 없는 값 하나씩) */
const joined = (parts: Parts): string =>
  Object.entries(parts)
    .map(([name, expr]) => `label_replace(${expr}, "part", "${name}", "", "")`)
    .join(' or ');

const byLabel = (samples: readonly Sample[], label: string): Map<string, number> => new Map(samples.map((s) => [s.metric[label] ?? '', s.value]));
const ratio = (part: number | undefined, whole: number | undefined): number | null => (part === undefined || whole === undefined || whole <= 0 ? null : Math.min(1, part / whole));
/** increase는 창 끝을 늘려 셈해 정수가 아니다. 드문 사건을 0으로 깎지 않게 올린다 */
const wholeCount = (v: number): number => Math.max(0, Math.ceil(v - 1e-9));

export class PrometheusCommandMetrics implements CommandMetrics, CoreMetrics {
  constructor(private readonly http: Pick<ExternalHttpClient, 'request'>) {}

  /** 지표 창고 주소가 없는 환경(local·시험)에는 이 원천이 없다 */
  static fromEnv(env: Record<string, string | undefined>): PrometheusCommandMetrics | undefined {
    const baseUrl = env[PROMETHEUS_URL_ENV]?.trim();
    return baseUrl ? new PrometheusCommandMetrics(createExternalHttpClient({ provider: 'prometheus', baseUrl, timeoutCapMs: QUERY_TIMEOUT_MS })) : undefined;
  }

  async effect(range: TimeRange): Promise<EffectMeasurement> {
    const part = byLabel(await this.#instant(joined(effectParts(windowOf(range))), range.toMs), 'part');
    const objections = part.get('objections');
    return {
      blockedRatio: ratio(part.get('challenged'), part.get('entries')),
      passRate: ratio(part.get('passed'), part.get('judged')),
      objections: objections === undefined ? null : wholeCount(objections),
    };
  }

  async healthy(nowMs: number): Promise<ReadonlyMap<CoreMetricKey, boolean>> {
    const part = byLabel(await this.#instant(joined(CORE_METRIC_QUERIES), nowMs), 'part');
    return new Map(CORE_METRIC_KEYS.flatMap((key) => (part.has(key) ? [[key, part.get(key) === 1] as const] : [])));
  }

  async stopImpact(range: StopRange): Promise<StopImpact> {
    const eventIds = range.eventIds.filter((id) => UUID.test(id));
    const [parts, targets, budget] = await Promise.all([
      this.#instant(joined(stopParts(windowOf(range), eventIds)), range.toMs),
      this.#beforeAfter('max by (event_id) (admission_target)', 'event_id', range),
      this.#errorBudget(range),
    ]);
    const part = byLabel(parts, 'part');
    const completed = part.get('completedPayments');
    const preTurn = part.get('preTurnAdmissions');
    const etaRatioP90 = part.get('etaRatioP90');
    return {
      ...(completed !== undefined ? { completedPayments: wholeCount(completed) } : {}),
      ...(preTurn !== undefined ? { preTurnAdmissions: wholeCount(preTurn) } : {}),
      ...(etaRatioP90 !== undefined ? { etaRatioP90 } : {}),
      ...(targets ? { admissionTargets: targets.filter((t) => t.before !== t.after).map(({ label, before, after }) => ({ eventId: label, before, after })) } : {}),
      ...(budget ? { errorBudget: budget } : {}),
    };
  }

  /** 여정마다의 예산. 원천에 회차 이름표가 없어 값은 모든 회차의 합이다(ADR-0382) */
  async #errorBudget(range: TimeRange): Promise<StopImpact['errorBudget']> {
    const [used, allowed] = await Promise.all([
      this.#beforeAfter('max by (journey) (peaket:slo:onsale_used)', 'journey', range),
      this.#instant('max by (journey) (peaket:slo:onsale_allowed)', range.toMs),
    ]);
    const allowedOf = byLabel(allowed, 'journey');
    return used?.flatMap(({ label, before, after }) => {
      const limit = allowedOf.get(label);
      return limit === undefined ? [] : [{ journey: label, allowed: limit, usedBefore: before, usedAfter: after }];
    });
  }

  /** 정지할 때와 끝의 값을 이름표마다 짝짓는다. 한쪽이라도 표본이 하나도 없으면 undefined */
  async #beforeAfter(query: string, label: string, { fromMs, toMs }: TimeRange): Promise<{ label: string; before: number; after: number }[] | undefined> {
    const [before, after] = await Promise.all([this.#instant(query, fromMs), this.#instant(query, toMs)]);
    if (before.length === 0 || after.length === 0) return undefined;
    const afterOf = byLabel(after, label);
    return [...byLabel(before, label)].flatMap(([key, value]) => {
      const end = afterOf.get(key);
      return end === undefined ? [] : [{ label: key, before: value, after: end }];
    });
  }

  /** 그 시각의 즉시 쿼리. 숫자가 아닌 값(NaN)은 표본이 없는 것으로 본다 */
  async #instant(query: string, atMs: number): Promise<Sample[]> {
    const res = await this.http.request({ method: 'GET', path: '/api/v1/query', query: { query, time: atMs / 1000 } });
    if (!res.ok) throw new Error(`prometheus-http-${res.status}`);
    const body = (await res.json()) as { status?: string; data?: { result?: { metric: Record<string, string>; value?: [number, string] }[] } };
    if (body.status !== 'success' || !Array.isArray(body.data?.result)) throw new Error('prometheus-response');
    return body.data.result.map((s) => ({ metric: s.metric, value: Number(s.value?.[1]) })).filter((s) => Number.isFinite(s.value));
  }
}
