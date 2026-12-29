// 호스트가 그리는 위젯 한 자리. 값을 읽는 동안 뼈대, 못 읽으면 [다시 시도] 카드, 읽으면 아래 표의 부품을 그린다.
// 새 호스트 위젯은 model/live-widgets.ts의 줄과 이 표의 줄 하나로 붙는다.
import type { ComponentType, CSSProperties } from 'react';
import type { DashboardWidgetKey, HostLiveWidget } from '../../model/live-widgets';
import type { RtSalesValue } from '../../model/rt-sales-value';
import type { LinePoints } from '../../model/widget-lines';
import { FailCard, Skeleton } from '../WidgetSlot';
import { BudgetWidget, type BudgetValue } from './BudgetWidget';
import { ControlWidget } from './ControlWidget';
import {
  admissionSeatsView,
  botBlockView,
  cdnEdgeView,
  entryThroughputView,
  paymentBudgetView,
  providersView,
  queueFileView,
  queueOrderView,
  seatHoldView,
  verificationView,
  type MetricView,
} from '../../model/metric-values';
import { DiagnosticsRow, type DiagnosticsValue } from './DiagnosticsRow';
import { ErrorsWidget, type ErrorsWidgetProps } from './ErrorsWidget';
import { FunnelWidget, type FunnelWidgetProps } from './FunnelWidget';
import { MetricWidget } from './MetricWidget';
import { RtSalesWidget } from './RtSalesWidget';
import { SaturationWidget, type SaturationValue } from './SaturationWidget';
import { useWidgetResult } from './use-widget-result';

interface BodyProps<T> {
  value: T;
  title: string;
  foldName: string;
  style: CSSProperties | undefined;
  lines: LinePoints | null;
}

interface HostBody {
  Body: ComponentType<BodyProps<unknown>>;
  /** 원천 실패 값을 스스로 그리는가. 아니면 [다시 시도] 카드로 바꾼다 */
  drawsUnavailable: boolean;
}

/** 값 모양은 위젯 키마다 다르고(openapi OpsWidget*), 그 짝은 이 표만 안다 */
const body = <T,>(Body: ComponentType<BodyProps<T>>, drawsUnavailable: boolean): HostBody => ({ Body: Body as ComponentType<BodyProps<unknown>>, drawsUnavailable });

/** 그래프와 이름·값 줄로 그리는 지표 위젯 */
const metric = <V,>(viewOf: (value: V) => MetricView): HostBody =>
  body<V & { widgetKey: string; at: string; eventId: string | null }>((props) => <MetricWidget {...props} viewOf={viewOf} />, true);

const BODIES: Partial<Record<DashboardWidgetKey, HostBody>> = {
  'ops-budget.journeys': body<BudgetValue>(({ value, foldName }) => <BudgetWidget value={value} foldName={foldName} />, true),
  'ops-saturation.summary': body<SaturationValue>(({ value, foldName }) => <SaturationWidget value={value} foldName={foldName} />, true),
  'ops-diagnostics.summary': body<DiagnosticsValue>(({ value, foldName }) => <DiagnosticsRow value={value} foldName={foldName} />, true),
  'queue-admission-rate.summary': metric(admissionSeatsView),
  'queue-entry-throughput.summary': metric(entryThroughputView),
  'purchase-seat-hold.summary': metric(seatHoldView),
  'purchase-payment-budget.summary': metric(paymentBudgetView),
  'bot-block.summary': metric(botBlockView),
  'verification.summary': metric(verificationView),
  'queue-order.summary': metric(queueOrderView),
  'queue-file.summary': metric(queueFileView),
  'queue-cdn-edge.summary': metric(cdnEdgeView),
  'providers.summary': metric(providersView),
  'errors.summary': body<ErrorsWidgetProps['value']>(ErrorsWidget, true),
  'purchase-funnel.summary': body<FunnelWidgetProps['value']>(FunnelWidget, true),
  'rt-sales.summary': body<RtSalesValue>(RtSalesWidget, false),
};

interface HostWidgetProps {
  widget: HostLiveWidget;
  eventId: string;
  style: CSSProperties | undefined;
}

function KeyedWidget({ widget, widgetKey, eventId, style }: HostWidgetProps & { widgetKey: DashboardWidgetKey }) {
  const { value, state, lines, reload } = useWidgetResult<unknown>(widgetKey, eventId);
  const host = BODIES[widgetKey];
  if (state === 'loading') return <Skeleton title={widget.title} style={style} />;
  if (!host || state === 'error' || (state === 'unavailable' && !host.drawsUnavailable)) return <FailCard title={widget.title} style={style} eventId={eventId} onRetry={reload} />;
  return <host.Body value={value} title={widget.title} foldName={widget.name} style={style} lines={lines} />;
}

export function HostWidget(props: HostWidgetProps) {
  const { widget, eventId } = props;
  if (widget.key === null) return <ControlWidget eventId={eventId} foldName={widget.name} />;
  return <KeyedWidget {...props} widgetKey={widget.key} />;
}
