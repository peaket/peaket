// SCR-029 대시보드의 위젯 아홉(대기열 팀 다섯·구매 팀 넷)과 서버 위젯 키의 잇는 표(F-03-1, docs/frontend.md §4.4.5·§5.7).
// 정본: ADR-0360 결정 9(위젯 아홉 가운데 원천이 있는 둘만 실제 값), ADR-0371 결정 8(관제 판단 위젯 키 넷),
// docs/review/plans/F-03-1.md '팀 위젯 범위'(원천이 없는 일곱은 고정 자료를 실제 값으로 읽지 않는다),
// docs/features/control-tower.md §12 '원천이 붙기 전에는 퍼블리싱 고정 자료로 그린다'(미리보기 화면만).
//
// 이 파일이 화면 쪽 유일한 매핑이다. 보드는 위젯 자리를 이름(원격 위젯 이름)으로 가리키고, 이 표가
//   - 서버 위젯 키가 있으면 실제 값(원격 위젯 또는 LiveSlots 부품)
//   - 없으면 '원천 없음' 카드(data-source="unavailable")
// 로 가른다. 서버 키 목록은 services/ops-svc/src/modules/live/domain/widgets.ts의 WIDGET_KEYS와 같아야 하고,
// dashboard-widgets.test.mjs가 두 파일을 대조해 값이 어긋나면 실패한다(값을 이 파일에만 옮겨 적지 않는다).
/** 서버 WIDGET_KEYS와 같은 일곱 키(대시보드가 실제 값으로 잇는 키) */
export const DASHBOARD_WIDGET_KEYS = [
  'queue-admission-rate.summary',
  'purchase-pg-status.summary',
  'rt-sales.summary',
  'ops-readiness.checklist',
  'ops-budget.journeys',
  'ops-saturation.summary',
  'ops-diagnostics.summary',
] as const;
export type DashboardWidgetKey = (typeof DASHBOARD_WIDGET_KEYS)[number];

/** 위젯 값이 '오래된 값'이 되는 기준(초). docs/frontend.md §5.7 '5초가 넘으면 경고 색' */
export const LIVE_STALE_MS = 5_000;

export type DashboardWidgetTab = 't0' | 'live';
export type DashboardWidgetRemote = 'queue' | 'purchase';

export interface DashboardTeamWidget {
  /** 보드의 제목 id(퍼블리싱과 같은 자리) */
  id: string;
  /** 원격 위젯 이름(apps/widgets 아래 각 패키지 src/index.ts의 QUEUE_WIDGETS·PURCHASE_WIDGETS) */
  name: string;
  title: string;
  /** 이 위젯이 서는 탭 */
  tab: DashboardWidgetTab;
  /** 내보내는 원격(대기열·구매) */
  remote: DashboardWidgetRemote;
  /** 서버 위젯 키. null이면 서버에 원천이 없어 '원천 없음' 카드다 */
  key: DashboardWidgetKey | null;
  /** 원천이 어디에 있어야 하는가(원격 없음 카드에 그대로 쓴다) */
  origin: string;
  /** 아직 키가 없는 까닭(지어내지 않고 밝힌다) */
  reason: string;
  /** 넓은 보드(4열·2열)에서 두 칸을 쓰는 위젯 */
  span?: 2;
}

/** 대시보드가 그리는 팀 위젯 아홉. 차례는 보드의 자리 차례(먼저 T=0, 다음 판매 중) */
export const DASHBOARD_TEAM_WIDGETS: readonly DashboardTeamWidget[] = [
  {
    id: 'w-entry',
    name: 'queue-entry-throughput',
    title: '대기열 진입·입장 처리량',
    tab: 't0',
    remote: 'queue',
    key: null,
    origin: '대기열 팀 원천(진입 RPS·p99·serving 전진)',
    reason: '진입 RPS·p99·serving 전진 지표는 아직 위젯 키에 연결되지 않았습니다. 대기열 팀 원천이 붙기 전까지 고정 숫자를 그리지 않습니다.',
    span: 2,
  },
  {
    id: 'w-file',
    name: 'queue-file',
    title: '대기 상태 파일 신선도·셔플 게시',
    tab: 't0',
    remote: 'queue',
    key: null,
    origin: '대기열 팀 원천(셔플·결과 파일 게시)',
    reason: '셔플·결과 파일 게시 시각은 아직 위젯 키에 연결되지 않았습니다. 원천이 붙기 전까지 고정 숫자를 그리지 않습니다.',
  },
  {
    id: 'w-cdn',
    name: 'queue-cdn-edge',
    title: '상태 조회량·CDN·엣지',
    tab: 't0',
    remote: 'queue',
    key: null,
    origin: '대기열 팀 원천(상태 조회량·CDN 적중률)',
    reason: '상태 조회량·CDN 적중률·배포별 한도는 아직 위젯 키에 연결되지 않았습니다. 원천이 붙기 전까지 고정 숫자를 그리지 않습니다.',
  },
  {
    id: 'w-hold',
    name: 'purchase-seat-hold',
    title: '좌석 홀드 p99',
    tab: 't0',
    remote: 'purchase',
    key: null,
    origin: '구매 팀 원천(좌석 홀드 p99·소진 배수)',
    reason: '좌석 홀드 p99·에러 버짓 소진 배수는 아직 위젯 키에 연결되지 않았습니다. 원천이 붙기 전까지 고정 숫자를 그리지 않습니다.',
  },
  {
    id: 'w-pay',
    name: 'purchase-payment-budget',
    title: '결제 확정·남은 허용 실패',
    tab: 't0',
    remote: 'purchase',
    key: null,
    origin: '구매 팀 원천(결제 확정·허용 실패)',
    reason: '결제 확정 소요·남은 허용 실패는 아직 위젯 키에 연결되지 않았습니다. 원천이 붙기 전까지 고정 숫자를 그리지 않습니다.',
  },
  {
    id: 'w-lfun',
    name: 'purchase-funnel',
    title: '퍼널(F3)',
    tab: 'live',
    remote: 'purchase',
    key: null,
    origin: '퍼널 지표(처리량 급감 경보와 같은 원천)',
    reason: '단계별 전환율(입장 → 첫 홀드 → 결제 접수 → 승인 → 발권)은 아직 위젯 키에 연결되지 않았습니다. 원천이 붙기 전까지 고정 숫자를 그리지 않습니다.',
    span: 2,
  },
  {
    id: 'w-lrate',
    name: 'queue-admission-rate',
    title: '입장 비율·빈자리',
    tab: 'live',
    remote: 'queue',
    key: 'queue-admission-rate.summary',
    origin: 'admission-ctrl 지표(admission_ratio·admission_target·admission_slots_used)',
    reason: '',
  },
  {
    id: 'w-lord',
    name: 'queue-order',
    title: '대기 순서',
    tab: 'live',
    remote: 'queue',
    key: null,
    origin: '대기열 팀 원천(대기 순서)',
    reason: '대기 순서·차례 전 입장 건수는 아직 위젯 키에 연결되지 않았습니다. 원천이 붙기 전까지 고정 숫자를 그리지 않습니다.',
  },
  {
    id: 'w-lpg',
    name: 'purchase-pg-status',
    title: '결제사',
    tab: 'live',
    remote: 'purchase',
    key: 'purchase-pg-status.summary',
    origin: 'payment-svc 지표(payment_pg_limit_ratio·payment_pg_circuit_open 등)',
    reason: '',
  },
];

/** 이름으로 위젯 하나를 찾는다(모르는 이름은 시험·개발 중 실수라 던진다) */
export function teamWidgetOf(name: string): DashboardTeamWidget {
  const widget = DASHBOARD_TEAM_WIDGETS.find((w) => w.name === name);
  if (!widget) throw new Error(`대시보드 위젯 이름이 아니다: ${name}`);
  return widget;
}

/** 원천(서버 위젯 키)이 있는 팀 위젯 둘 */
export const SOURCED_TEAM_WIDGETS = DASHBOARD_TEAM_WIDGETS.filter((w) => w.key !== null);

/** 원천이 없어 '원천 없음' 카드로 그리는 팀 위젯 일곱 */
export const NO_SOURCE_TEAM_WIDGETS = DASHBOARD_TEAM_WIDGETS.filter((w) => w.key === null);

/** 대시보드가 실제 값으로 잇는 위젯 키(팀 위젯 둘 + 호스트가 그리는 다섯) */
export const DASHBOARD_LIVE_KEYS = DASHBOARD_WIDGET_KEYS;

/** 값의 신선도. at이 없거나 읽을 수 없으면 null(표시하지 않는다) */
export function freshnessOf(at: string | null | undefined, nowMs: number): { ms: number; stale: boolean; text: string } | null {
  if (!at) return null;
  const ms = nowMs - Date.parse(at);
  if (!Number.isFinite(ms)) return null;
  const age = Math.max(0, ms);
  const seconds = Math.floor(age / 1000);
  return { ms: age, stale: age > LIVE_STALE_MS, text: age > LIVE_STALE_MS ? `오래된 값 · ${seconds}초 전` : `${seconds}초 전` };
}

/** 위젯 값의 지금 화면 상태(로딩·오류·원천 실패·오래된 값·값) */
export type LiveValueState = 'loading' | 'error' | 'unavailable' | 'stale' | 'value';

export function liveValueStateOf(value: { error?: string; at?: string } | undefined, failed: boolean, nowMs: number): LiveValueState {
  if (failed && value === undefined) return 'error';
  if (value === undefined) return 'loading';
  if (value.error === 'source-unavailable') return 'unavailable';
  const f = freshnessOf(value.at, nowMs);
  return f?.stale ? 'stale' : 'value';
}
