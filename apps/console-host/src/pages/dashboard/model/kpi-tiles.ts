// 탭 맨 위의 핵심 숫자. 값·기준·색은 아래 위젯의 숫자 줄(model/metric-values.ts)에서 그대로 골라 와 두 곳이 어긋나지 않게 한다.
import type { DashboardWidgetKey, WidgetTab } from './live-widgets';
import { entryThroughputView, paymentBudgetView, seatHoldView, type MetricRow, type MetricView } from './metric-values';
import { rtSalesViewOf, type RtSalesValue } from './rt-sales-value';

export interface KpiTile {
  /** 숫자 줄의 이름 */
  label: string;
  /** 추세선으로 그릴 선(model/widget-lines.ts). 지난 값이 없는 숫자면 비운다 */
  line?: string;
  /** 숫자 아래에 적는 범위. 없으면 숫자 줄의 기준을 그대로 적는다 */
  scope?: string;
}
export interface KpiGroup {
  key: DashboardWidgetKey;
  rowsOf: (value: never) => readonly MetricRow[];
  tiles: readonly KpiTile[];
}

const group = <V>(key: DashboardWidgetKey, viewOf: (value: V) => Pick<MetricView, 'rows'>, tiles: readonly KpiTile[]): KpiGroup => ({ key, rowsOf: (value) => viewOf(value).rows, tiles });

const salesView = (value: RtSalesValue): Pick<MetricView, 'rows'> => {
  const { tiles, freshness } = rtSalesViewOf(value);
  return { rows: tiles.map((t) => ({ label: t.label, text: t.value, note: `잠정 · ${freshness.text}` })) };
};

const ENTRY = 'queue-entry-throughput.summary';
const HOLD = group('purchase-seat-hold.summary', seatHoldView, [{ label: '홀드 응답 p99', line: 'p99Seconds' }]);
const PAYMENT = group('purchase-payment-budget.summary', paymentBudgetView, [{ label: '결제 확정 소요 p99', line: 'confirmP99Seconds' }]);

export const KPI_GROUPS: Record<WidgetTab, readonly KpiGroup[]> = {
  t0: [
    group(ENTRY, entryThroughputView, [
      { label: '초당 진입 요청', line: 'perSecond', scope: '모든 회차 · 최근 1분' },
      { label: '진입 응답 p99', line: 'p99Seconds' },
      { label: '이 회차의 분당 입장', line: 'admittedPerMinute', scope: '최근 1분' },
    ]),
    HOLD,
    PAYMENT,
    group('rt-sales.summary', salesView, [{ label: '지금 대기' }]),
  ],
  live: [
    group(ENTRY, entryThroughputView, [
      { label: '초당 진입 요청', line: 'perSecond', scope: '모든 회차 · 최근 1분' },
      { label: '이 회차의 분당 입장', line: 'admittedPerMinute', scope: '최근 1분' },
    ]),
    HOLD,
    PAYMENT,
    group('rt-sales.summary', salesView, [{ label: '잔여' }, { label: '지금 대기' }]),
  ],
};
