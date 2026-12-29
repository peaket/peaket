// 이름·값 줄로 그리는 지표 위젯. 어떤 줄을 보일지는 model/metric-values.ts가 정하고, 이 부품은 받지 못함·색·접기만 안다.
import type { CSSProperties } from 'react';
import type { MetricRow, MetricTone, MetricView } from '../../model/metric-values';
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

export interface MetricWidgetProps<T> {
  value: T | WidgetUnavailableValue;
  viewOf: (value: T) => MetricView;
  title: string;
  foldName: string;
  style?: CSSProperties | undefined;
}

export function MetricWidget<T extends { widgetKey: string; at: string; eventId: string | null }>({ value, viewOf, title, foldName, style }: MetricWidgetProps<T>) {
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
          <ul className="col t-xs" style={{ gap: 8 }}>
            {view.rows.map(({ label, text, tone, note }) => (
              <li key={label} className="row between" style={{ gap: 8, alignItems: 'flex-start' }}>
                <span className="col" style={{ gap: 2 }}>
                  {label}
                  {note ? <span className="muted">{note}</span> : null}
                </span>
                <Value text={text} {...(tone ? { tone } : {})} />
              </li>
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
