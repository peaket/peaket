// 위젯 값의 Prometheus 원천(클러스터 안 Prometheus HTTP API /api/v1/query·/api/v1/query_range, ADR-0068 결정 2, ADR-0360 결정 9).
// 위젯 키 둘: 대기열 팀 입장 비율(admission-ctrl 지표, 회차 라벨 event_id)과 구매 팀 결제사(payment-svc 지표, 결제사 라벨 pg).
// 쿼리는 이 파일에 고정한다(화면이 임의 쿼리를 보내지 못한다, openapi '임의 쿼리를 받지 않는다'). 회차 ID는 UUID만 받아 라벨 값에 넣는다.
// 원천이 답하지 않거나 모양이 틀리면 WidgetSourceUnavailable을 던진다(흐름·조회가 source-unavailable로 낸다).
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import { WidgetSourceUnavailable, type WidgetReadQuery, type WidgetSource } from '../domain/ports.js';
import { HISTORY_STEP_SECONDS, widgetHistoryOf } from './widget-history.js';
import { WIDGET_KEYS, WIDGET_SOURCE_OF, type WidgetHistory, type WidgetKey, type WidgetValue } from '../domain/widgets.js';

/** 한 번 묻는 시간 상한 2초 [가정]: 위젯 주기(1초)보다 길게 걸리면 다음 주기가 건너뛴다 */
export const PROMETHEUS_TIMEOUT_MS = 2_000;
/** 그래프 점 간격 15초 [가정](15분 창에 60점) */
export const PROMETHEUS_RANGE_STEP_S = 15;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 이 원천이 맡는 키: 원격 위젯 둘(관제 판단 위젯 넷은 F-03-3 원천들이 맡는다) */
export const REMOTE_WIDGET_KEYS: readonly WidgetKey[] = ['queue-admission-rate.summary', 'purchase-pg-status.summary'];

interface PromSample {
  metric: Record<string, string>;
  value?: [number, string];
  values?: [number, string][];
}

const sel = (eventId: string | null): string => {
  if (eventId === null) return '';
  if (!UUID.test(eventId)) throw new WidgetSourceUnavailable('회차 ID가 UUID가 아니다');
  return `{event_id="${eventId.toLowerCase()}"}`;
};

/** 위젯 키별 쿼리(control-tower §13 위젯 원천 표가 지표 이름을 가리킨다) */
export const WIDGET_QUERIES = {
  admission: (eventId: string | null) => {
    const s = sel(eventId);
    return {
      ratio: `max(admission_ratio${s})`,
      target: `max(admission_target${s})`,
      slotsUsed: `max(admission_slots_used${s})`,
      inFlight: `max(admission_in_flight${s})`,
      soonWaiting: `max(admission_soon_waiting${s})`,
      // queue-svc 히스토그램에는 회차 이름표가 없다(observability §8 '이름표는 값이 몇 개뿐인 것만')
      soonWaitP99: 'histogram_quantile(0.99, sum by (le) (rate(admission_soon_wait_seconds_bucket[5m])))',
    };
  },
  pg: {
    limitRatio: 'max by (pg) (payment_pg_limit_ratio)',
    circuitOpen: 'max by (pg) (payment_pg_circuit_open)',
    inflight: 'sum by (pg) (payment_pg_inflight)',
    concurrencyLimit: 'sum by (pg) (payment_pg_limit{kind="concurrency"})',
    approvalRatio:
      'sum by (pg) (increase(payment_confirm_total{outcome="approved"}[5m])) / sum by (pg) (increase(payment_confirm_total{outcome=~"approved|declined|unknown"}[5m]))',
    saturatedPerMin: 'sum by (pg) (rate(payment_pg_saturated_total[1m])) * 60',
    // 결제 확정 소요(observability §5 '결제 확정 소요 신호'): 승인 호출, direct만(전환 검토 RB-07), 전체 경로(재시도 포함, NFR-006 Degraded)
    callP99: 'histogram_quantile(0.99, sum by (le, pg) (rate(payment_confirm_seconds_bucket[5m])))',
    confirmP99Direct: 'histogram_quantile(0.99, sum by (le, pg) (rate(payment_confirm_resolution_seconds_bucket{path="direct"}[5m])))',
    confirmP99All: 'histogram_quantile(0.99, sum by (le, pg) (rate(payment_confirm_resolution_seconds_bucket[5m])))',
  },
} as const;

const num = (v: string | undefined): number | null => {
  if (v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Prometheus가 원천인 키(WIDGET_SOURCE_OF가 prometheus인 키, 관제 판단 위젯 넷 포함). rt-sales.summary는 관제 실시간 표 원천이 맡는다(F-04-1). 이 파일의 원천이 맡는 키는 REMOTE_WIDGET_KEYS다 */
export const PROMETHEUS_WIDGET_KEYS: readonly WidgetKey[] = WIDGET_KEYS.filter((k) => WIDGET_SOURCE_OF[k] === 'prometheus');

export class PrometheusWidgetSource implements WidgetSource {
  readonly keys: readonly WidgetKey[] = REMOTE_WIDGET_KEYS;

  constructor(private readonly http: ExternalHttpClient) {}

  static fromUrl(baseUrl: string): PrometheusWidgetSource {
    return new PrometheusWidgetSource(createExternalHttpClient({ provider: 'prometheus', baseUrl, timeoutCapMs: PROMETHEUS_TIMEOUT_MS }));
  }

  private async query(path: '/api/v1/query' | '/api/v1/query_range', query: Record<string, string | number>): Promise<PromSample[]> {
    let res: Response;
    try {
      res = await this.http.request({ method: 'GET', path, query });
    } catch (err) {
      throw new WidgetSourceUnavailable(err instanceof Error ? err.name : 'request');
    }
    if (!res.ok) throw new WidgetSourceUnavailable(`status ${res.status}`);
    const body = (await res.json().catch(() => undefined)) as { status?: string; data?: { result?: unknown } } | undefined;
    if (body?.status !== 'success' || !Array.isArray(body.data?.result)) throw new WidgetSourceUnavailable('응답 모양');
    return body.data.result as PromSample[];
  }

  private async instant(q: string, nowMs: number): Promise<PromSample[]> {
    return this.query('/api/v1/query', { query: q, time: nowMs / 1000 });
  }

  private async range(q: string, r: { fromMs: number; toMs: number }): Promise<PromSample[]> {
    return this.query('/api/v1/query_range', { query: q, start: r.fromMs / 1000, end: r.toMs / 1000, step: PROMETHEUS_RANGE_STEP_S });
  }

  /** 입장 자리 그래프의 지난 값. 읽지 못하면 싣지 않는다 */
  async #admissionHistory(qs: ReturnType<typeof WIDGET_QUERIES.admission>, range: { fromMs: number; toMs: number }): Promise<WidgetHistory | undefined> {
    const names = ['target', 'slotsUsed', 'soonWaiting'] as const;
    const drawn = names.map((name) => `label_replace(${qs[name]}, "part", "${name}", "", "")`).join(' or ');
    try {
      const samples = await this.query('/api/v1/query_range', { query: drawn, start: range.fromMs / 1000, end: range.toMs / 1000, step: HISTORY_STEP_SECONDS });
      return widgetHistoryOf(samples, names, range);
    } catch {
      return undefined;
    }
  }

  async read(key: WidgetKey, q: WidgetReadQuery): Promise<WidgetValue> {
    const at = new Date(q.nowMs).toISOString();
    if (key === 'queue-admission-rate.summary') {
      const qs = WIDGET_QUERIES.admission(q.eventId);
      const [ratio, target, slotsUsed, inFlight, soonWaiting, soonWaitP99] = await Promise.all([qs.ratio, qs.target, qs.slotsUsed, qs.inFlight, qs.soonWaiting, qs.soonWaitP99].map((x) => this.instant(x, q.nowMs)));
      const first = (s: PromSample[] | undefined) => num(s?.[0]?.value?.[1]);
      const [series, history] = q.range ? await Promise.all([this.range(qs.ratio, q.range).then((s) => s[0]?.values ?? []), this.#admissionHistory(qs, q.range)]) : [];
      return {
        widgetKey: key,
        source: 'prometheus',
        at,
        eventId: q.eventId,
        ratio: first(ratio),
        target: first(target),
        slotsUsed: first(slotsUsed),
        inFlight: first(inFlight),
        soonWaiting: first(soonWaiting),
        soonWaitP99Seconds: first(soonWaitP99),
        ...(history ? { history } : {}),
        ...(series ? { series: series.flatMap(([t, v]) => (num(v) === null ? [] : [{ at: new Date(t * 1000).toISOString(), ratio: num(v)! }])) } : {}),
      };
    }
    // 이 원천이 맡지 않는 키(rt-sales.summary는 관제 실시간 표 원천, F-04-1)
    if (key !== 'purchase-pg-status.summary') throw new WidgetSourceUnavailable(`이 원천의 키가 아니다: ${key}`);
    const p = WIDGET_QUERIES.pg;
    // 한 질의라도 실패하면 Promise.all이 거절해 부분 값을 돌려주지 않는다(WidgetSourceUnavailable)
    const [limitRatio, circuitOpen, inflight, concurrencyLimit, approvalRatio, saturated, callP99, confirmP99Direct, confirmP99All] = await Promise.all(
      [p.limitRatio, p.circuitOpen, p.inflight, p.concurrencyLimit, p.approvalRatio, p.saturatedPerMin, p.callP99, p.confirmP99Direct, p.confirmP99All].map((x) => this.instant(x, q.nowMs)),
    );
    const byPg = (s: PromSample[]) => new Map(s.map((x) => [x.metric.pg ?? '', num(x.value?.[1])] as const));
    const maps = {
      limitRatio: byPg(limitRatio!),
      circuitOpen: byPg(circuitOpen!),
      inflight: byPg(inflight!),
      concurrencyLimit: byPg(concurrencyLimit!),
      approvalRatio: byPg(approvalRatio!),
      saturated: byPg(saturated!),
      callP99: byPg(callP99!),
      confirmP99Direct: byPg(confirmP99Direct!),
      confirmP99All: byPg(confirmP99All!),
    };
    const names = [...new Set(Object.values(maps).flatMap((m) => [...m.keys()]))].filter((n) => n !== '').sort();
    const series = q.range ? await this.range(p.limitRatio, q.range) : undefined;
    return {
      widgetKey: key,
      source: 'prometheus',
      at,
      eventId: q.eventId,
      pgs: names.map((pg) => {
        const open = maps.circuitOpen.get(pg);
        return {
          pg,
          limitRatio: maps.limitRatio.get(pg) ?? null,
          circuitOpen: open === undefined || open === null ? null : open > 0,
          inflight: maps.inflight.get(pg) ?? null,
          concurrencyLimit: maps.concurrencyLimit.get(pg) ?? null,
          approvalRatio: maps.approvalRatio.get(pg) ?? null,
          saturatedPerMin: maps.saturated.get(pg) ?? null,
          callP99Seconds: maps.callP99.get(pg) ?? null,
          confirmP99DirectSeconds: maps.confirmP99Direct.get(pg) ?? null,
          confirmP99AllSeconds: maps.confirmP99All.get(pg) ?? null,
        };
      }),
      ...(series
        ? {
            series: series.flatMap((s) =>
              (s.values ?? []).flatMap(([t, v]) => (num(v) === null ? [] : [{ at: new Date(t * 1000).toISOString(), pg: s.metric.pg ?? '', limitRatio: num(v)! }])),
            ),
          }
        : {}),
    };
  }
}

/** 원천 주소가 없을 때(local·시험): 늘 source-unavailable */
export class UnavailableWidgetSource implements WidgetSource {
  readonly keys: readonly WidgetKey[] = REMOTE_WIDGET_KEYS;
  async read(): Promise<WidgetValue> {
    throw new WidgetSourceUnavailable('PEAKET_PROMETHEUS_URL이 없다');
  }
}
