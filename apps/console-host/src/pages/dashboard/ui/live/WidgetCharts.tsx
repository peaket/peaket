// 지표 위젯의 그래프 묶음. 무엇을 그리는지는 model/widget-charts.ts가 정한다. 그래프 라이브러리는 처음 그릴 때 받는다.
import { RealtimeChart, type RealtimePoint } from '@peaket/ds/TimeSeriesChart';
import { WIDGET_CHARTS, type WidgetChart } from '../../model/widget-charts';
import type { DashboardWidgetKey } from '../../model/live-widgets';
import type { LinePoints } from '../../model/widget-lines';

/** 낭독기가 읽는 요약: 선마다 지금과 가장 높은 값 */
function summaryOf(chart: WidgetChart, lines: LinePoints): string {
  const parts = chart.lines.map(({ name, label }) => {
    const values = (lines[name] ?? []).flatMap((p) => (p.y === null ? [] : [p.y]));
    const last = values.at(-1);
    return last === undefined ? `${label} 값 없음` : `${label} 지금 ${chart.format(last)}, 가장 높을 때 ${chart.format(Math.max(...values))}`;
  });
  return `${chart.title}, 최근 15분. ${parts.join('. ')}${chart.threshold ? `. ${chart.threshold.label}` : ''}`;
}

const lastAtOf = (points: readonly RealtimePoint[] | undefined): number => points?.at(-1)?.x ?? 0;

export function WidgetCharts({ widgetKey, lines }: { widgetKey: DashboardWidgetKey; lines: LinePoints }) {
  const charts = WIDGET_CHARTS[widgetKey] ?? [];
  if (charts.length === 0) return null;
  return (
    <div className="dash-charts">
      {charts.map((chart) => (
        <RealtimeChart
          key={chart.title}
          title={chart.title}
          series={chart.lines.map(({ name, label, tone }) => ({ id: name, label, points: lines[name] ?? [], ...(tone ? { tone } : {}) }))}
          now={Math.max(...chart.lines.map(({ name }) => lastAtOf(lines[name])))}
          format={chart.format}
          summary={summaryOf(chart, lines)}
          {...(chart.threshold ? { threshold: chart.threshold } : {})}
          {...(chart.isFilled ? { isFilled: true } : {})}
        />
      ))}
    </div>
  );
}
