'use client';
// CMP-033의 실시간 방식(관제, docs/frontend.md §5.7 '그래프와 들고 있는 양', ADR-0091 결정 4). 카드 안에 넣는 작은 그래프라 바깥 틀은 없다.
// - x축은 밀리초이고 창 끝(now)이 오른쪽 끝이다. 점이 늘 때마다 그래프를 새로 만들지 않고 점과 축 범위만 고친다
// - 기준선은 붉은 점선이고, 넘었는지는 색이 아니라 선의 높이로 읽힌다
// - Canvas에는 요약(summary)을 붙이고, 표로도 볼 수 있다. 표는 최근 60줄만 둔다(1초마다 다시 그리므로)
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../../icons';
import { cssReader, loadChart, TONE_VAR, withAlpha, type ChartTone } from './chart-lib';
import { REALTIME_UPDATE_MODE, REALTIME_WINDOW_MS, realtimeChartOptions, realtimeTick } from './realtime';
import { CHART_MAX_SERIES, SERIES_MAX_POINTS, type RealtimePoint } from './ring-series';
import { useThemeTick } from './use-theme-tick';

/** 한 선. 점은 오래된 것부터다 */
export interface RealtimeSeries {
  id: string;
  label: string;
  points: readonly RealtimePoint[];
  tone?: ChartTone;
}

export interface RealtimeChartProps {
  title: ReactNode;
  /** 앞 6선 [가정]만 그린다 */
  series: readonly RealtimeSeries[];
  /** 창 끝 시각(밀리초) */
  now: number;
  /** 창 길이. 기본 15분 [가정] */
  windowMs?: number;
  threshold?: { value: number; label: string };
  /** 첫 선 아래를 옅게 칠한다 */
  isFilled?: boolean;
  height?: number;
  /** 값을 단위까지 붙여 쓴다(말풍선·표) */
  format?: (value: number) => string;
  /** 그래프 요약(낭독기가 읽는다) */
  summary: string;
  emptyText?: ReactNode;
}

type Dataset = { data: readonly RealtimePoint[] };
interface LiveChart {
  data: { datasets: Dataset[] };
  options: { scales?: { x?: { min?: number; max?: number } } };
  update(mode: string): void;
  destroy(): void;
}

const TABLE_ROWS = 60;

const thresholdPoints = (value: number, now: number, windowMs: number): RealtimePoint[] => [
  { x: now - windowMs, y: value },
  { x: now, y: value },
];

function PointTable({ series, format, summary }: { series: readonly RealtimeSeries[]; format: (value: number) => string; summary: string }) {
  const rows = (series[0]?.points ?? []).slice(-TABLE_ROWS).reverse();
  return (
    <div className="table-wrap table-scroll" style={{ maxHeight: 240 }}>
      <table className="table dense">
        <caption className="sr-only">{summary}</caption>
        <thead>
          <tr>
            <th scope="col">시각</th>
            {series.map(({ id, label }) => (
              <th key={id} scope="col" className="r">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ x }) => (
            <tr key={x}>
              <th scope="row">{realtimeTick(x)}</th>
              {series.map(({ id, points }) => {
                const y = points.find((p) => p.x === x)?.y;
                return (
                  <td key={id} className="r">
                    {y === null || y === undefined ? '—' : format(y)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RealtimeChart({
  title,
  series,
  now,
  windowMs = REALTIME_WINDOW_MS,
  threshold,
  isFilled = false,
  height = 160,
  format = String,
  summary,
  emptyText = '아직 받은 값이 없습니다',
}: RealtimeChartProps) {
  const titleId = useId();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const chartRef = useRef<LiveChart | null>(null);
  const [isTable, setTable] = useState(false);
  const shown = series.slice(0, CHART_MAX_SERIES).map((s) => ({ ...s, points: s.points.slice(-SERIES_MAX_POINTS) }));
  const hasPoints = shown.some((s) => s.points.some((p) => p.y !== null));
  const isDrawn = hasPoints && !isTable;
  const themeTick = useThemeTick(canvasRef, isDrawn);
  // 그래프는 한 번 만들고 고쳐 쓴다. 만드는 때에는 그 순간의 값을 읽는다
  const latest = useRef({ shown, now, windowMs, threshold, isFilled, format });
  latest.current = { shown, now, windowMs, threshold, isFilled, format };
  const shape = shown.map((s) => `${s.id}:${s.tone ?? ''}`).join(',');

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!isDrawn || !canvas) return undefined;
    let isCancelled = false;
    void loadChart().then(({ Chart }) => {
      if (isCancelled) return;
      const cur = latest.current;
      const read = cssReader(canvas);
      const lineOf = (s: RealtimeSeries, i: number) => {
        const isBaseline = s.tone === 'baseline';
        return {
          label: s.label,
          data: s.points,
          borderColor: read(TONE_VAR[s.tone ?? 'primary']),
          backgroundColor: withAlpha(read(TONE_VAR[s.tone ?? 'primary']), 0.14),
          borderWidth: isBaseline ? 1.5 : 2,
          borderDash: isBaseline ? [3, 3] : [],
          fill: cur.isFilled && i === 0 ? 'origin' : false,
          pointRadius: 0,
          tension: 0,
          spanGaps: false,
        };
      };
      const datasets = [
        ...cur.shown.map(lineOf),
        ...(cur.threshold
          ? [{ label: cur.threshold.label, data: thresholdPoints(cur.threshold.value, cur.now, cur.windowMs), borderColor: read('--danger'), borderWidth: 1.5, borderDash: [6, 4], fill: false, pointRadius: 0 }]
          : []),
      ];
      const options = realtimeChartOptions({ now: cur.now, windowMs: cur.windowMs, grid: read('--border'), ink: read('--text-muted'), format: (v) => latest.current.format(v) });
      // type-escape: 점 배열을 그대로 넘기는 방식(parsing: false)은 라이브러리 형이 표현하지 못한다 CMP-033
      chartRef.current = new Chart(canvas, { type: 'line', data: { datasets: datasets as never }, options: options as never }) as unknown as LiveChart;
    });
    return () => {
      isCancelled = true;
      chartRef.current?.destroy();
      chartRef.current = null;
    };
  }, [isDrawn, shape, themeTick]);

  // 값이 바뀌면 점과 축 범위만 고친다
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const lines: (readonly RealtimePoint[])[] = shown.map((s) => s.points);
    if (threshold) lines.push(thresholdPoints(threshold.value, now, windowMs));
    lines.forEach((points, i) => {
      const dataset = chart.data.datasets[i];
      if (dataset) dataset.data = points;
    });
    const x = chart.options.scales?.x;
    if (x) Object.assign(x, { min: now - windowMs, max: now });
    chart.update(REALTIME_UPDATE_MODE);
  });

  return (
    <figure className="col" style={{ gap: 6, margin: 0, minWidth: 0 }} aria-labelledby={titleId}>
      <figcaption className="row between" style={{ gap: 8 }}>
        <span className="row wrap" style={{ gap: '2px 12px' }}>
          <span className="t-xs fw-b" id={titleId}>
            {title}
          </span>
          {shown.length > 1 || threshold ? (
            <span className="legend" aria-hidden="true">
              {shown.length > 1
                ? shown.map((s) => (
                    <span key={s.id} className="legend-item">
                      <span className="swatch" style={{ background: `var(${TONE_VAR[s.tone ?? 'primary']})` }} />
                      {s.label}
                    </span>
                  ))
                : null}
              {threshold ? (
                <span className="legend-item">
                  <span className="swatch" style={{ background: 'var(--danger)' }} />
                  {threshold.label}
                </span>
              ) : null}
            </span>
          ) : null}
        </span>
        {hasPoints ? (
          <button className="icon-btn icon-btn-sm" type="button" aria-pressed={isTable} aria-label={isTable ? '그래프로 보기' : '표로 보기'} title={isTable ? '그래프로 보기' : '표로 보기'} onClick={() => setTable((on) => !on)}>
            <Icon name={isTable ? 'chart' : 'list'} />
          </button>
        ) : null}
      </figcaption>
      {!hasPoints ? (
        <div className="col center t-xs muted" style={{ height }}>
          {emptyText}
        </div>
      ) : null}
      {hasPoints && isTable ? <PointTable series={shown} format={format} summary={summary} /> : null}
      {isDrawn ? (
        // 그래프는 두 방향으로 미는 예외 상자다(FE-T31, docs/frontend.md §5.17 '예외 상자'). 점 수는 장시간 시험(FE-T27)이 읽는다
        <div style={{ position: 'relative', height }} data-reflow-exception="">
          <canvas ref={canvasRef} role="img" aria-label={summary} data-points={Math.max(...shown.map((s) => s.points.length))} />
        </div>
      ) : null}
    </figure>
  );
}
