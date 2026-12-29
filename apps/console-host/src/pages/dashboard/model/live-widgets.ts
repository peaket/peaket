// 실제 값 대시보드의 위젯 정의. 이 파일이 화면 쪽 유일한 목록이고, 목록의 차례가 화면의 차례다.
// 위젯을 더하는 법: ① 서버 위젯 키를 DASHBOARD_WIDGET_KEYS에 더하고 ② 아래에 줄을 더하고 ③ host면 ui/live/HostWidget.tsx의 표에 그리는 부품을 잇는다.
// 값을 줄 서버가 아직 없는 지표는 줄을 두지 않는다(준비 중이라고 적은 자리를 만들지 않는다, docs/frontend.md §5.7).
import { ageText } from './entry-live';
import type { TabKey } from './live-stage';

/** 서버 WIDGET_KEYS와 같은 키(services/ops-svc/src/modules/live/domain/widgets.ts, dashboard-widgets.test.mjs가 대조한다) */
export const DASHBOARD_WIDGET_KEYS = [
  'queue-admission-rate.summary',
  'purchase-pg-status.summary',
  'rt-sales.summary',
  'ops-readiness.checklist',
  'ops-budget.journeys',
  'ops-saturation.summary',
  'ops-diagnostics.summary',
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
  // 격자의 위젯이 아니라 탭 맨 위 묶음과 위 상태 바가 읽는다(entities/auto-action)
  'ops-auto-actions.list',
] as const;
export type DashboardWidgetKey = (typeof DASHBOARD_WIDGET_KEYS)[number];

export type WidgetTab = Extract<TabKey, 't0' | 'live'>;

interface WidgetBase {
  /** 접은 위젯을 이 브라우저에 남길 때의 이름(케밥 표기) */
  name: string;
  title: string;
  tabs: readonly WidgetTab[];
  /** 넓은 화면에서 두 칸을 쓴다 */
  isWide?: boolean;
}
/** 대기열·구매 팀의 원격 위젯. name은 그 패키지가 내보내는 위젯 이름이다 */
export interface RemoteLiveWidget extends WidgetBase {
  view: 'remote';
  key: DashboardWidgetKey;
  team: 'queue' | 'purchase';
}
/** 호스트가 그리는 위젯. 위젯 키가 없으면 늘 여는 흐름의 값을 쓴다 */
export interface HostLiveWidget extends WidgetBase {
  view: 'host';
  key: DashboardWidgetKey | null;
}
export type LiveWidget = RemoteLiveWidget | HostLiveWidget;

export const LIVE_WIDGETS: readonly LiveWidget[] = [
  { name: 'purchase-funnel', title: '입장부터 발권까지 단계별 전환', tabs: ['live'], view: 'host', key: 'purchase-funnel.summary', isWide: true },
  { name: 'queue-entry-throughput', title: '대기열 진입·입장 처리량', tabs: ['t0', 'live'], view: 'host', key: 'queue-entry-throughput.summary', isWide: true },
  { name: 'admission-seats', title: '입장 자리와 대기', tabs: ['t0', 'live'], view: 'host', key: 'queue-admission-rate.summary', isWide: true },
  { name: 'purchase-seat-hold', title: '좌석 홀드', tabs: ['t0', 'live'], view: 'host', key: 'purchase-seat-hold.summary', isWide: true },
  { name: 'purchase-payment-budget', title: '결제 확정·남은 허용 실패', tabs: ['t0', 'live'], view: 'host', key: 'purchase-payment-budget.summary', isWide: true },
  { name: 'rt-sales', title: '구역별 잔여석', tabs: ['t0', 'live'], view: 'host', key: 'rt-sales.summary', isWide: true },
  { name: 'ops-budget', title: '여정별 남은 허용 실패·소진 배수', tabs: ['t0', 'live'], view: 'host', key: 'ops-budget.journeys' },
  { name: 'ops-control', title: '자동 제어', tabs: ['t0'], view: 'host', key: null },
  { name: 'queue-admission-rate', title: '입장 비율·빈자리', tabs: ['live'], view: 'remote', key: 'queue-admission-rate.summary', team: 'queue' },
  { name: 'purchase-pg-status', title: '결제사', tabs: ['live'], view: 'remote', key: 'purchase-pg-status.summary', team: 'purchase' },
  { name: 'bot-block', title: '봇 차단', tabs: ['t0'], view: 'host', key: 'bot-block.summary' },
  { name: 'verification', title: '추가 검증 유입·통과율·이의', tabs: ['t0'], view: 'host', key: 'verification.summary' },
  { name: 'providers', title: '본인확인·사람 확인 성공률', tabs: ['t0'], view: 'host', key: 'providers.summary' },
  { name: 'queue-file', title: '대기 순번 섞기·결과 게시', tabs: ['t0'], view: 'host', key: 'queue-file.summary' },
  { name: 'queue-cdn-edge', title: '상태 조회량·CDN 적중률', tabs: ['t0'], view: 'host', key: 'queue-cdn-edge.summary' },
  { name: 'ops-saturation', title: '포화도 요약', tabs: ['live'], view: 'host', key: 'ops-saturation.summary' },
  { name: 'queue-order', title: '대기 순서', tabs: ['live'], view: 'host', key: 'queue-order.summary' },
  { name: 'errors', title: '새로 생긴 오류', tabs: ['live'], view: 'host', key: 'errors.summary' },
  { name: 'ops-diagnostics', title: '진단 힌트 · 운영 명령 없음', tabs: ['live'], view: 'host', key: 'ops-diagnostics.summary' },
];

export const widgetsOf = (tab: WidgetTab): LiveWidget[] => LIVE_WIDGETS.filter((w) => w.tabs.includes(tab));

/** 위젯 값이 '오래된 값'이 되는 기준(ms). docs/frontend.md §5.7 '5초가 넘으면 경고 색' */
export const LIVE_STALE_MS = 5_000;

/** 값의 신선도. at이 없거나 읽을 수 없으면 null(표시하지 않는다) */
export function freshnessOf(at: string | null | undefined, nowMs: number): { stale: boolean; text: string } | null {
  const ms = at ? nowMs - Date.parse(at) : Number.NaN;
  if (!Number.isFinite(ms)) return null;
  const age = Math.max(0, ms);
  const stale = age > LIVE_STALE_MS;
  return { stale, text: stale ? `오래된 값 · ${ageText(age)}` : `${Math.floor(age / 1000)}초 전` };
}

export type LiveValueState = 'loading' | 'error' | 'unavailable' | 'value';

export function liveValueStateOf(value: { error?: string } | undefined, hasFailed: boolean): LiveValueState {
  if (value === undefined) return hasFailed ? 'error' : 'loading';
  return value.error === 'source-unavailable' ? 'unavailable' : 'value';
}
