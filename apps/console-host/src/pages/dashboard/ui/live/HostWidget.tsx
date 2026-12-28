// 호스트가 그리는 위젯 한 자리. 값을 읽는 동안 뼈대, 못 읽으면 [다시 시도] 카드, 읽으면 아래 표의 부품을 그린다.
// 새 호스트 위젯은 model/live-widgets.ts의 줄과 이 표의 줄 하나로 붙는다.
import type { ComponentType, CSSProperties } from 'react';
import type { DashboardWidgetKey, HostLiveWidget } from '../../model/live-widgets';
import type { RtSalesValue } from '../../model/rt-sales-value';
import { FailCard, Skeleton } from '../WidgetSlot';
import { BudgetWidget, type BudgetValue } from './BudgetWidget';
import { ControlWidget } from './ControlWidget';
import { DiagnosticsRow, type DiagnosticsValue } from './DiagnosticsRow';
import { RtSalesWidget } from './RtSalesWidget';
import { SaturationWidget, type SaturationValue } from './SaturationWidget';
import { useWidgetResult } from './use-widget-result';

interface BodyProps<T> {
  value: T;
  foldName: string;
  style: CSSProperties | undefined;
}

interface HostBody {
  Body: ComponentType<BodyProps<unknown>>;
  /** 원천 실패 값을 스스로 그리는가. 아니면 [다시 시도] 카드로 바꾼다 */
  drawsUnavailable: boolean;
}

/** 값 모양은 위젯 키마다 다르고(openapi OpsWidget*), 그 짝은 이 표만 안다 */
const body = <T,>(Body: ComponentType<BodyProps<T>>, drawsUnavailable: boolean): HostBody => ({ Body: Body as ComponentType<BodyProps<unknown>>, drawsUnavailable });

const BODIES: Partial<Record<DashboardWidgetKey, HostBody>> = {
  'ops-budget.journeys': body<BudgetValue>(({ value, foldName }) => <BudgetWidget value={value} foldName={foldName} />, true),
  'ops-saturation.summary': body<SaturationValue>(({ value, foldName }) => <SaturationWidget value={value} foldName={foldName} />, true),
  'ops-diagnostics.summary': body<DiagnosticsValue>(({ value }) => <DiagnosticsRow value={value} />, true),
  'rt-sales.summary': body<RtSalesValue>(RtSalesWidget, false),
};

interface HostWidgetProps {
  widget: HostLiveWidget;
  eventId: string;
  style: CSSProperties | undefined;
}

function KeyedWidget({ widget, widgetKey, eventId, style }: HostWidgetProps & { widgetKey: DashboardWidgetKey }) {
  const { value, state, reload } = useWidgetResult<unknown>(widgetKey, eventId);
  const host = BODIES[widgetKey];
  if (state === 'loading') return <Skeleton title={widget.title} style={style} />;
  if (!host || state === 'error' || (state === 'unavailable' && !host.drawsUnavailable)) return <FailCard title={widget.title} style={style} eventId={eventId} onRetry={reload} />;
  return <host.Body value={value} foldName={widget.name} style={style} />;
}

export function HostWidget(props: HostWidgetProps) {
  const { widget, eventId } = props;
  if (widget.key === null) return <ControlWidget eventId={eventId} foldName={widget.name} />;
  return <KeyedWidget {...props} widgetKey={widget.key} />;
}
