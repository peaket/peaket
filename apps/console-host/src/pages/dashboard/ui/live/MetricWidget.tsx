// 지표 위젯: 위에 최근 15분 그래프(있으면), 아래에 이름·값 줄. 어떤 줄을 보일지는 model/metric-values.ts가 정하고, 이 부품은 받지 못함·색·접기만 안다.
import type { CSSProperties } from 'react';
import type { MetricRow, MetricTone, MetricView } from '../../model/metric-values';
import type { DashboardWidgetKey } from '../../model/live-widgets';
import type { LinePoints } from '../../model/widget-lines';
import { Meter } from './Meter';
import { WidgetCharts } from './WidgetCharts';
import { FreshnessBadge, isUnavailable, LiveFrame, NotReceived, type WidgetUnavailableValue } from './frame';

const TONE: Record<MetricTone, { className: string; word: string }> = {
  ok: { className: 'slo slo-ok', word: '정상' },
  warn: { className: 'slo slo-burning', word: '주의' },
  danger: { className: 'slo slo-breached', word: '위험' },
};

function Value({ text, tone }: Pick<MetricRow, 'text' | 'tone'>) {
  if (text === null) return <NotReceived />;
  return (
    <span className="row" style={{ gap: 8 }}>
      <span className="num fw-b">{text}</span>
      {tone ? <span className={TONE[tone].className}>{TONE[tone].word}</span> : null}
    </span>
  );
}

function Row({ row: { label, text, tone, note, meter } }: { row: MetricRow }) {
  return (
    <li className="col" style={{ gap: 4 }}>
      <div className="row between" style={{ gap: 8, alignItems: 'flex-start' }}>
        <span className="col" style={{ gap: 2 }}>
          {label}
          {note ? <span className="muted">{note}</span> : null}
        </span>
        <Value text={text} {...(tone ? { tone } : {})} />
      </div>
      {meter ? <Meter label={label} ratio={meter.ratio} limit={meter.limit} tone={tone} /> : null}
    </li>
  );
}

export interface MetricWidgetProps<T> {
  value: T | WidgetUnavailableValue;
  viewOf: (value: T) => MetricView;
  /** 그래프로 그릴 선. 지난 값을 주지 않는 위젯이면 null */
  lines: LinePoints | null;
  title: string;
  foldName: string;
  style?: CSSProperties | undefined;
}

export function MetricWidget<T extends { widgetKey: string; at: string; eventId: string | null }>({ value, viewOf, lines, title, foldName, style }: MetricWidgetProps<T>) {
  const view = isUnavailable(value) ? null : viewOf(value);
  const [first] = view?.rows ?? [];
  return (
    <LiveFrame
      id={`w-live-${foldName}`}
      title={title}
      widgetKey={value.widgetKey}
      panel={foldName}
      eventId={value.eventId}
      style={style}
      state={view ? 'value' : 'fallback'}
      status={view ? <FreshnessBadge at={value.at} /> : null}
      fold={{ name: foldName, keyValue: first ? `${first.label} ${first.text ?? '받지 못함'}` : '받지 못함' }}
    >
      {view ? (
        <>
          <p className="t-xs muted">{view.scope}</p>
          {lines ? <WidgetCharts widgetKey={value.widgetKey as DashboardWidgetKey} lines={lines} /> : null}
          <ul className="dash-rows t-xs">
            {view.rows.map((row) => (
              <Row key={row.label} row={row} />
            ))}
          </ul>
        </>
      ) : (
        <p className="t-xs muted">
          <NotReceived /> 지표를 받지 못했습니다. 0건이라는 뜻이 아닙니다.
        </p>
      )}
    </LiveFrame>
  );
}
