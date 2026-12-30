// 관제 위젯 키와 값 모양(openapi /v1/ops/widgets/{widgetKey}·/v1/ops/events/{eventId}/live, docs/frontend.md §4.4.5·§4.6, ADR-0360 결정 9).
// 키 이름은 '위젯이름.대상'이다. 원격 위젯 둘(대기열 팀 입장 비율, 구매 팀 결제사), 관제 실시간 표(rt-sales.summary, F-04-1), 호스트 판단 위젯 넷(F-03-3), T=0·판매 중 탭의 지표 위젯 일곱을 실제 값으로 잇는다.
// 값은 숫자·상태만 싣고 화면 글자는 위젯이 만든다. 원천을 못 읽으면 같은 키에 error 'source-unavailable'을 싣는다(200).
import { z } from 'zod';

export const WIDGET_KEYS = [
  'queue-admission-rate.summary',
  'purchase-pg-status.summary',
  'rt-sales.summary',
  // 관제 판단 위젯 넷(F-03-3 OPS-380, ADR-0371 결정 8): T-30분 점검 실시간 항목, 여정별 남은 허용 실패, 포화도 요약, 진단 힌트
  'ops-readiness.checklist',
  'ops-budget.journeys',
  'ops-saturation.summary',
  'ops-diagnostics.summary',
  // T=0·판매 중 탭의 지표 위젯(d5 §7.2 연결 판단 표). 지표 이름은 adapters/prometheus-board-source.ts가 정한다
  'queue-entry-throughput.summary',
  'purchase-seat-hold.summary',
  'purchase-payment-budget.summary',
  'bot-block.summary',
  'verification.summary',
  'purchase-funnel.summary',
  'queue-order.summary',
  'queue-file.summary',
  'queue-cdn-edge.summary',
  'providers.summary',
  'errors.summary',
  // 탭 맨 위와 위 상태 바의 걸린 자동 조치(d5 §7.2, ADR-0653). 위젯 흐름이 아니라 조회로 읽는다
  'ops-auto-actions.list',
] as const;
export type WidgetKey = (typeof WIDGET_KEYS)[number];

export const WIDGET_SOURCE_NAMES = ['prometheus', 'clickhouse', 'sentry'] as const;
export type WidgetSourceName = (typeof WIDGET_SOURCE_NAMES)[number];

/** 키마다 값의 원천(openapi OpsWidgetValue.source). rt-sales.summary는 관제 실시간 표(ClickHouse rt 뷰, F-04-1) */
export const WIDGET_SOURCE_OF = {
  'queue-admission-rate.summary': 'prometheus',
  'purchase-pg-status.summary': 'prometheus',
  'rt-sales.summary': 'clickhouse',
  'ops-readiness.checklist': 'prometheus',
  'ops-budget.journeys': 'prometheus',
  'ops-saturation.summary': 'prometheus',
  'ops-diagnostics.summary': 'prometheus',
  'queue-entry-throughput.summary': 'prometheus',
  'purchase-seat-hold.summary': 'prometheus',
  'purchase-payment-budget.summary': 'prometheus',
  'bot-block.summary': 'prometheus',
  'verification.summary': 'prometheus',
  'purchase-funnel.summary': 'prometheus',
  'queue-order.summary': 'prometheus',
  'queue-file.summary': 'prometheus',
  'queue-cdn-edge.summary': 'prometheus',
  'providers.summary': 'prometheus',
  'errors.summary': 'sentry',
  'ops-auto-actions.list': 'prometheus',
} as const satisfies Record<WidgetKey, WidgetSourceName>;

/** 그래프 창 15분 [가정](frontend §3.10 '들고 있는 양의 상한') */
export const WIDGET_RANGE_MS = 15 * 60_000;
/** 위젯 조회 창 상한 1시간 [가정](알림 표 보관과 같은 길이) */
export const WIDGET_MAX_RANGE_MS = 3_600_000;
/** 위젯 흐름이 값을 다시 계산하는 주기 1초 [가정](frontend §3.10 '1초 점') */
export const WIDGET_TICK_MS = 1_000;
/** 위젯 흐름 한 번에 받는 키 수 상한(보이는 위젯 아홉 + 여유) */
export const WIDGET_KEYS_PER_STREAM = 16;

export function isWidgetKey(v: string): v is WidgetKey {
  return (WIDGET_KEYS as readonly string[]).includes(v);
}

const nullableNumber = z.number().nullable();

/** 그래프의 지난 값. 위젯 조회(REST)만 싣는다. 선 이름은 그 위젯 값의 칸 이름이고, 점은 from부터 stepSeconds 간격이다 */
export const WidgetHistory = z.object({ from: z.string(), stepSeconds: z.number().int(), lines: z.record(z.string(), z.array(nullableNumber)) });
export type WidgetHistory = z.output<typeof WidgetHistory>;

/** 원천을 못 읽은 값(두 키 같은 모양) */
export const WidgetUnavailable = z.object({
  widgetKey: z.enum(WIDGET_KEYS),
  source: z.enum(WIDGET_SOURCE_NAMES),
  at: z.string(),
  eventId: z.string().nullable(),
  error: z.literal('source-unavailable'),
});

/** 대기열 팀 '입장 비율·빈자리'(admission-ctrl 지표 admission_ratio·admission_target·admission_slots_used·admission_in_flight·admission_soon_waiting) */
export const QueueAdmissionRateSummary = z.object({
  widgetKey: z.literal('queue-admission-rate.summary'),
  source: z.literal('prometheus'),
  at: z.string(),
  eventId: z.string().nullable(),
  ratio: nullableNumber,
  target: nullableNumber,
  slotsUsed: nullableNumber,
  inFlight: nullableNumber,
  soonWaiting: nullableNumber,
  /** 곧 입장 대기 p99(초). 회차 이름표가 없어 모든 회차를 합친 값이다 */
  soonWaitP99Seconds: nullableNumber.optional(),
  history: WidgetHistory.optional(),
  /** 위젯 조회(REST)만 싣는다: 최근 창의 입장 비율 점 */
  series: z.array(z.object({ at: z.string(), ratio: z.number() })).optional(),
});

/** 구매 팀 '결제사'(payment-svc 지표 payment_pg_limit_ratio·payment_pg_circuit_open·payment_pg_inflight·payment_pg_saturated_total과 결제 확정 히스토그램 p99). 결제사 지표는 회차 라벨이 없어 회차와 무관하다 */
export const PurchasePgStatusSummary = z.object({
  widgetKey: z.literal('purchase-pg-status.summary'),
  source: z.literal('prometheus'),
  at: z.string(),
  eventId: z.string().nullable(),
  pgs: z.array(
    z.object({
      pg: z.string(),
      limitRatio: nullableNumber,
      circuitOpen: z.boolean().nullable(),
      inflight: nullableNumber,
      /** 지금 허용하는 동시 승인 호출 수(파드 합). 한도 사용률은 inflight ÷ 이 값이다 */
      concurrencyLimit: nullableNumber.optional(),
      /** 최근 5분 승인율(승인 ÷ 승인·거절·결과 모름, 지표 사전 12번). 끝난 승인이 없으면 null */
      approvalRatio: nullableNumber.optional(),
      saturatedPerMin: nullableNumber,
      /** 결제사 승인 호출 p99(초, payment_confirm_seconds) */
      callP99Seconds: nullableNumber,
      /** 승인 요청 시작→결과 확정 p99(초, 재시도 큐에 안 들어간 direct 경로) */
      confirmP99DirectSeconds: nullableNumber,
      /** 같은 p99(초, direct+retry_queue 전체) */
      confirmP99AllSeconds: nullableNumber,
    }),
  ),
  /** 위젯 조회(REST)만 싣는다: 최근 창의 결제사별 한도 사용률 점 */
  series: z.array(z.object({ at: z.string(), pg: z.string(), limitRatio: z.number() })).optional(),
});

/** 관제 실시간 표 '판매 누적·구역별 잔여석'(F-04-1, docs/streaming.md §4.1·§4.5). 실시간 잠정값이다 */
export const RtSalesSummary = z.object({
  widgetKey: z.literal('rt-sales.summary'),
  source: z.literal('clickhouse'),
  at: z.string(),
  eventId: z.string().nullable(),
  sold: z.number().int(),
  remaining: z.number().int().nullable(),
  salesAmount: z.number().int(),
  ordersConfirmed: z.number().int(),
  ticketsIssued: z.number().int(),
  waiting: z.number().int(),
  queueEntries: z.number().int(),
  /** name은 회차 기준 자료의 구역 이름이다. 기준 자료가 없으면 싣지 않는다 */
  sections: z.array(z.object({ sectionId: z.string(), name: z.string().optional(), sold: z.number().int(), remaining: z.number().int().nullable() })),
  tiers: z.array(z.object({ tierId: z.string(), name: z.string().optional(), sold: z.number().int(), remaining: z.number().int().nullable() })),
  /** 판매 시작부터 센 퍼널 다섯 단계(analytics F3 차례) */
  funnel: z.object({ admitted: z.number().int(), firstHold: z.number().int(), paymentAccepted: z.number().int(), approved: z.number().int(), issued: z.number().int() }).optional(),
  freshnessSeconds: z.number(),
  degraded: z.boolean(),
  tradeGap: z.boolean(),
});

const ReadinessItemValue = z.object({
  key: z.string(),
  group: z.enum(['required', 'recommended', 'display']),
  status: z.enum(['pass', 'fail', 'unknown', 'not-in-env', 'deferred', 'display-only']),
  value: z.number().optional(),
  unit: z.string().optional(),
  at: z.string().optional(),
  reason: z.string().optional(),
});

/** T-30분 점검 탭의 실시간 항목(readiness 컨텍스트의 점검 계산, GET /v1/ops/events/{eventId}/readiness의 items·preview와 같다) */
export const OpsReadinessChecklist = z.object({
  widgetKey: z.literal('ops-readiness.checklist'),
  source: z.literal('prometheus'),
  at: z.string(),
  eventId: z.string().nullable(),
  items: z.array(ReadinessItemValue),
  preview: z.object({ verdict: z.enum(['go', 'no-go']), failedRequired: z.array(z.string()), failedRecommended: z.array(z.string()) }),
});

/** 여정 일곱(asyncapi OpsAlert.journey)과 동시 입장 목표에 묶인 네 여정(control-tower §6의 3, ADR-0126) */
export const BUDGET_JOURNEYS = ['detail', 'queue_entry', 'queue_state', 'hold', 'seat_status', 'payment_accept', 'payment_confirm'] as const;
export const LINKED_JOURNEYS: readonly (typeof BUDGET_JOURNEYS)[number][] = ['hold', 'seat_status', 'payment_accept', 'payment_confirm'];

/** 여정별 남은 허용 실패(기록 규칙 peaket:slo:onsale_*{event_id,journey}, docs/observability.md §8). 시계열이 없는 여정은 null과 까닭 */
export const OpsBudgetJourneys = z.object({
  widgetKey: z.literal('ops-budget.journeys'),
  source: z.literal('prometheus'),
  at: z.string(),
  eventId: z.string().nullable(),
  journeys: z.array(
    z.object({
      journey: z.enum(BUDGET_JOURNEYS),
      linked: z.boolean(),
      allowed: nullableNumber,
      used: nullableNumber,
      remaining: nullableNumber,
      burnShort: nullableNumber.optional(),
      burnLong: nullableNumber.optional(),
      reason: z.string().optional(),
    }),
  ),
});

export const SATURATION_LEVELS = ['ok', 'warn', 'danger', 'unknown'] as const;
const SaturationField = z.object({ value: nullableNumber, level: z.enum(SATURATION_LEVELS) });

/** 포화도 요약(CPU·Redis 메모리 비율·Kafka 밀림·이벤트 루프 p99). 요약 level은 가장 나쁜 칸, 값이 없는 칸이 있으면 ok가 아니다 */
export const OpsSaturationSummary = z.object({
  widgetKey: z.literal('ops-saturation.summary'),
  source: z.literal('prometheus'),
  at: z.string(),
  eventId: z.string().nullable(),
  level: z.enum(SATURATION_LEVELS),
  cpu: SaturationField,
  redisMemory: SaturationField,
  kafkaLag: SaturationField,
  eventLoop: SaturationField,
});

/** 진단 힌트(RUM·느린 쿼리·네트워크, 운영 명령 없음). 어느 원천에도 회차 이름표가 없어 모든 회차를 합친 값이다 */
export const OpsDiagnosticsSummary = z.object({
  widgetKey: z.literal('ops-diagnostics.summary'),
  source: z.literal('prometheus'),
  at: z.string(),
  eventId: z.string().nullable(),
  rumInpP75Ms: nullableNumber,
  rumLcpP75Ms: nullableNumber,
  /** 쿼리 통계를 받지 못했으면 null(빈 목록은 '느린 쿼리 없음'으로 읽힌다). 내보내기 도구가 최대 시간을 주지 않아 maxMs는 늘 null이다 */
  slowQueries: z.array(z.object({ queryId: z.string(), db: z.string(), calls: z.number(), meanMs: z.number(), maxMs: nullableNumber })).nullable(),
  network: z.enum(['ok', 'warn', 'unknown']),
});

const boardWidget = <K extends WidgetKey>(key: K) => ({
  widgetKey: z.literal(key),
  source: z.literal('prometheus'),
  at: z.string(),
  eventId: z.string().nullable(),
});

/** 요청 처리(모든 회차 합, 최근 1분). 요청이 없으면 perSecond 0이고 p99·errorRatio는 null이다 */
const requestFields = { perSecond: nullableNumber, p99Seconds: nullableNumber, errorRatio: nullableNumber };

/** T=0 '대기열 진입·입장 처리량'. 요청 칸은 모든 회차 합이고 admittedPerMinute만 이 회차 값이다 */
export const QueueEntryThroughputSummary = z.object({ ...boardWidget('queue-entry-throughput.summary'), ...requestFields, admittedPerMinute: nullableNumber, history: WidgetHistory.optional() });

/** T=0 '좌석 홀드 p99'(모든 회차 합) */
export const PurchaseSeatHoldSummary = z.object({ ...boardWidget('purchase-seat-hold.summary'), ...requestFields, history: WidgetHistory.optional() });

/** T=0 '결제 확정·남은 허용 실패'(모든 회차 합, 최근 5분과 온세일 70분 예산) */
export const PurchasePaymentBudgetSummary = z.object({
  ...boardWidget('purchase-payment-budget.summary'),
  confirmedCount: nullableNumber,
  confirmP99Seconds: nullableNumber,
  allowed: nullableNumber,
  used: nullableNumber,
  history: WidgetHistory.optional(),
});

/** T=0 '봇 차단'(모든 회차 합, 최근 5분). 판정은 통과와 추가 검증 둘뿐이다(bot-defense §15) */
export const BotBlockSummary = z.object({
  ...boardWidget('bot-block.summary'),
  verdictCount: nullableNumber,
  challengeCount: nullableNumber,
  blockListHits: nullableNumber,
  honeypotHits: nullableNumber,
  history: WidgetHistory.optional(),
});

/** T=0 '추가 검증 유입·통과율·이의'(모든 회차 합, 최근 5분). judgedCount는 통과·실패가 갈린 제출(제출 한도·무응답 제외)이다 */
export const VerificationSummary = z.object({
  ...boardWidget('verification.summary'),
  challengeCount: nullableNumber,
  judgedCount: nullableNumber,
  passedCount: nullableNumber,
  unavailableCount: nullableNumber,
  appealCount: nullableNumber,
});

/** 퍼널 단계(packages/platform/src/funnel.ts FUNNEL_STAGES와 같은 이름·차례) */
export const FUNNEL_WIDGET_STAGES = ['admitted', 'first_hold', 'payment_accepted', 'approved', 'issued'] as const;

/** 판매 중 퍼널(이 회차, 최근 5분). ratio는 앞 단계 대비 비율, baseline은 처리량 급감 경보가 쓰는 기준선이다(기준선이 없으면 null) */
export const PurchaseFunnelSummary = z.object({
  ...boardWidget('purchase-funnel.summary'),
  stages: z.array(z.object({ stage: z.enum(FUNNEL_WIDGET_STAGES), count: nullableNumber, ratio: nullableNumber, baseline: nullableNumber })),
});

/** 판매 중 '대기 순서'(모든 회차 합). 실패 수는 최근 1시간, 예상 대기 오차는 최근 5분의 실제 대기 ÷ 처음 보인 예상 대기다 */
export const QueueOrderSummary = z.object({
  ...boardWidget('queue-order.summary'),
  beforeTurnCount: nullableNumber,
  systemFailedCount: nullableNumber,
  userExpiredCount: nullableNumber,
  etaRatioP90: nullableNumber,
});

/** T=0 '대기 순번 섞기·결과 게시'(모든 회차 합). waitingCount는 최근 1분에 난수·복제를 기다린 횟수라 0보다 크면 지금 기다리는 중이다 */
export const QueueFileSummary = z.object({
  ...boardWidget('queue-file.summary'),
  publishedCount: nullableNumber,
  waitingCount: nullableNumber,
  stoppedCount: nullableNumber,
  rootDiscloseP99Seconds: nullableNumber,
  revealFailedCount: nullableNumber,
});

/** T=0 '상태 조회량·CDN 적중률'(모든 회차 합). hasCdn이 거짓이면 CDN이 없는 환경(local·ci·demo)이라 CDN 칸은 늘 null이다 */
export const QueueCdnEdgeSummary = z.object({
  ...boardWidget('queue-cdn-edge.summary'),
  hasCdn: z.boolean(),
  cdnPerSecond: nullableNumber,
  hitRatio: nullableNumber,
  edgeErrorRatio: nullableNumber,
  quotaRatio: nullableNumber,
  originPerSecond: nullableNumber,
  originErrorRatio: nullableNumber,
  mirrorFailedCount: nullableNumber,
  history: WidgetHistory.optional(),
});

/** T=0 '본인확인·사람 확인 성공률'에 싣는 제공자(platform MeasuredDependency와 같은 이름) */
export const WIDGET_PROVIDERS = ['identity-provider', 'human-check'] as const;

/** T=0 '본인확인·사람 확인 성공률'(모든 회차 합, 최근 5분). failedCount는 제공자 오류와 시간 초과다 */
export const ProvidersSummary = z.object({
  ...boardWidget('providers.summary'),
  providers: z.array(z.object({ provider: z.enum(WIDGET_PROVIDERS), callCount: nullableNumber, failedCount: nullableNumber, p99Seconds: nullableNumber })),
});

/** 판매 중 '새로 생긴 오류'(모든 앱·서버 합). newCount는 마지막 배포 판에서 처음 난 오류 종류 수이고 hasMore면 그보다 많다 */
export const ErrorsSummary = z.object({
  widgetKey: z.literal('errors.summary'),
  source: z.literal('sentry'),
  at: z.string(),
  eventId: z.string().nullable(),
  newCount: z.number().int(),
  hasMore: z.boolean(),
  top: z.array(z.object({ id: z.string(), title: z.string(), count: z.number() })),
});

/** 상태가 남는 자동 조치(docs/architecture.md §5 표). 상태 지표가 있는 것만 모은다(ADR-0653) */
export const AUTO_ACTION_NAMES = ['budget-hold', 'payment-entry-pause', 'pg-circuit-open', 'pg-limit-lowered', 'dependency-circuit-open', 'rt-fallback', 'held-events'] as const;
export type AutoActionName = (typeof AUTO_ACTION_NAMES)[number];

/** '걸린 자동 조치'. level의 뜻은 조치마다 다르다(결제 진입 정지는 단계, 채널 상한은 낮춘 폭 %, 보류 사건은 건수) */
export const OpsAutoActionsList = z.object({
  ...boardWidget('ops-auto-actions.list'),
  actions: z.array(
    z.object({
      action: z.enum(AUTO_ACTION_NAMES),
      /** 결제사·의존 서비스·토픽 이름. 대상이 하나뿐인 조치는 null */
      target: z.string().nullable(),
      state: z.enum(['active', 'cleared']),
      /** 걸린 시각. 되돌아보는 창보다 오래됐거나 모르면 null */
      since: z.string().nullable(),
      clearedAt: z.string().nullable(),
      level: nullableNumber,
    }),
  ),
});

export const WidgetValue = z.union([
  QueueFileSummary,
  QueueCdnEdgeSummary,
  ProvidersSummary,
  ErrorsSummary,
  OpsAutoActionsList,
  QueueAdmissionRateSummary,
  PurchasePgStatusSummary,
  RtSalesSummary,
  OpsReadinessChecklist,
  OpsBudgetJourneys,
  OpsSaturationSummary,
  OpsDiagnosticsSummary,
  QueueEntryThroughputSummary,
  PurchaseSeatHoldSummary,
  PurchasePaymentBudgetSummary,
  BotBlockSummary,
  VerificationSummary,
  PurchaseFunnelSummary,
  QueueOrderSummary,
  WidgetUnavailable,
]);
export type WidgetValue = z.output<typeof WidgetValue>;

/** 쉼표로 이은 위젯 키 목록을 읽는다. 비었거나 모르는 키가 있으면 그 키 목록을 돌려준다(422) */
export function parseWidgetList(raw: string | undefined): { ok: true; keys: WidgetKey[] } | { ok: false; unknown: string[] } {
  const items = (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (items.length === 0 || items.length > WIDGET_KEYS_PER_STREAM) return { ok: false, unknown: items.length === 0 ? [''] : items.slice(WIDGET_KEYS_PER_STREAM) };
  const unknown = items.filter((k) => !isWidgetKey(k));
  if (unknown.length > 0) return { ok: false, unknown };
  return { ok: true, keys: [...new Set(items)] as WidgetKey[] };
}
